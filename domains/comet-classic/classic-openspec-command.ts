import { parseArgs } from 'node:util';
import { assertNotClassicSupervisorChild } from './classic-supervisor-changes.js';
import { executeClassicOpenSpec } from './classic-openspec-execution.js';
export { executeClassicOpenSpec } from './classic-openspec-execution.js';
import { resolveClassicChangeDirectory } from './classic-paths.js';
import path from 'node:path';

import { assertNodeCliCommandAvailable } from '../../platform/process/node-cli-command.js';
import { projectCliAgentObservation } from '../workflow-contract/output-envelope.js';
import {
  listSdkChangeNames,
  readSdkChangeOwner,
} from '../workflow-contract/change-runtime-owner.js';
import { classicIssue } from './classic-issues.js';

import type { ClassicCommandHandler, ClassicCommandResult } from './classic-cli.js';
import {
  assertClassicLayoutWritable,
  classicProjectRelative,
  discoverClassicProject,
} from './classic-layout.js';
import {
  assertClassicOpenSpecRootHealthy,
  classicOpenSpecPlanningWorkspace,
} from './classic-openspec-root.js';
import { writeClassicProjectText } from './classic-protected-path.js';

function normalizedArguments(args: readonly string[]): string[] {
  return args[0] === '--' ? args.slice(1) : [...args];
}

/** OpenSpec accepts options before or after the artifact, including custom schema artifacts. */
function planningArtifact(args: readonly string[]): string | undefined {
  if (args[0] !== 'instructions') return undefined;
  const { positionals } = parseArgs({
    args: args.slice(1),
    options: {
      change: { type: 'string' },
      schema: { type: 'string' },
      store: { type: 'string' },
      preset: { type: 'string' },
    },
    strict: false,
    allowPositionals: true,
  });
  const [target] = positionals;
  return ['create', 'apply', 'archive'].includes(target) ? undefined : target;
}

async function assertPublicArchiveNotSdkOwned(args: readonly string[]): Promise<void> {
  const forwarded = normalizedArguments(args);
  if (forwarded[0] !== 'archive') return;
  const root = await discoverClassicProject(process.cwd());
  const change = forwarded[1];
  if (change && !change.startsWith('-')) {
    const { directory } = await resolveClassicChangeDirectory(change, root);
    await assertNotClassicSupervisorChild(root, directory);
    if (await readSdkChangeOwner(root, 'classic', change)) {
      throw new Error(
        `Classic SDK change '${change}' must use the Comet SDK Archive flow; OpenSpec archive would bypass its Run and leave the change incomplete.`,
      );
    }
    return;
  }
  if ((await listSdkChangeNames(root, 'classic')).length > 0) {
    throw new Error(
      'Classic SDK changes require the Comet SDK Archive flow; specify a non-SDK change when using the OpenSpec adapter.',
    );
  }
}

function takeCustomOption(args: string[], name: string): string | undefined {
  const indexes = args.flatMap((value, index) => (value === name ? [index] : []));
  if (indexes.length > 1) throw new Error(`${name} may only be provided once`);
  if (indexes.length === 0) return undefined;
  const index = indexes[0];
  const value = args[index + 1];
  if (value === undefined || value.startsWith('--')) throw new Error(`${name} requires a value`);
  args.splice(index, 2);
  return value;
}

async function discoverClassicCapability(
  root: string,
  layout: Awaited<ReturnType<typeof assertClassicLayoutWritable>>,
  task: string | undefined,
  capability: string | undefined,
) {
  if (!task && !capability) return null;
  const diagnostics: Array<{ code: string; message: string }> = [];
  try {
    const {
      closeProjectKnowledgeProvider,
      createProjectKnowledgeProvider,
      discoverWorkflowCapabilityCandidates,
    } = await import('../project-knowledge/index.js');
    const provider = capability
      ? undefined
      : await createProjectKnowledgeProvider({
          projectRoot: root,
          reportDiagnostic: (diagnostic) => diagnostics.push(diagnostic),
        });
    try {
      const result = await discoverWorkflowCapabilityCandidates({
        projectRoot: root,
        scope: {
          workflow: 'classic',
          currentSpecRoot: classicProjectRelative(root, layout.specsDir),
          archiveRoot: classicProjectRelative(root, layout.archiveDir),
        },
        ...(provider ? { provider } : {}),
        ...(task ? { task } : {}),
        ...(capability ? { capability } : {}),
      });
      return { ...result, diagnostics: [...diagnostics, ...result.diagnostics] };
    } finally {
      if (provider) closeProjectKnowledgeProvider(provider);
    }
  } catch (error) {
    if (capability) throw error;
    return {
      workflow: 'classic' as const,
      query: null,
      candidates: [],
      associationDraft: null,
      diagnostics: [
        ...diagnostics,
        {
          code: 'capability-discovery',
          message: `能力候选召回不可用，未自动关联：${error instanceof Error ? error.message : String(error)}`,
        },
      ],
      searched: Boolean(task),
      providerLimit: 40,
    };
  }
}

