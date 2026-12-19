import { resolveClassicStateFile } from '../workflow-contract/classic-state-file.js';
import { parseWorkspaceCheckpoint } from '../workflow-contract/workspace-checkpoint.js';
import { CLASSIC_CHANGE_ID_PATTERN } from './classic-state.js';
import path from 'path';
import { isMap, parseDocument } from 'yaml';
import type { ClassicCommandHandler } from './classic-cli.js';
import { openSpecChangeNameError, resolveClassicChangeDirectory } from './classic-paths.js';
import { classicProjectTargetExists, readClassicProjectFile } from './classic-protected-path.js';
import { CLASSIC_WIRE_KEYS, RUN_WIRE_KEYS } from './classic-state.js';
import { classicCommandProjectRoot, withProjectContext } from './classic-command-context.js';

const GREEN = '\u001b[32m';
const RED = '\u001b[31m';
const YELLOW = '\u001b[33m';
const RESET = '\u001b[0m';
const REQUIRED = [
  'workflow',
  'phase',
  'design_doc',
  'plan',
  'build_mode',
  'isolation',
  'verify_mode',
  'verify_result',
  'verified_at',
  'archived',
] as const;
const ENUMS: Record<string, readonly string[]> = {
  workflow: ['full', 'hotfix', 'tweak'],
  language: ['en', 'zh-CN'],
  phase: ['open', 'design', 'build', 'verify', 'archive'],
  context_compression: ['off', 'beta'],
  build_mode: ['subagent-driven-development', 'executing-plans', 'direct', 'autonomous'],
  build_pause: ['plan-ready'],
  subagent_dispatch: ['confirmed'],
  tdd_mode: ['tdd', 'direct'],
  review_mode: ['off', 'standard', 'thorough'],
  isolation: ['current', 'branch', 'worktree'],
  verify_mode: ['light', 'full'],
  auto_transition: ['true', 'false'],
  verify_result: ['pending', 'pass', 'fail'],
  branch_status: ['pending', 'handled'],
  archive_confirmation: ['pending', 'confirmed'],
  archived: ['true', 'false'],
  direct_override: ['true', 'false'],
  classic_profile: ['full', 'hotfix', 'tweak'],
  classic_migration: ['1'],
};
const KNOWN_KEYS = new Set<string>([
  ...CLASSIC_WIRE_KEYS,
  ...RUN_WIRE_KEYS,
  'classic_profile',
  'classic_migration',
]);

function color(code: string, message: string): string {
  return `${code}${message}${RESET}`;
}

function text(value: unknown): string {
  if (value === null || value === undefined) return '';
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
}

