import { spawnSync } from 'child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { beforeAll, describe, expect, it } from 'vitest';
import { ensureCliBuilt } from '../helpers/ensure-cli-built.js';

const repositoryRoot = path.resolve('.');
const cli = path.join(repositoryRoot, 'bin', 'comet.js');

function runCli(...args: string[]) {
  return spawnSync(process.execPath, [cli, ...args], {
    cwd: repositoryRoot,
    encoding: 'utf8',
  });
}

describe('CLI help text', () => {
  it.each(['state', 'guard', 'handoff', 'archive'])(
    'documents executable public %s syntax',
    (command) => {
      const help = runCli(command, '--help');
      expect(help.status, help.stderr).toBe(0);
      expect(help.stdout).toContain(`Usage: comet ${command}`);
      expect(help.stdout).toContain('<change-name>');
      expect(help.stdout).not.toContain('.mjs');
    },
  );

  it.each(['state', 'guard', 'handoff', 'archive', 'check', 'classic', 'native'])(
    'routes help %s to the facade-owned command help',
    (command) => {
      const directHelp = runCli(command, '--help');
      const routedHelp = runCli('help', command);

      expect(directHelp.status, directHelp.stderr).toBe(0);
      expect(routedHelp.status, routedHelp.stderr).toBe(0);
      expect(routedHelp.stdout).toBe(directHelp.stdout);
    },
  );

  it('keeps unknown-option failures machine readable with --json', () => {
    const result = runCli('status', '--bogus', '--json');
    expect(result.status).not.toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({
      status: 'failed',
      error: expect.stringContaining('--bogus'),
    });
  });
  beforeAll(async () => {
    await ensureCliBuilt(repositoryRoot);
  }, 120_000);

  it('uses consistent English guidance in root help', () => {
    const help = runCli('--help');
    const tagline = 'Agent Skill Harness For Turning Ideas Into Evaluated Workflows';

    expect(help.status, help.stderr).toBe(0);
    expect(help.stdout).toContain(tagline);
    expect(help.stdout).toContain('Usage: comet [options] [command]');
    expect(help.stdout).toContain('Options:');
    expect(help.stdout).toContain('Commands:');
    expect(help.stdout).toContain('-v, --version');
    expect(help.stdout).toContain('Output the current version');
    expect(help.stdout).toContain('-h, --help');
    expect(help.stdout).toContain('Display command help');
    expect(help.stdout).not.toMatch(/[\u3400-\u9fff]/u);
  });

  it('describes Classic check as guidance in the root help', () => {
    const help = runCli('--help');
    expect(help.status, help.stderr).toBe(0);
    expect(help.stdout).toMatch(/^\s+check \[args\.\.\.\]\s+.*guidance/mu);
    expect(help.stdout).not.toMatch(/^\s+check \[args\.\.\.\]\s+Execute/mu);
  });

  it.each(['-v', '--version'])('returns the current package version for %s', (flag) => {
    const pkg = JSON.parse(readFileSync(path.join(repositoryRoot, 'package.json'), 'utf8'));
    const result = runCli(flag);
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout.trim()).toBe(pkg.version);
    expect(result.stderr.trim()).toBe('');
  });

  it('keeps the evaluated-workflows tagline in package metadata', () => {
    const packageJson = JSON.parse(
      readFileSync(path.join(repositoryRoot, 'package.json'), 'utf8'),
    ) as { description: string };
    const tagline = 'Agent Skill Harness For Turning Ideas Into Evaluated Workflows';

    expect(packageJson.description).toBe(tagline);
  });

  it('marks bundle as the advanced backend and skill Engine runs as advanced', () => {
    const creatorHelp = runCli('creator', '--help');
    const publishHelp = runCli('publish', '--help');
    const bundleHelp = runCli('bundle', '--help');
    const skillHelp = runCli('skill', '--help');

    expect(creatorHelp.status, creatorHelp.stderr).toBe(0);
    expect(publishHelp.status, publishHelp.stderr).toBe(0);
    expect(bundleHelp.status, bundleHelp.stderr).toBe(0);
    expect(skillHelp.status, skillHelp.stderr).toBe(0);
    expect(creatorHelp.stdout).toContain('start [options] <name>');
    expect(creatorHelp.stdout).toContain('dispatch [options] <name>');
    expect(creatorHelp.stdout).toContain('next [options] <name>');
    expect(publishHelp.stdout).toContain('Review, approve, publish, and distribute');
    expect(bundleHelp.stdout).toContain('Manage advanced /comet-any Bundle state and audits');
    expect(bundleHelp.stdout).not.toContain('factory-');
    expect(bundleHelp.stdout).not.toContain('authoring-plan');
    expect(bundleHelp.stdout).not.toContain('authoring-record');
    expect(bundleHelp.stdout).toContain('list [options]');
    expect(bundleHelp.stdout).toContain('status [options] <name>');
    expect(skillHelp.stdout).toContain('Install, inspect, and debug local Skill packages');
    expect(skillHelp.stdout).toContain('add [options] <path>');
    expect(skillHelp.stdout).toContain('show [options] <skill>');
    expect(skillHelp.stdout).toContain('run [options] <skill>');
    expect(skillHelp.stdout).toContain('continue [options]');
    expect(skillHelp.stdout).toContain('Advanced: start a deterministic Engine Skill Run');
    expect(skillHelp.stdout).toContain('Advanced: resume a deterministic Engine Skill Run');
    expect(skillHelp.stdout).not.toContain('install [options] <path>');
    expect(skillHelp.stdout).not.toContain('validate [options] <skill>');
    expect(skillHelp.stdout).not.toContain('inspect [options] <skill>');
    expect(skillHelp.stdout).not.toContain('resume [options]');
  });

  it('exposes only the four stable Classic facade commands at the root', () => {
    const help = runCli('--help');

    expect(help.status, help.stderr).toBe(0);
    expect(help.stdout).toContain('Read or update Classic workflow state');
    expect(help.stdout).toContain('Validate Classic phase requirements');
    expect(help.stdout).toContain('Create or inspect Classic workflow handoffs');
    expect(help.stdout).toContain('Archive completed Classic workflow changes');
    expect(help.stdout).not.toMatch(/^\s+(validate|intent|hook-guard)\b/mu);
    const facadeDescriptions = [
      'Read or update Classic workflow state',
      'Validate Classic phase requirements',
      'Create or inspect Classic workflow handoffs',
      'Archive completed Classic workflow changes',
    ];
    expect(
      facadeDescriptions.filter((description) => help.stdout.includes(description)),
    ).toHaveLength(4);
    expect(help.stdout).toMatch(/^\s+resume-probe \[options\] \[path\]\s+Determine whether/mu);
    expect(help.stdout).toMatch(/^\s+classic \[args\.\.\.\]\s+Manage the Classic workflow/mu);
    expect(help.stdout).toContain('Manage the self-contained Native workflow');
  });

  it('does not expose the unpublished project rules plugin command', () => {
    const help = runCli('--help');
    const rulesHelp = runCli('rules', '--help');

    expect(help.status, help.stderr).toBe(0);
    expect(help.stdout).not.toMatch(/^\s+rules\b/mu);
    expect(rulesHelp.stdout).not.toMatch(/^\s+rules\b/mu);
  });

  it('documents the layout-aware Classic command group', () => {
    const help = runCli('classic', '--help');

    expect(help.status, help.stderr).toBe(0);
    expect(help.stdout).toContain('Usage: comet classic <command> [args]');
    expect(help.stdout).toContain('openspec -- <openspec-args...>');
    expect(help.stdout).toContain('root show');
    expect(help.stdout).toContain('root move docs --dry-run');
    expect(help.stdout).toContain('root move docs --apply');
    expect(help.stdout).not.toContain('--plan <id>');
  });

  it('describes Classic check run as platform guidance in both command help entries', () => {
    const classicHelp = runCli('classic', '--help');
    const checkHelp = runCli('check', 'run', '--help');

    expect(classicHelp.status, classicHelp.stderr).toBe(0);
    expect(checkHelp.status, checkHelp.stderr).toBe(0);
    expect(classicHelp.stdout).toMatch(/^\s+check run .*guidance only/mu);
    expect(checkHelp.stdout).toContain('return Agent platform guidance only');
  });

  it('shows Native SDK task claims and results before advanced next usage', () => {
    const help = runCli('native', 'next', '--help');

    expect(help.status, help.stderr).toBe(0);
    const [quickStart, advanced] = help.stdout.split('Advanced usage:');
    expect(quickStart).toContain('Agent Quick Start:');
    expect(quickStart).toContain(
      'comet native next <change-name> --session <actual-session> --json',
    );
    expect(quickStart).toContain('next.commandArgs');
    expect(quickStart).toContain('resultTemplate');
    expect(quickStart).toContain('--action');
    expect(advanced).toContain('--confirmed');
    expect(advanced).toContain('--coordination-mode');
    expect(advanced).toContain('--runner-input');
  });

  it('keeps Native behind one isolated root command', () => {
    const help = runCli('--help');
    const nativeHelp = runCli('native', '--help');

    expect(help.status, help.stderr).toBe(0);
    expect(nativeHelp.status, nativeHelp.stderr).toBe(0);
    expect(help.stdout).toMatch(
      /^\s+native \[args\.\.\.\]\s+Manage the self-contained Native workflow/mu,
    );
    expect(nativeHelp.stdout).toContain('Usage: comet native <command> [options]');
    expect(nativeHelp.stdout).toContain('Agent Quick Start:');
    expect(nativeHelp.stdout).toContain('comet native status --json');
    expect(nativeHelp.stdout).toContain('agent.continuation.commandArgs');
    expect(nativeHelp.stdout).toContain('agent.workspace.cwd');
    expect(nativeHelp.stdout).toContain('agent.continuation.inputOptions');
    expect(nativeHelp.stdout).toContain('root move <artifact-root>');
    expect(nativeHelp.stdout).toContain('spec sync <change-name> <capability> --input <json-file>');
    expect(nativeHelp.stdout).toContain('doctor [<change-name>]');
    expect(nativeHelp.stdout).not.toContain('hook-guard');

    const statusHelp = runCli('native', 'status', '--help');
    expect(statusHelp.status).toBe(0);
    expect(statusHelp.stdout).toContain('Usage: comet native status');
    expect(statusHelp.stdout).toContain('--cursor <token>');
    expect(statusHelp.stdout).toContain('--project-root <path>');
  });

  it('separates repository evals from Engine Run runtime checks', () => {
    const evalHelp = runCli('eval', '--help');
    const skillCheckHelp = runCli('skill', 'check', '--help');

    expect(evalHelp.status, evalHelp.stderr).toBe(0);
    expect(skillCheckHelp.status, skillCheckHelp.stderr).toBe(0);
    expect(evalHelp.stdout).toContain(
      'Evaluate a Skill, SDK application or eval manifest and generate results',
    );
    expect(evalHelp.stdout).toContain('SDK application.json');
    expect(evalHelp.stdout).toContain('Usage: comet eval [options] [target]');
    expect(evalHelp.stdout).toContain('--suite <suite>');
    expect(evalHelp.stdout).toContain('--model <model>');
    expect(evalHelp.stdout).toContain('--base-url <url>');
    expect(evalHelp.stdout).toContain('--judge-model <model>');
    expect(evalHelp.stdout).toContain('--judge-base-url <url>');
    expect(evalHelp.stdout).toContain('--collect');
    expect(evalHelp.stdout).not.toContain('run [options]');
    expect(evalHelp.stdout).not.toContain('collect [options]');
    expect(skillCheckHelp.stdout).toContain('Check deterministic Engine Run runtime checks.');
    expect(skillCheckHelp.stdout).toContain('Use comet eval');
    expect(skillCheckHelp.stdout).toContain('reports');
    expect(skillCheckHelp.stdout).toContain('Runtime check scope');
    expect(skillCheckHelp.stdout).not.toContain('Runtime eval scope');
    expect(skillCheckHelp.stdout).not.toContain('general Skill evals');
  });

  it('does not expose the old skill eval command', () => {
    const help = runCli('skill', '--help');

    expect(help.status, help.stderr).toBe(0);
    expect(help.stdout).toContain('check [options]');
    expect(help.stdout).not.toContain('eval [options]');
  });

  it.each(['init', 'update'])('explains shared resume instructions in %s help', (command) => {
    const help = runCli(command, '--help');
    expect(help.status, help.stderr).toBe(0);
    expect(help.stdout).toContain('--ambient-resume <mode>');
    expect(help.stdout).toContain('--claude-instructions <file>');
    expect(help.stdout).toContain('AGENTS.md');
    expect(help.stdout).toContain('teammates');
  });

  it('exposes explicit update target controls', () => {
    const help = runCli('update', '--help');

    expect(help.status, help.stderr).toBe(0);
    expect(help.stdout).toContain('--self-update');
    expect(help.stdout).toContain('--skip-self-update');
    expect(help.stdout).toContain('--platform <platform>');
    expect(help.stdout).not.toContain('--skip-npm');
  });

  it('exposes explicit init target controls', () => {
    const help = runCli('init', '--help');

    expect(help.status, help.stderr).toBe(0);
    expect(help.stdout).toContain('--platform <platform>');
  });

  it('keeps SDK Creator start, resume and action requests out of the publish surface', () => {
    const creatorHelp = runCli('creator', '--help');
    const publishHelp = runCli('publish', '--help');

    expect(creatorHelp.status, creatorHelp.stderr).toBe(0);
    expect(publishHelp.status, publishHelp.stderr).toBe(0);
    expect(creatorHelp.stdout).toContain('status [options] <name>');
    expect(creatorHelp.stdout).toContain('next [options] <name>');
    expect(creatorHelp.stdout).toContain('start [options] <name>');
    expect(creatorHelp.stdout).toContain('dispatch [options] <name>');
    expect(creatorHelp.stdout).toContain('guide [options]');
    expect(publishHelp.stdout).not.toContain('list [options]');
    expect(publishHelp.stdout).not.toContain('status [options] <name>');
    expect(publishHelp.stdout).not.toContain('next [options] <name>');
    expect(publishHelp.stdout).not.toContain('start [options] <name>');
    expect(publishHelp.stdout).not.toContain('dispatch [options] <name>');
    expect(publishHelp.stdout).toContain('review [options] <name>');
    expect(publishHelp.stdout).toContain('distribute [options] <name>');
  });

  it('documents required goal, installation target, host and current SDK request inputs', () => {
    const startHelp = runCli('creator', 'start', '--help');
    const dispatchHelp = runCli('creator', 'dispatch', '--help');
    expect(startHelp.status, startHelp.stderr).toBe(0);
    expect(dispatchHelp.status, dispatchHelp.stderr).toBe(0);
    for (const input of ['--goal <text>', '--install-target <directory>', '--host <host>'])
      expect(startHelp.stdout).toContain(input);
    expect(startHelp.stdout).toContain('codex');
    expect(startHelp.stdout).toContain('claude-code');
    expect(dispatchHelp.stdout).toContain('--request <path>');
  });

  it('distinguishes read-only Creator inspection from advancing local steps', () => {
    const statusHelp = runCli('creator', 'status', '--help');
    const nextHelp = runCli('creator', 'next', '--help');
    expect(statusHelp.status, statusHelp.stderr).toBe(0);
    expect(nextHelp.status, nextHelp.stderr).toBe(0);
    expect(statusHelp.stdout).toContain('Read the current Creator Run');
    expect(nextHelp.stdout).toContain('Advance local Creator steps');
    expect(nextHelp.stdout).not.toContain('Print the single recommended');
  });

  it('documents Runtime request shape and complete application or portable workflow calls', () => {
    const help = runCli('runtime', 'dispatch', '--help');
    expect(help.status, help.stderr).toBe(0);
    expect(help.stdout).toContain('--application native --request request.json --project-root .');
    expect(help.stdout).toContain('--application-file ./application.json --request request.json');
    expect(help.stdout).toContain('--workflow workflow.json --root-dir .comet/runs');
    expect(help.stdout).toContain('{"operation":"inspect","runId":"change-name"}');
    expect(help.stdout).toContain('classic-full, classic-hotfix, classic-tweak');
  });

  it('returns all missing Creator inputs in one machine-readable response', () => {
    const result = runCli('creator', 'start', '--json');
    expect(result.status).toBe(1);
    expect(JSON.parse(result.stdout)).toMatchObject({
      status: 'failed',
      usage: {
        command: 'comet creator start [options] <name>',
        requiredArguments: ['<name>'],
        missingOptions: ['--goal <text>', '--install-target <directory>'],
        helpCommand: 'comet creator start --help',
      },
    });
  });

  it.each([
    ['propose', ['--file', 'plan.json']],
    ['init', ['--file', 'plan.json']],
    ['resolve', ['--candidate', 'original']],
    ['authoring-plan', []],
    ['authoring-record', ['--lane', 'original', '--file', 'plan.json']],
    ['generate', []],
  ])('rejects legacy Creator %s without changing user files or creating a Run', (command, args) => {
    const project = mkdtempSync(path.join(tmpdir(), 'comet-creator-legacy-cli-'));
    const marker = path.join(project, 'plan.json');
    const original = '{"userFile":"preserved"}\n';
    writeFileSync(marker, original);
    try {
      const result = runCli('creator', command, 'original', '--project', project, ...args);
      expect(result.status).toBe(1);
      expect(result.stderr + result.stdout).toContain('error:');
      expect(readFileSync(marker, 'utf8')).toBe(original);
      expect(existsSync(path.join(project, '.comet'))).toBe(false);
    } finally {
      rmSync(project, { recursive: true, force: true });
    }
  });

  it('uses eval wording for advanced Bundle evidence commands', () => {
    const help = runCli('bundle', '--help');

    expect(help.status, help.stderr).toBe(0);
    expect(help.stdout).toContain('eval-plan');
    expect(help.stdout).toContain('eval-record');
    expect(help.stdout).not.toContain('benchmark-plan');
    expect(help.stdout).not.toContain('benchmark-record');
  });

  it('exposes ambient resume probe help', () => {
    const help = runCli('--help');
    const commandHelp = runCli('resume-probe', '--help');

    expect(help.status, help.stderr).toBe(0);
    expect(commandHelp.status, commandHelp.stderr).toBe(0);
    expect(help.stdout).toContain('resume-probe');
    expect(commandHelp.stdout).toContain(
      'Determine whether the current request should resume an active Comet workflow',
    );
    expect(commandHelp.stdout).toContain('--utterance');
    expect(commandHelp.stdout).toContain('--stdin');
    expect(commandHelp.stdout).toContain('--json');
    expect(commandHelp.stdout).toContain('--no-workflow-work');
    expect(commandHelp.stdout).not.toContain('--no-non-trivial-work');
    expect(commandHelp.stdout).toContain('--already-in-comet-flow');
  });

  it('exposes explicit CodeGraph initialization and authorized doctor repair controls', () => {
    const initHelp = runCli('init', '--help');
    const doctorHelp = runCli('doctor', '--help');

    expect(initHelp.status, initHelp.stderr).toBe(0);
    expect(doctorHelp.status, doctorHelp.stderr).toBe(0);
    expect(initHelp.stdout).toContain('--codegraph <action>');
    expect(doctorHelp.stdout).toContain('--yes');
    expect(doctorHelp.stdout).toContain('CodeGraph indexing');
    expect(doctorHelp.stdout.replace(/\s+/gu, ' ')).toContain(
      'back up and replace a corrupt project registry',
    );
  });
});