/** 在领取 Archive Action 前检查依赖；不执行 OpenSpec 命令。 */
export async function assertClassicOpenSpecAvailable(startPath = process.cwd()): Promise<void> {
  const projectRoot = await discoverClassicProject(startPath);
  const layout = await assertClassicLayoutWritable(projectRoot);
  await assertClassicOpenSpecRootHealthy(projectRoot, layout);
  const command = process.env.COMET_OPENSPEC || 'openspec';
  try {
    assertNodeCliCommandAvailable(command, [], { cwd: layout.openSpecBase });
  } catch (error) {
    throw new Error(
      `OpenSpec CLI unavailable: ${command}: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
}

async function agentOpenSpec(args: string[]): Promise<ClassicCommandResult> {
  const forwarded = normalizedArguments(args.slice(1));
  const root = await discoverClassicProject(process.cwd());
  const layout = await assertClassicLayoutWritable(root);
  const creatingChange = forwarded[0] === 'new' && forwarded[1] === 'change';
  const task = creatingChange ? takeCustomOption(forwarded, '--task') : undefined;
  const capability = creatingChange ? takeCustomOption(forwarded, '--capability') : undefined;
  if (!creatingChange && (forwarded.includes('--task') || forwarded.includes('--capability'))) {
    throw new Error('--task and --capability are only valid when creating a Classic change');
  }
  const capabilityDiscovery = await discoverClassicCapability(root, layout, task, capability);
  let result: ClassicCommandResult;
  try {
    await assertPublicArchiveNotSdkOwned(forwarded);
    result = await executeClassicOpenSpec(forwarded, root);
  } catch (error) {
    result = { exitCode: 70, stderr: error instanceof Error ? error.message : String(error) };
  }
  let upstream: unknown = null;
  try {
    upstream = JSON.parse(result.stdout ?? '');
  } catch {
    /* upstream text remains available */
  }
  const changeIndex = forwarded.indexOf('--change');
  const change =
    forwarded[0] === 'new' && forwarded[1] === 'change'
      ? forwarded[2]
      : changeIndex >= 0
        ? forwarded[changeIndex + 1]
        : forwarded.find((arg) => arg.startsWith('--change='))?.slice('--change='.length);
  let associationPath: string | undefined;
  if (result.exitCode === 0 && capabilityDiscovery?.associationDraft && change) {
    associationPath = path.join(layout.changesDir, change, 'capability-association.yaml');
    const { renderCapabilityAssociationDraft } = await import('../project-knowledge/index.js');
    await writeClassicProjectText(
      root,
      associationPath,
      renderCapabilityAssociationDraft(capabilityDiscovery.associationDraft),
      { label: 'Classic capability association draft' },
    );
  }
  const status =
    upstream && typeof upstream === 'object' ? (upstream as Record<string, unknown>) : {};
  const upstreamResult = result;
  const artifact = planningArtifact(forwarded);
  const planning = forwarded[0] === 'status' || artifact !== undefined;
  let workspace: { projectRoot: string } = { projectRoot: root };
  let scopeIssue;
  if (result.exitCode === 0 && planning && change) {
    try {
      workspace = await classicOpenSpecPlanningWorkspace(layout, change, status, artifact);
    } catch (error) {
      scopeIssue = classicIssue(error, {
        code: 'CLASSIC_OPENSPEC_SCOPE_MISMATCH',
        path: 'upstream.data',
        remediation:
          'Check the selected Classic change and OpenSpec planning directory before writing artifacts.',
      });
      result = { ...result, exitCode: 1, stderr: scopeIssue.message };
    }
  }
  const artifacts =
    !scopeIssue && Array.isArray(status.artifacts)
      ? (status.artifacts as Array<Record<string, unknown>>)
      : [];
  const required = new Set<string>(['proposal', 'tasks']);
  for (const id of Array.isArray(status.applyRequires) ? status.applyRequires : [])
    if (typeof id === 'string') required.add(id);
  for (const id of required) {
    const artifact = artifacts.find((item) => item.id === id);
    for (const dependency of Array.isArray(artifact?.requires) ? artifact.requires : [])
      if (typeof dependency === 'string') required.add(dependency);
  }
  const ready = artifacts.find(
    (artifact) =>
      artifact.status === 'ready' && typeof artifact.id === 'string' && required.has(artifact.id),
  );
  const complete =
    artifacts.length > 0 &&
    [...required].every((id) =>
      artifacts.some(
        (artifact) => artifact.id === id && ['done', 'skipped'].includes(String(artifact.status)),
      ),
    );
  // The successful status response belongs to this invocation. Reuse its graph,
  // while reading the required files now; no graph or completion cache is persisted.
  const artifactRequirements =
    result.exitCode === 0 && forwarded[0] === 'status' && complete && change
      ? await (
          await import('./classic-artifact-requirements.js')
        ).readClassicArtifactRequirements(root, path.join(layout.changesDir, change), status)
      : undefined;
  if (artifactRequirements?.problems.length)
    result = { ...result, exitCode: 1, stderr: artifactRequirements.problems.join('\n') };
  const nextArgs = change
    ? ready && forwarded[0] === 'status'
      ? ['instructions', String(ready.id), '--change', change, '--json']
      : ['status', '--change', change, '--json']
    : null;
  const data = {
    projectRoot: root,
    workspace,
    ...(capabilityDiscovery === null ? {} : { capabilityDiscovery }),
    ...(associationPath === undefined ? {} : { associationPath }),
    ...(artifactRequirements ? { artifactRequirements } : {}),
    issues: scopeIssue
      ? [scopeIssue]
      : result.exitCode === 0
        ? []
        : [
            classicIssue(result.stderr ?? 'OpenSpec command failed', {
              code: 'CLASSIC_OPENSPEC_FAILED',
              path: 'upstream',
              actual: result.exitCode,
              expected: 0,
              remediation: 'Repair the upstream command error and retry through this adapter.',
            }),
          ],
    upstream: {
      cwd: layout.openSpecBase,
      exitCode: upstreamResult.exitCode,
      data: upstream,
      stdout: result.stdout ?? '',
      stderr: upstreamResult.stderr ?? '',
    },
    nextAction:
      result.exitCode === 0 && nextArgs && !artifactRequirements
        ? {
            kind: 'openspec',
            cwd: root,
            argv: ['comet', 'classic', 'openspec', '--agent-json', '--', ...nextArgs],
            reason: planning
              ? (forwarded[0] === 'instructions'
                  ? 'Write the instructed artifact in data.workspace.changeDir, then refresh status.'
                  : 'Continue planning in data.workspace.changeDir with the returned OpenSpec command.') +
                ' External code repositories do not block planning. At Classic Build, check approved targets and platform access separately.'
              : 'Continue through the configured Classic OpenSpec adapter.',
          }
        : null,
  };
  return {
    exitCode: result.exitCode,
    data,
    stdout:
      JSON.stringify({
        command: 'openspec',
        exitCode: result.exitCode,
        data,
        agent: projectCliAgentObservation({ ...data, continuation: data.nextAction }),
      }) + '\n',
  };
}

export const classicOpenSpecCommand: ClassicCommandHandler = async (args) => {
  // Opt-in agent projection leaves the historical raw upstream stdout/JSON contract intact.
  if (args[0] !== '--agent-json') {
    await assertPublicArchiveNotSdkOwned(args);
    return executeClassicOpenSpec(args);
  }
  try {
    return await agentOpenSpec(args);
  } catch (error) {
    const data = {
      issues: [
        classicIssue(error, {
          code: 'CLASSIC_OPENSPEC_FAILED',
          path: 'projectRoot',
          remediation: 'Restore the configured Classic project root before retrying the adapter.',
        }),
      ],
    };
    return {
      exitCode: 70,
      data,
      stdout:
        JSON.stringify({
          command: 'openspec',
          exitCode: 70,
          data,
          agent: projectCliAgentObservation(data),
        }) + '\n',
    };
  }
};
