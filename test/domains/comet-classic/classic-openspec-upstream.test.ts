import { spawnSync } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parse, stringify } from 'yaml';
import { requiredArtifactClosure } from '../../../domains/comet-classic/classic-artifact-requirements.js';

import { inspectClassicSdkRun } from '../../../domains/comet-classic/classic-sdk-status.js';
import { runClassicCli } from '../../../domains/comet-classic/classic-cli.js';
import { prepareClassicLegacyProject } from '../../helpers/classic-project.js';
import { ensureCliBuilt } from '../../helpers/ensure-cli-built.js';

const packageRoot = process.env.COMET_TEST_OPENSPEC_PACKAGE;
if (!packageRoot)
  throw new Error(
    'Run pnpm test:openspec-upstream or set COMET_TEST_OPENSPEC_PACKAGE to an installed upstream package',
  );
const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0))
    await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

function openSpecEnv(root: string): NodeJS.ProcessEnv {
  const profile = path.join(root, 'profile');
  return {
    ...process.env,
    HOME: profile,
    USERPROFILE: profile,
    XDG_CONFIG_HOME: path.join(profile, 'config'),
    XDG_DATA_HOME: path.join(profile, 'data'),
    APPDATA: path.join(profile, 'appdata'),
    LOCALAPPDATA: path.join(profile, 'local'),
    COMET_DATA_DIR: path.join(profile, 'comet'),
    COMET_DAEMON: 'off',
    CI: 'true',
    DO_NOT_TRACK: '1',
    OPENSPEC_TELEMETRY: '0',
  };
}

