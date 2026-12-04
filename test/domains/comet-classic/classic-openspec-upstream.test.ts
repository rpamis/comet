import { spawnSync } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parse, stringify } from 'yaml';
import { requiredArtifactClosure } from '../../../domains/comet-classic/classic-artifact-requirements.js';

import { inspectClassicSdkRun } from '../../../domains/comet-classic/classic-sdk-status.js';
import { inspectCometProjectStatus } from '../../../domains/comet-entry/project-status.js';
import { runClassicCli } from '../../../domains/comet-classic/classic-cli.js';
import { prepareClassicLegacyProject } from '../../helpers/classic-project.js';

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

describe('real external OpenSpec status', () => {
  it('takes plain change task progress from the real openspec list', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'classic-upstream-status-'));
    roots.push(root);
    await prepareClassicLegacyProject(root);
    const change = path.join(root, 'openspec/changes/plain');
    await fs.mkdir(change, { recursive: true });
    // OpenSpec 1.11.0 counts `*[ ]` as an open task; Classic task rules do not.
    await fs.writeFile(path.join(change, 'tasks.md'), '- [x] Done\n*[ ] Still open\n');
    const previous = process.env.COMET_OPENSPEC;
    process.env.COMET_OPENSPEC = path.join(packageRoot!, 'bin/openspec.js');
    try {
      const status = await inspectCometProjectStatus(root);
      expect(status.unmanagedOpenSpec).toEqual([
        expect.objectContaining({
          name: 'plain',
          archiveReady: false,
          tasksCompleted: 1,
          tasksTotal: 2,
        }),
      ]);
    } finally {
      if (previous === undefined) delete process.env.COMET_OPENSPEC;
      else process.env.COMET_OPENSPEC = previous;
    }
  });
  it.each(['full', 'hotfix', 'tweak'])(
    'creates the OpenSpec base before SDK %s initialization and resumes it',
    async (profile) => {
      const root = await fs.mkdtemp(path.join(os.tmpdir(), 'classic-upstream-create-'));
      roots.push(root);
      await prepareClassicLegacyProject(root);
      const git = spawnSync('git', ['init', '-b', 'main'], { cwd: root, encoding: 'utf8' });
      expect(git.status, git.stderr).toBe(0);
      const env = {
        ...process.env,
        HOME: root,
        USERPROFILE: root,
        XDG_CONFIG_HOME: path.join(root, 'config'),
        CI: 'true',
        DO_NOT_TRACK: '1',
        OPENSPEC_TELEMETRY: '0',
      };
      const created = spawnSync(
        process.execPath,
        [path.join(packageRoot!, 'bin/openspec.js'), 'new', 'change', 'demo'],
        { cwd: root, encoding: 'utf8', timeout: 30000, env },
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
          env: {
            ...process.env,
            HOME: root,
            USERPROFILE: root,
            XDG_CONFIG_HOME: path.join(root, 'config'),
            CI: 'true',
            DO_NOT_TRACK: '1',
            OPENSPEC_TELEMETRY: '0',
          },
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