export const classicValidateCommand: ClassicCommandHandler = withProjectContext(async (args) => {
  if (args.length !== 1)
    return { exitCode: 64, stderr: 'Usage: comet classic validate <change-name>' };
  const name = args[0];
  const nameError = openSpecChangeNameError(name);
  if (nameError) {
    return {
      exitCode: 1,
      stderr: color(RED, `ERROR: ${nameError}`),
    };
  }

  const projectRoot = classicCommandProjectRoot();
  const { directory, label } = await resolveClassicChangeDirectory(name, projectRoot);
  const yamlFile = await resolveClassicStateFile(directory);
  const lines = [`[VALIDATE] ${label}/${path.basename(yamlFile)}`];
  let errors = 0;
  let warnings = 0;
  const fail = (message: string) => {
    errors += 1;
    lines.push(color(RED, `  FAIL: ${message}`));
  };
  const warn = (message: string) => {
    warnings += 1;
    lines.push(color(YELLOW, `  WARN: ${message}`));
  };

  let source: string;
  try {
    source = await readClassicProjectFile(projectRoot, yamlFile, {
      label: `Classic state ${label}/${path.basename(yamlFile)}`,
    });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      fail(`${path.basename(yamlFile)} does not exist`);
      lines.push('', color(RED, `${errors} error(s), ${warnings} warning(s) — validation FAILED`));
      return { exitCode: 1, stderr: lines.join('\n') };
    }
    throw error;
  }

  const document = parseDocument(source);
  if (document.errors.length > 0 || !isMap(document.contents)) {
    for (const error of document.errors) fail(error.message);
    if (!isMap(document.contents)) fail('document root must be a mapping');
    lines.push('', color(RED, `${errors} error(s), ${warnings} warning(s) — validation FAILED`));
    return { exitCode: 1, stderr: lines.join('\n') };
  }
  const record = document.toJS() as Record<string, unknown>;

  for (const field of REQUIRED) {
    if (!Object.prototype.hasOwnProperty.call(record, field)) {
      fail(`missing required field '${field}'`);
    }
  }
  for (const [field, values] of Object.entries(ENUMS)) {
    if (!Object.prototype.hasOwnProperty.call(record, field)) continue;
    const value = text(record[field]);
    if (!value) {
      if (field === 'auto_transition') {
        fail(`${field}='' is not valid. Expected: ${values.join(' ')}`);
      }
      continue;
    }
    if (!values.includes(value)) {
      fail(`${field}='${value}' is not valid. Expected: ${values.join(' ')}`);
    }
  }
  if (Object.prototype.hasOwnProperty.call(record, 'bound_branch')) {
    const value = record.bound_branch;
    if (value !== null && typeof value !== 'string') {
      fail(`bound_branch='${text(value)}' is not a string or null`);
    }
  }
  if (
    record.change_id !== undefined &&
    (typeof record.change_id !== 'string' || !CLASSIC_CHANGE_ID_PATTERN.test(record.change_id))
  )
    fail('change_id must be an immutable UUID');
  if (record.workspace_checkpoint !== undefined) {
    try {
      parseWorkspaceCheckpoint(record.workspace_checkpoint, {
        workflow: 'classic',
        change: name,
        instance: text(record.change_id),
      });
    } catch (error) {
      fail(error instanceof Error ? error.message : 'Invalid workspace_checkpoint');
    }
  }
  for (const field of ['verify_failures', 'check_epoch']) {
    if (!Object.prototype.hasOwnProperty.call(record, field)) continue;
    const value = record[field];
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
      fail(`${field}='${text(value)}' is not a non-negative safe integer`);
    }
  }
  for (const field of ['design_doc', 'plan', 'handoff_context', 'verification_report'] as const) {
    const value = text(record[field]);
    if (!value) continue;
    if (/^(?:[A-Za-z]:|[\\/]|~)/u.test(value) || value.split(/[\\/]/u).includes('..')) {
      fail(`${field}='${value}' must be a relative repository path`);
      continue;
    }
    try {
      if (
        !(await classicProjectTargetExists(projectRoot, path.resolve(projectRoot, value), {
          label: `${field} artifact pointer`,
          expected: 'file',
        }))
      ) {
        fail(`${field}='${value}' does not exist on disk`);
      }
    } catch (error) {
      fail(
        `${field}='${value}' is unsafe: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  for (const field of ['handoff_hash'] as const) {
    const value = text(record[field]);
    if (value && !/^[a-f0-9]{64}$/u.test(value)) {
      fail(`${field}='${value}' is not a sha256 hex digest`);
    }
  }
  for (const field of Object.keys(record)) {
    if (!KNOWN_KEYS.has(field))
      warn(
        `unknown field '${field}' found; guard treats unknown fields as fatal — remove the field or realign it with this Comet version before advancing the phase`,
      );
  }

  lines.push('');
  if (errors > 0) {
    lines.push(color(RED, `${errors} error(s), ${warnings} warning(s) — validation FAILED`));
    return { exitCode: 1, stderr: lines.join('\n') };
  }
  lines.push(color(GREEN, `0 errors, ${warnings} warning(s) — validation PASSED`));
  return { exitCode: 0, stderr: lines.join('\n') };
});