describe('real external OpenSpec status', () => {
  it.each(['docs', 'legacy'])(
    'keeps Classic Open in the %s planning project with two sibling Git checkouts',
    async (layout) => {
      const base = await fs.mkdtemp(path.join(os.tmpdir(), 'comet-classic-repos-'));
      roots.push(base);
      const root = path.join(base, 'requirements-repo');
      const code = ['backend-code', 'frontend-code'].map((name) => path.join(base, name));
      const openSpecBase = layout === 'docs' ? path.join(root, 'docs') : root;
      const openSpecRoot = path.join(openSpecBase, 'openspec');
      const changeDir = path.join(openSpecRoot, 'changes/kanban');
      await fs.mkdir(path.join(root, '.comet'), { recursive: true });
      await fs.mkdir(path.join(openSpecRoot, 'changes'), { recursive: true });
      await fs.mkdir(path.join(openSpecRoot, 'specs'), { recursive: true });
      await fs.writeFile(
        path.join(root, '.comet/config.yaml'),
        stringify({
          schema: 'comet.project.v1',
          default_workflow: 'classic',
          workflows: ['classic'],
          classic: { artifact_layout: layout },
        }),
      );
      await fs.writeFile(path.join(openSpecRoot, 'config.yaml'), 'schema: spec-driven\n');
      for (const dir of [root, ...code]) {
        const git = spawnSync('git', ['init', '-q', '-b', 'main', dir], {
          cwd: base,
          encoding: 'utf8',
        });
        expect(git.status, git.stderr).toBe(0);
      }
      const repo = path.resolve('.');
      await ensureCliBuilt(repo);
      const cli = (...args: string[]) => {
        const result = spawnSync(process.execPath, [path.join(repo, 'bin/comet.js'), ...args], {
          cwd: root,
          encoding: 'utf8',
          timeout: 30_000,
          env: { ...openSpecEnv(base), COMET_OPENSPEC: path.join(packageRoot!, 'bin/openspec.js') },
        });
        expect(result.status, result.stderr + result.stdout).toBe(0);
        return JSON.parse(result.stdout);
      };
      const adapter = ['classic', 'openspec', '--agent-json', '--'];
      cli(...adapter, 'new', 'change', 'kanban');
      cli('state', 'init', 'kanban', 'full', '--isolation', 'current', '--select', '--json');
      const status = () => cli(...adapter, 'status', '--change', 'kanban', '--json');
      const first = status();
      expect(first.data.workspace).toMatchObject({ projectRoot: root, openSpecRoot, changeDir });
      expect(first.data.upstream.data.actionContext.allowedEditRoots).toEqual([openSpecBase]);
      expect(first.agent.continuation).toMatchObject({
        cwd: root,
        reason: expect.stringMatching(/planning.*Build/iu),
      });
      const proposal = cli(...first.agent.continuation.argv.slice(1));
      expect(proposal.data.upstream.data).toMatchObject({ changeDir, artifactId: 'proposal' });
      await fs.writeFile(
        path.join(changeDir, 'proposal.md'),
        '## Why\nA task board needs a task list.\n\n## What Changes\n- Show tasks.\n\n## Impact\n- ../backend-code and ../frontend-code\n',
      );
      const specs = cli(...adapter, 'instructions', '--change', 'kanban', 'specs', '--json');
      expect(specs.data.workspace.changeDir).toBe(changeDir);
      expect(specs.data.upstream.data.artifactId).toBe('specs');
      const apply = cli(...adapter, 'instructions', '--change=kanban', 'apply', '--json');
      expect(apply.data.workspace).toEqual({ projectRoot: root });
      expect(apply.data.nextAction.reason).not.toMatch(/planning|artifact/iu);
      await fs.mkdir(path.join(changeDir, 'specs/board'), { recursive: true });
      await fs.writeFile(
        path.join(changeDir, 'specs/board/spec.md'),
        '## ADDED Requirements\n\n### Requirement: Show tasks\nThe board SHALL show all tasks.\n\n#### Scenario: Empty board\n- **WHEN** opening a new board\n- **THEN** no tasks are shown\n',
      );
      await fs.writeFile(
        path.join(changeDir, 'design.md'),
        '## Context\nOne shared board.\n\n## Decisions\nUse JSON.\n',
      );
      await fs.writeFile(
        path.join(changeDir, 'tasks.md'),
        '## 1. Board\n- [ ] 1.1 Add API\n- [ ] 1.2 Build UI\n',
      );
      expect(status().data).toMatchObject({
        artifactRequirements: { problems: [] },
        nextAction: null,
      });
      cli(...adapter, 'validate', 'kanban', '--strict');
      expect(cli('guard', 'kanban', 'open', '--json').data.approvalHash).toBeTruthy();
      expect(cli('state', 'next', 'kanban', '--json').data.phase).toBe('open');
      for (const dir of code) expect(await fs.readdir(dir)).toEqual(['.git']);
    },
    90_000,
  );
  it('takes plain change task progress from the real openspec list', async () => {
    const base = await fs.mkdtemp(path.join(os.tmpdir(), 'classic-upstream-status-'));
    roots.push(base);
    const root = path.join(base, 'project');
    await prepareClassicLegacyProject(root);
    const change = path.join(root, 'openspec/changes/plain');
    await fs.mkdir(change, { recursive: true });
    // OpenSpec 1.11.0 counts `*[ ]` as an open task; Classic task rules do not.
    await fs.writeFile(path.join(change, 'tasks.md'), '- [x] Done\n*[ ] Still open\n');
    const repositoryRoot = path.resolve('.');
    await ensureCliBuilt(repositoryRoot);
    const cli = spawnSync(
      process.execPath,
      [path.join(repositoryRoot, 'bin', 'comet.js'), 'status', '--json'],
      {
        cwd: root,
        encoding: 'utf8',
        timeout: 30_000,
        env: { ...openSpecEnv(base), COMET_OPENSPEC: path.join(packageRoot, 'bin/openspec.js') },
      },
    );
    expect(cli.status, cli.stderr).toBe(0);
    const status = JSON.parse(cli.stdout);
    expect(status.workflows.classic.error).toBeUndefined();
    expect(status.unmanagedOpenSpec).toEqual([
      expect.objectContaining({
        name: 'plain',
        taskProgressSource: 'openspec',
        archiveReady: false,
        recommendedArchiveCommand: 'comet classic openspec -- archive plain',
        tasksCompleted: 1,
        tasksTotal: 2,
      }),
    ]);
  }, 60_000);
  it.each(['full', 'hotfix', 'tweak'])(
    'creates the OpenSpec base before SDK %s initialization and resumes it',
    async (profile) => {
      const root = await fs.mkdtemp(path.join(os.tmpdir(), 'classic-upstream-create-'));
      roots.push(root);
      await prepareClassicLegacyProject(root);
      const git = spawnSync('git', ['init', '-b', 'main'], { cwd: root, encoding: 'utf8' });
      expect(git.status, git.stderr).toBe(0);
      const created = spawnSync(
        process.execPath,
        [path.join(packageRoot!, 'bin/openspec.js'), 'new', 'change', 'demo'],
        { cwd: root, encoding: 'utf8', timeout: 30000, env: openSpecEnv(root) },
      );
      expect(created.status, created.stderr).toBe(0);
      const metadata = await fs.readFile(
        path.join(root, 'openspec/changes/demo/.openspec.yaml'),
        'utf8',
      );
      const cli = async (...args: string[]) =>
        runClassicCli(['state', '--json', ...args], undefined, {
          projectRoot: root,
          invocationCwd: root,
        });
      const initialized = await cli('init', 'demo', profile, '--isolation', 'current');
      expect(initialized.exitCode, initialized.stderr).toBe(0);
      const selected = await cli('select', 'demo');
      expect(selected.exitCode, selected.stderr).toBe(0);
      const first = (await inspectClassicSdkRun(root, 'demo', { readOnly: true })).run;
      expect(first.runId).toBe('demo');
      const resumed = await cli('next', 'demo');
      expect(resumed.exitCode, resumed.stderr).toBe(0);
      expect((await inspectClassicSdkRun(root, 'demo', { readOnly: true })).run).toEqual(first);
      expect(
        await fs.readFile(path.join(root, 'openspec/changes/demo/.openspec.yaml'), 'utf8'),
      ).toBe(metadata);
    },
  );
  it('exposes skipped specs, transitive requirements and schema-optional design', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'classic-upstream-'));
    roots.push(root);
    const change = path.join(root, 'openspec/changes/demo');
    await fs.mkdir(change, { recursive: true });
    await fs.writeFile(path.join(root, 'openspec/config.yaml'), 'schema: spec-driven\n');
    await fs.writeFile(
      path.join(change, '.openspec.yaml'),
      'schema: spec-driven\nskip_specs: true\n',
    );
    await fs.writeFile(path.join(change, 'proposal.md'), '# Proposal\nPure refactor.\n');
    await fs.writeFile(path.join(change, 'tasks.md'), '- [ ] Refactor and test\n');
    const status = () => {
      const result = spawnSync(
        process.execPath,
        [path.join(packageRoot, 'bin/openspec.js'), 'status', '--change', 'demo', '--json'],
        {
          cwd: root,
          encoding: 'utf8',
          timeout: 30000,
          env: openSpecEnv(root),
        },
      );
      expect(result.status, result.stderr).toBe(0);
      return JSON.parse(result.stdout);
    };
    const first = requiredArtifactClosure(status());
    expect(first.find((item) => item.id === 'specs')?.status).toBe('skipped');
    expect(first.find((item) => item.id === 'design')?.status).toBe('ready');
    expect(first.find((item) => item.id === 'tasks')?.status).toBe('done');
    const schema = parse(
      await fs.readFile(path.join(packageRoot, 'schemas/spec-driven/schema.yaml'), 'utf8'),
    );
    schema.name = 'classic-optional';
    schema.artifacts.find((item: { id: string }) => item.id === 'tasks').requires = ['specs'];
    const schemaDir = path.join(root, 'openspec/schemas/classic-optional');
    await fs.mkdir(schemaDir, { recursive: true });
    await fs.writeFile(path.join(schemaDir, 'schema.yaml'), stringify(schema));
    await fs.writeFile(
      path.join(change, '.openspec.yaml'),
      'schema: classic-optional\nskip_specs: true\n',
    );
    expect(requiredArtifactClosure(status()).map((item) => item.id)).toEqual([
      'proposal',
      'specs',
      'tasks',
    ]);
  });
});
