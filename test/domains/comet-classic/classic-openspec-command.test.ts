import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { spawnSync } from 'child_process';
import { promises as fs } from 'fs';
import os from 'os';
import path from 'path';

import { resolveNodeCliCommand } from '../../../platform/process/node-cli-command.js';
import { executeClassicOpenSpec } from '../../../domains/comet-classic/classic-openspec-command.js';
import { runClassicCli } from '../../../domains/comet-classic/classic-cli.js';
import {
  COMET_CHANGE_OWNER_SCHEMA,
  registerSdkChangeOwner,
} from '../../../domains/workflow-contract/change-runtime-owner.js';

vi.mock('child_process', () => ({
  spawnSync: vi.fn(),
}));
vi.mock('../../../platform/process/node-cli-command.js', () => ({
  assertNodeCliCommandAvailable: vi.fn(),
  resolveNodeCliCommand: vi.fn((command: string, args: string[]) => ({ command, args })),
}));

const mockedSpawnSync = vi.mocked(spawnSync);

describe('Classic OpenSpec adapter', () => {
  let projectRoot: string;
  let previousCwd: string;

  beforeEach(async () => {
    vi.resetAllMocks();
    previousCwd = process.cwd();
    projectRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'comet-classic-openspec-'));
    await fs.mkdir(path.join(projectRoot, '.git'));
    await fs.mkdir(path.join(projectRoot, '.comet'));
    await fs.writeFile(
      path.join(projectRoot, '.comet', 'config.yaml'),
      [
        'schema: comet.project.v1',
        'default_workflow: classic',
        'workflows: [classic]',
        'native:',
        '  artifact_root: docs',
        'classic:',
        '  artifact_layout: docs',
        '',
      ].join('\n'),
      'utf8',
    );
    await fs.mkdir(path.join(projectRoot, 'docs', 'openspec'), { recursive: true });
    await fs.writeFile(
      path.join(projectRoot, 'docs', 'openspec', 'config.yaml'),
      'schema: spec-driven\n',
      'utf8',
    );
    process.chdir(projectRoot);
  });

  afterEach(async () => {
    process.chdir(previousCwd);
    await fs.rm(projectRoot, { recursive: true, force: true });
  });

  async function seedReadyArchiveChange(): Promise<void> {
    mockedSpawnSync.mockReturnValue({
      pid: 1,
      output: [null, '', ''],
      stdout: '',
      stderr: '',
      status: 1,
      signal: null,
    });
    expect(
      (await runClassicCli(['state', 'init', 'demo', 'full', '--runtime', 'compat'])).exitCode,
    ).toBe(0);
    const previousForcePhase = process.env.COMET_FORCE_PHASE;
    process.env.COMET_FORCE_PHASE = '1';
    try {
      expect((await runClassicCli(['state', 'set', 'demo', 'phase', 'archive'])).exitCode).toBe(0);
    } finally {
      if (previousForcePhase === undefined) delete process.env.COMET_FORCE_PHASE;
      else process.env.COMET_FORCE_PHASE = previousForcePhase;
    }
    expect((await runClassicCli(['state', 'set', 'demo', 'verify_result', 'pass'])).exitCode).toBe(
      0,
    );
    expect((await runClassicCli(['state', 'transition', 'demo', 'archive-confirm'])).exitCode).toBe(
      0,
    );
  }

  it('runs OpenSpec from the configured base and preserves output, JSON args, and exit code', async () => {
    mockedSpawnSync.mockReturnValue({
      pid: 1,
      output: [null, '{"changes":[]}\n', 'warning\n'],
      stdout: '{"changes":[]}\n',
      stderr: 'warning\n',
      status: 9,
      signal: null,
    });

    const result = await runClassicCli(['openspec', '--', 'status', '--change', 'demo', '--json']);

    expect(mockedSpawnSync).toHaveBeenCalledWith(
      'openspec',
      ['status', '--change', 'demo', '--json'],
      expect.objectContaining({ cwd: path.join(projectRoot, 'docs') }),
    );
    expect(result).toEqual({
      exitCode: 9,
      executionCompleted: true,
      stdout: '{"changes":[]}\n',
      stderr: 'warning\n',
    });
  });

  it('does not forward an SDK-owned Archive through the public OpenSpec adapter', async () => {
    const change = path.join(projectRoot, 'docs', 'openspec', 'changes', 'demo');
    await fs.mkdir(change, { recursive: true });
    await fs.writeFile(path.join(change, '.comet.yaml'), 'workflow: full\nphase: archive\n');
    await registerSdkChangeOwner(projectRoot, {
      schema: COMET_CHANGE_OWNER_SCHEMA,
      workflow: 'classic',
      change: 'demo',
      format: 'sdk',
      application: 'classic-full',
      runId: 'demo',
    });
    const result = await runClassicCli(['openspec', '--', 'archive', 'demo', '--yes']);
    expect(result.exitCode).not.toBe(0);
    expect(result.stderr).toMatch(/SDK.*Archive/);
    expect(mockedSpawnSync).not.toHaveBeenCalled();
    await expect(
      fs.stat(path.join(projectRoot, 'docs', 'openspec', 'changes', 'demo', '.comet.yaml')),
    ).resolves.toBeDefined();
  });

  it('uses the configured docs root when a standalone OpenSpec root also exists', async () => {
    await fs.mkdir(path.join(projectRoot, 'openspec'));
    mockedSpawnSync.mockReturnValue({
      pid: 1,
      output: [null, 'standalone root is independent\n', ''],
      stdout: 'standalone root is independent\n',
      stderr: '',
      status: 0,
      signal: null,
    });

    const result = await runClassicCli(['openspec', 'status']);

    expect(result).toEqual({
      exitCode: 0,
      executionCompleted: true,
      stdout: 'standalone root is independent\n',
      stderr: undefined,
    });
    expect(mockedSpawnSync).toHaveBeenCalledWith(
      'openspec',
      ['status'],
      expect.objectContaining({ cwd: path.join(projectRoot, 'docs') }),
    );
  });

  it('validates completed status files in the same adapter invocation without another subprocess', async () => {
    const directory = path.join(projectRoot, 'docs/openspec/changes/demo');
    await fs.mkdir(directory, { recursive: true });
    await fs.writeFile(path.join(directory, '.openspec.yaml'), 'schema: spec-driven\n');
    await fs.writeFile(path.join(directory, 'proposal.md'), '# Proposal\n');
    await fs.writeFile(path.join(directory, 'tasks.md'), '- [ ] Implement\n');
    mockedSpawnSync.mockReturnValue({
      pid: 1,
      output: [],
      stderr: '',
      status: 0,
      signal: null,
      stdout: JSON.stringify({
        changeRoot: directory,
        applyRequires: ['tasks'],
        artifacts: ['proposal', 'tasks'].map((id) => ({
          id,
          status: 'done',
          requires: [],
          outputPath: `${id}.md`,
        })),
      }),
    });
    const invoke = () =>
      runClassicCli(['openspec', '--agent-json', '--', 'status', '--change', 'demo', '--json']);
    const complete = await invoke();
    expect(complete.exitCode, complete.stdout).toBe(0);
    expect(JSON.parse(complete.stdout!).data).toMatchObject({
      artifactRequirements: { problems: [], required: ['tasks', 'proposal'] },
      nextAction: null,
    });
    expect(mockedSpawnSync).toHaveBeenCalledTimes(1);
    await fs.writeFile(path.join(directory, 'tasks.md'), '');
    const missing = await invoke();
    expect(missing.exitCode).toBe(1);
    expect(JSON.parse(missing.stdout!).data).toMatchObject({
      upstream: { exitCode: 0 },
      nextAction: null,
    });
    expect(JSON.parse(missing.stdout!).data.artifactRequirements.problems.join('\n')).toContain(
      'missing or empty',
    );
    expect(mockedSpawnSync).toHaveBeenCalledTimes(2);
  });

  it('returns executable adapter next actions while preserving the raw upstream context', async () => {
    mockedSpawnSync.mockReturnValue({
      pid: 1,
      output: [],
      stdout: JSON.stringify({
        changeName: 'demo',
        nextSteps: ['openspec instructions proposal --change demo'],
        artifacts: [{ id: 'proposal', status: 'ready' }],
      }),
      stderr: '',
      status: 0,
      signal: null,
    });
    const status = JSON.parse(
      (
        await runClassicCli([
          'openspec',
          '--agent-json',
          '--',
          'status',
          '--change',
          'demo',
          '--json',
        ])
      ).stdout!,
    );
    expect(status.data.upstream.cwd).toBe(path.join(projectRoot, 'docs'));
    expect(status.data.upstream.data.nextSteps).toEqual([
      'openspec instructions proposal --change demo',
    ]);
    expect(status.data.nextAction.cwd).toBe(projectRoot);
    expect(status.data.nextAction.argv).toEqual([
      'comet',
      'classic',
      'openspec',
      '--agent-json',
      '--',
      'instructions',
      'proposal',
      '--change',
      'demo',
      '--json',
    ]);
    mockedSpawnSync.mockReturnValue({
      pid: 1,
      output: [],
      stdout: '{"template":"# Proposal"}',
      stderr: '',
      status: 0,
      signal: null,
    });
    const instructions = await runClassicCli(status.data.nextAction.argv.slice(2));
    expect(instructions.exitCode).toBe(0);
    expect(mockedSpawnSync).toHaveBeenLastCalledWith(
      'openspec',
      ['instructions', 'proposal', '--change', 'demo', '--json'],
      expect.objectContaining({ cwd: path.join(projectRoot, 'docs'), shell: false }),
    );
    expect(JSON.parse(instructions.stdout!).data.nextAction.argv).toContain('status');
  });

  it('separates Classic planning from implementation without granting sibling edits', async () => {
    const base = path.join(projectRoot, 'docs');
    const openSpecRoot = path.join(base, 'openspec');
    const changeDir = path.join(openSpecRoot, 'changes/demo');
    const planningHome = { kind: 'repo', root: base, changesDir: path.dirname(changeDir) };
    const status = {
      changeName: 'demo',
      changeRoot: changeDir,
      planningHome,
      actionContext: {
        mode: 'repo-local',
        allowedEditRoots: [base],
        constraints: [
          'Repo-local change artifacts and implementation edits are scoped to this project.',
        ],
      },
      artifacts: [{ id: 'proposal', status: 'ready', outputPath: 'proposal.md', requires: [] }],
      applyRequires: ['proposal'],
    };
    const mock = (data: unknown) =>
      mockedSpawnSync.mockReturnValue({
        pid: 1,
        output: [],
        stdout: JSON.stringify(data),
        stderr: '',
        status: 0,
        signal: null,
      });
    mock(status);
    const args = ['status', '--change', 'demo', '--json'];
    const raw = await runClassicCli(['openspec', '--', ...args]);
    expect(raw.stdout).toBe(JSON.stringify(status));
    const response = await runClassicCli(['openspec', '--agent-json', '--', ...args]);
    const { data, agent } = JSON.parse(response.stdout!);
    expect(data.workspace).toMatchObject({ projectRoot, openSpecRoot, changeDir });
    expect(data.upstream.data).toEqual(status);
    expect(data.nextAction).toMatchObject({ cwd: projectRoot, kind: 'openspec' });
    expect(data.nextAction.reason).toMatch(/planning.*Build.*access/iu);
    expect(agent.continuation.reason).toBe(data.nextAction.reason);
    expect(data.nextAction.argv).toContain('proposal');
    mock({ changeDir, planningHome, outputPath: 'proposal.md', artifactId: 'proposal' });
    const instructions = JSON.parse((await runClassicCli(data.nextAction.argv.slice(2))).stdout!);
    expect(instructions.data.workspace).toEqual(data.workspace);
    expect(instructions.agent.continuation.reason).toMatch(/artifact.*Build/iu);
    expect(instructions.data.nextAction.argv).toContain('status');
    mock({ changeDir, state: 'all_done' });
    const apply = await runClassicCli([
      'openspec',
      '--agent-json',
      '--',
      'instructions',
      'apply',
      '--change',
      'demo',
      '--json',
    ]);
    expect(JSON.parse(apply.stdout!).data.nextAction.reason).not.toMatch(
      /planning|complete.*artifact/iu,
    );
    expect(mockedSpawnSync).toHaveBeenCalledTimes(4);
  });

  it('identifies OpenSpec artifact instructions independently of option order', async () => {
    const changeDir = path.join(projectRoot, 'docs/openspec/changes/demo');
    const instructions = async (args: string[], data: object) => {
      mockedSpawnSync.mockReturnValue({
        pid: 1,
        output: [],
        stdout: JSON.stringify(data),
        stderr: '',
        status: 0,
        signal: null,
      });
      const result = await runClassicCli([
        'openspec',
        '--agent-json',
        '--',
        'instructions',
        ...args,
      ]);
      return JSON.parse(result.stdout!);
    };
    const output = { changeDir, artifactId: 'contract', outputPath: 'contract.md' };
    for (const args of [
      ['--change', 'demo', 'contract', '--json'],
      ['--schema', 'custom', '--change=demo', '--json', 'contract'],
      ['--store=local', 'contract', '--change', 'demo', '--json'],
    ]) {
      const result = await instructions(args, output);
      expect(result.exitCode).toBe(0);
      expect(result.data.workspace.changeDir).toBe(changeDir);
      expect(result.data.nextAction.reason).toMatch(/artifact.*Build/iu);
      const mismatched = await instructions(args, { ...output, artifactId: 'other' });
      expect(mismatched.exitCode).not.toBe(0);
      expect(mismatched.data.nextAction).toBeNull();
    }
    for (const operation of ['apply', 'archive', 'create']) {
      const result = await instructions(['--change', 'demo', operation, '--json'], { changeDir });
      expect(result.exitCode).toBe(0);
      expect(result.data.workspace).toEqual({ projectRoot });
      expect(result.data.nextAction.reason).not.toMatch(/planning|artifact/iu);
    }
  });

  it('withholds Classic planning actions for mismatched OpenSpec roots and outputs', async () => {
    const changeDir = path.join(projectRoot, 'docs/openspec/changes/demo');
    const sibling = path.resolve(projectRoot, '../backend-code');
    for (const [command, data] of [
      [['status'], { changeName: 'another' }],
      [['status'], { changeRoot: sibling }],
      [
        ['status'],
        {
          changeRoot: changeDir,
          artifacts: [{ id: 'proposal', status: 'ready', outputPath: '../backend-code/README.md' }],
        },
      ],
      [['status'], { changeRoot: changeDir, planningHome: { root: sibling } }],
      [['status'], { changeRoot: changeDir, planningHome: { changesDir: sibling } }],
      [['status'], { changeRoot: changeDir, actionContext: { allowedEditRoots: [sibling] } }],
      [['instructions', 'proposal'], { changeDir: sibling }],
      [['instructions', 'proposal'], { changeDir, artifactId: 'tasks', outputPath: 'tasks.md' }],
      [['instructions', 'proposal'], { changeDir, outputPath: '../other/proposal.md' }],
      [
        ['instructions', 'proposal'],
        {
          changeDir,
          outputPath: 'proposal.md',
          resolvedOutputPath: path.join(sibling, 'proposal.md'),
        },
      ],
    ] as const) {
      mockedSpawnSync.mockReturnValue({
        pid: 1,
        output: [],
        stdout: JSON.stringify(data),
        stderr: '',
        status: 0,
        signal: null,
      });
      const response = await runClassicCli([
        'openspec',
        '--agent-json',
        '--',
        ...command,
        '--change',
        'demo',
        '--json',
      ]);
      expect(response.exitCode, JSON.stringify(data)).not.toBe(0);
      expect(JSON.parse(response.stdout!)).toMatchObject({
        data: {
          issues: [{ code: 'CLASSIC_OPENSPEC_SCOPE_MISMATCH' }],
          upstream: { exitCode: 0, data },
          nextAction: null,
        },
        agent: { continuation: null },
      });
    }
  });

  it('checks the output directory before following an OpenSpec instruction through a linked folder', async () => {
    const changeDir = path.join(projectRoot, 'docs/openspec/changes/demo');
    const code = path.join(projectRoot, 'frontend');
    await fs.mkdir(code);
    await fs.mkdir(changeDir, { recursive: true });
    await fs.symlink(
      code,
      path.join(changeDir, 'specs'),
      process.platform === 'win32' ? 'junction' : 'dir',
    );
    const upstream = { changeDir, artifactId: 'specs', outputPath: 'specs/**/*.md' };
    mockedSpawnSync.mockReturnValue({
      pid: 1,
      output: [],
      stdout: JSON.stringify(upstream),
      stderr: '',
      status: 0,
      signal: null,
    });
    const result = await runClassicCli([
      'openspec',
      '--agent-json',
      '--',
      'instructions',
      'specs',
      '--change=demo',
      '--json',
    ]);
    expect(result.exitCode).toBe(1);
    expect(JSON.parse(result.stdout!)).toMatchObject({
      data: {
        issues: [{ code: 'CLASSIC_OPENSPEC_SCOPE_MISMATCH' }],
        upstream: { data: upstream },
        nextAction: null,
      },
    });
    expect(await fs.readdir(code)).toEqual([]);
  });

  it('writes an explicit capability association draft when creating a change', async () => {
    await fs.mkdir(path.join(projectRoot, 'docs', 'openspec', 'specs', 'authentication'), {
      recursive: true,
    });
    await fs.writeFile(
      path.join(projectRoot, 'docs', 'openspec', 'specs', 'authentication', 'spec.md'),
      '# Authentication\n',
      'utf8',
    );
    await fs.mkdir(path.join(projectRoot, 'docs', 'openspec', 'changes', 'demo'), {
      recursive: true,
    });
    mockedSpawnSync.mockReturnValue({
      pid: 1,
      output: [],
      stdout: '{"changeName":"demo"}',
      stderr: '',
      status: 0,
      signal: null,
    });

    const result = await runClassicCli([
      'openspec',
      '--agent-json',
      '--',
      'new',
      'change',
      'demo',
      '--capability',
      'authentication',
    ]);

    expect(result.exitCode).toBe(0);
    const output = JSON.parse(result.stdout!);
    expect(output.data.capabilityDiscovery.associationDraft).toMatchObject({
      status: 'explicit',
      capability: 'authentication',
    });
    await expect(
      fs.readFile(
        path.join(
          projectRoot,
          'docs',
          'openspec',
          'changes',
          'demo',
          'capability-association.yaml',
        ),
        'utf8',
      ),
    ).resolves.toContain('schema: comet.capability-association.v1');
    expect(mockedSpawnSync).toHaveBeenCalledWith(
      'openspec',
      ['new', 'change', 'demo'],
      expect.objectContaining({ cwd: path.join(projectRoot, 'docs') }),
    );
  });

  it('fails closed when the configured OpenSpec root is missing', async () => {
    await fs.rm(path.join(projectRoot, 'docs', 'openspec'), { recursive: true });

    const result = await runClassicCli(['openspec', 'status']);

    expect(result.exitCode).toBe(70);
    expect(result.stderr).toContain('Configured Classic OpenSpec root is missing');
    expect(mockedSpawnSync).not.toHaveBeenCalled();
  });

  it('fails closed when the configured OpenSpec root was not initialized', async () => {
    await fs.rm(path.join(projectRoot, 'docs', 'openspec', 'config.yaml'));

    const result = await runClassicCli(['openspec', 'status']);

    expect(result.exitCode).toBe(70);
    expect(result.stderr).toContain('Classic OpenSpec root is unhealthy');
    expect(result.stderr).toContain('config.yaml is missing');
    expect(mockedSpawnSync).not.toHaveBeenCalled();
  });

  it('fails closed when the configured OpenSpec project config is corrupt', async () => {
    await fs.writeFile(
      path.join(projectRoot, 'docs', 'openspec', 'config.yaml'),
      'schema: [broken\n',
      'utf8',
    );

    const result = await runClassicCli(['openspec', 'status']);

    expect(result.exitCode).toBe(70);
    expect(result.stderr).toContain('Classic OpenSpec root is unhealthy');
    expect(result.stderr).toContain('invalid YAML');
    expect(mockedSpawnSync).not.toHaveBeenCalled();
  });

  it('routes archive through the shared adapter and preserves OpenSpec process output', async () => {
    await seedReadyArchiveChange();
    mockedSpawnSync.mockReturnValue({
      pid: 1,
      output: [null, 'archive stdout\n', 'archive stderr\n'],
      stdout: 'archive stdout\n',
      stderr: 'archive stderr\n',
      status: 9,
      signal: null,
    });
    const stderrWrite = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);

    let result: Awaited<ReturnType<typeof runClassicCli>>;
    try {
      result = await runClassicCli(['archive', 'demo']);
    } finally {
      stderrWrite.mockRestore();
    }

    expect(mockedSpawnSync).toHaveBeenCalledWith(
      'openspec',
      ['archive', 'demo', '--yes'],
      expect.objectContaining({
        cwd: path.join(projectRoot, 'docs'),
        windowsHide: true,
      }),
    );
    expect(result.exitCode).toBe(9);
    expect(result.stdout).toBe('archive stdout\n');
    expect(result.stderr).toContain('archive stderr\n');
  });

  it('uses the shared missing-executable exit mapping without moving the active change', async () => {
    await seedReadyArchiveChange();
    mockedSpawnSync.mockReturnValue({
      pid: 1,
      output: [null, '', ''],
      stdout: '',
      stderr: '',
      status: null,
      signal: null,
      error: Object.assign(new Error('spawn openspec ENOENT'), { code: 'ENOENT' }),
    });

    const result = await runClassicCli(['archive', 'demo']);

    expect(result.exitCode).toBe(127);
    expect(result.stderr).toContain('OpenSpec CLI not found: openspec');
    await expect(
      fs.access(path.join(projectRoot, 'docs', 'openspec', 'changes', 'demo', '.comet.yaml')),
    ).resolves.toBeUndefined();
  });

  it.each([
    { code: 'ENOENT', pid: 0, notStarted: true },
    { code: 'EACCES', pid: 0, notStarted: true },
    { code: 'ENOEXEC', pid: 0, notStarted: true },
    { code: 'ETIMEDOUT', pid: 42, notStarted: false },
    { code: 'ENOBUFS', pid: 42, notStarted: false },
    { code: 'ENOENT', pid: 42, notStarted: false },
    { code: 'EIO', pid: 0, notStarted: false },
  ])(
    'classifies spawn $code with pid $pid without guessing from output',
    async ({ code, pid, notStarted }) => {
      mockedSpawnSync.mockReturnValue({
        pid,
        output: [null, '', 'OpenSpec CLI not found: misleading stderr'],
        stdout: '',
        stderr: 'OpenSpec CLI not found: misleading stderr',
        status: null,
        signal: null,
        error: Object.assign(new Error(`spawn openspec ${code}`), { code }),
      });
      const result = await executeClassicOpenSpec(['archive', 'demo', '--yes'], projectRoot);
      expect(result.executionStarted).toBe(notStarted ? false : undefined);
      expect(result.exitCode).not.toBe(0);
    },
  );

  it.each([
    { message: 'ENOENT: missing openspec.cmd', code: 'ENOENT', exitCode: 127 },
    { message: 'Node CLI entry is missing: openspec.js', code: undefined, exitCode: 70 },
    { message: 'Unsupported Node CLI shim: openspec.cmd', code: undefined, exitCode: 70 },
  ])(
    'reports resolver failure before any process starts: $message',
    async ({ message, code, exitCode }) => {
      vi.mocked(resolveNodeCliCommand).mockImplementationOnce(() => {
        throw Object.assign(new Error(message), { code });
      });
      const result = await executeClassicOpenSpec(['archive', 'demo', '--yes'], projectRoot);
      expect(result).toEqual({ exitCode, executionStarted: false, stderr: message });
      expect(mockedSpawnSync).not.toHaveBeenCalled();
    },
  );
});
