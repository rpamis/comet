// SIMULATED multiple historical Native documents exercise read-only pagination, not concurrent current workflow creation.
import { storedNativeChangeFixture } from '../../helpers/native-change-document.js';
import { createNativePortableChange } from '../../../domains/comet-native/native-portable-runtime.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import http from 'http';
import { promises as fs } from 'fs';
import net from 'net';
import os from 'os';
import path from 'path';
import { startDashboardServer } from '../../../domains/dashboard/server.js';
import { resolveDashboardStaticPath } from '../../../domains/dashboard/server.js';
import { upsertProjectInstallation } from '../../../platform/install/project-registry.js';
import {
  defaultProjectConfig,
  writeProjectConfig,
} from '../../../domains/comet-native/native-config.js';
import { nativeProjectPaths } from '../../../domains/comet-native/native-paths.js';
import { nativeChangeDir } from '../../../domains/comet-native/native-change.js';
import { runNativeCli } from '../../../domains/comet-native/native-cli.js';

interface HttpResult {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: string;
}

// vitest's bundled fetch (undici) refuses to bind a 127.0.0.1 outbound on
// some macOS configs (EADDRNOTAVAIL with Local 0.0.0.0). The native http
// client picks the right local address, so the server tests use it directly.
function request(
  port: number,
  urlPath: string,
  options: http.RequestOptions = {},
  body?: unknown,
): Promise<HttpResult> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port, path: urlPath, method: 'GET', ...options },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf-8'),
          });
        });
      },
    );
    req.on('error', reject);
    req.end(body === undefined ? undefined : JSON.stringify(body));
  });
}

describe('startDashboardServer', () => {
  let projectDir: string;
  let webDir: string;
  let handles: Array<{ close: () => Promise<void> }> = [];

  beforeEach(async () => {
    projectDir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'comet-srv-proj-')));
    webDir = await fs.mkdtemp(path.join(os.tmpdir(), 'comet-srv-web-'));
    vi.spyOn(os, 'homedir').mockReturnValue(path.join(webDir, 'home'));
    await fs.writeFile(
      path.join(webDir, 'index.html'),
      '<!doctype html><title>Dashboard</title><p>hi</p>',
    );
    await fs.writeFile(path.join(webDir, 'app.js'), 'console.log(1);');
  });

  afterEach(async () => {
    await Promise.all(handles.map((h) => h.close().catch(() => undefined)));
    handles = [];
    vi.restoreAllMocks();
    await fs.rm(projectDir, { recursive: true, force: true });
    await fs.rm(webDir, { recursive: true, force: true });
  });

  it('previews only current Git changes and recent commit files without changing the index', async () => {
    const git = (...args: string[]) =>
      execFileSync(
        'git',
        [
          '-c',
          'user.name=Fixture',
          '-c',
          'user.email=fixture@example.test',
          '-c',
          'commit.gpgsign=false',
          ...args,
        ],
        { cwd: projectDir, encoding: 'utf8', stdio: 'pipe' },
      ).trim();
    git('init', '-b', 'main');
    const write = (name: string, data: string | Buffer) =>
      fs.writeFile(path.join(projectDir, name), data);
    await write('示例.ts', 'original');
    await write('stable', 'not part of this change');
    await write('old.ts', 'renamed');
    await write('removed.ts', 'gone');
    git('add', '.');
    git('commit', '-m', 'first');
    await write('示例.ts', 'committed');
    git('commit', '-am', 'second');
    const commit = git('rev-parse', '--short', 'HEAD');
    await write('示例.ts', 'staged');
    git('add', '示例.ts');
    await write('示例.ts', 'working');
    git('mv', 'old.ts', 'new.ts');
    await write('new.ts', 'renamed and modified');
    await fs.unlink(path.join(projectDir, 'removed.ts'));
    await fs.mkdir(path.join(projectDir, 'new'));
    await write('new/file.txt', 'hello');
    await write('image.bin', Buffer.from([0, 1, 2]));
    await write('large', Buffer.alloc(600000, 65));
    const handle = await startDashboardServer({
      projectPath: projectDir,
      webRoot: webDir,
      port: 0,
    });
    handles.push(handle);
    const { currentProjectId } = JSON.parse(
      (await request(handle.port, '/api/dashboard/projects')).body,
    );
    const url = '/api/dashboard/projects/' + currentProjectId + '/git-preview?';
    const read = async (params: Record<string, string>) =>
      request(handle.port, url + new URLSearchParams(params));
    const before = git('status', '--porcelain');
    const file = await read({ path: '示例.ts' });
    expect(file.status).toBe(200);
    expect(JSON.parse(file.body)).toMatchObject({
      before: 'committed',
      index: 'staged',
      after: 'working',
    });
    expect(JSON.parse((await read({ path: 'new/file.txt' })).body)).toMatchObject({
      before: '',
      after: 'hello',
    });
    expect(JSON.parse((await read({ path: 'new.ts' })).body)).toMatchObject({
      before: 'renamed',
      index: 'renamed',
      after: 'renamed and modified',
    });
    expect(JSON.parse((await read({ path: 'removed.ts' })).body)).toMatchObject({
      before: 'gone',
      after: '',
    });
    expect(
      JSON.parse(
        (await read({ commit: git('rev-parse', '--short', 'HEAD~1'), path: 'stable' })).body,
      ),
    ).toMatchObject({ before: '', after: 'not part of this change' });
    expect(JSON.parse((await read({ commit })).body).files).toEqual([
      { path: '示例.ts', status: 'M' },
    ]);
    expect(JSON.parse((await read({ commit, path: '示例.ts' })).body)).toMatchObject({
      before: 'original',
      after: 'committed',
    });
    for (const params of [
      { path: 'stable' },
      { path: '../stable' },
      { path: '.git/config' },
      { path: 'image.bin' },
      { path: 'large' },
      { commit, path: 'stable' },
      { commit: 'HEAD~1', path: '示例.ts' },
    ]) {
      expect((await read(params)).status).toBe(404);
    }
    expect(
      (
        await request(
          handle.port,
          url,
          { method: 'POST', headers: { 'content-type': 'application/json' } },
          {},
        )
      ).status,
    ).toBe(405);
    expect(git('status', '--porcelain')).toBe(before);
    expect(git('show', ':示例.ts')).toBe('staged');
  });

  it('serves combined attention with exact evidence for a persisted Supervisor child Run', async () => {
    const git = (root: string, ...args: string[]) =>
      execFileSync(
        'git',
        ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', ...args],
        { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
      ).trim();
    git(projectDir, 'init', '-b', 'main');
    const config = defaultProjectConfig('docs', 'en');
    await writeProjectConfig(projectDir, {
      ...config,
      native: { ...config.native, max_parallel_children: 1 },
    });
    git(projectDir, 'add', '.comet/config.yaml');
    git(projectDir, 'commit', '-m', 'Fixture project root');
    const name = 'attention-parent';
    async function cli(...args: string[]) {
      const result = await runNativeCli([...args, '--project-root', projectDir, '--json']);
      expect(result.exitCode, result.stdout || result.stderr).toBe(0);
      return JSON.parse(result.stdout).data;
    }
    await cli('new', name);
    const native = await nativeProjectPaths(projectDir, 'docs');
    const changeDir = nativeChangeDir(native, name);
    await fs.mkdir(path.join(changeDir, 'specs', 'feature'), { recursive: true });
    await fs.writeFile(
      path.join(changeDir, 'brief.md'),
      '# Target\nFixture.\n# Acceptance examples\n- The selected child supplies evidence.\n- Dependent evidence can be found.\n',
    );
    await fs.writeFile(
      path.join(changeDir, 'specs/feature/spec.md'),
      '# Feature\nEvidence for linked changes.',
    );
    await fs.writeFile(
      path.join(changeDir, 'children.yaml'),
      [
        'schema: comet.native.children.v2',
        'children:',
        '  - name: proof-child',
        '    depends_on: []',
        '    covers: [A1]',
        '  - name: dependent-child',
        '    depends_on: [proof-child]',
        '    covers: [A2]',
        '  - name: queued-child',
        '    depends_on: []',
        '    covers: [A2]',
        '',
      ].join('\n'),
    );
    const shape = await cli(
      'next',
      name,
      '--summary',
      'Fixture plan',
      '--expected-action',
      'prepare-shape-confirmation',
      '--expected-state-version',
      '1',
    );
    const confirmed = await cli(
      'next',
      name,
      '--summary',
      'SIMULATED user approved fixture',
      '--confirmed',
      '--coordination-mode',
      'multi-session',
      '--expected-action',
      'confirm-shape',
      '--expected-state-version',
      String(shape.stateVersion),
    );
    const builder = confirmed.pendingActions.find(
      ({ stepId }: { stepId: string }) => stepId === 'supervisor.child.builder',
    );
    const claimed = await cli('next', name, '--action', builder.id, '--session', 'fixture-builder');
    const worktree = claimed.task.projectRoot;
    await fs.writeFile(path.join(worktree, 'result.txt'), 'observed child work');
    git(worktree, 'add', 'result.txt');
    git(worktree, 'commit', '-m', 'Child candidate');
    const candidateCommit = git(worktree, 'rev-parse', 'HEAD');
    const resultPath = path.join(webDir, 'builder-result.json');
    await fs.writeFile(
      resultPath,
      JSON.stringify({
        status: 'succeeded',
        output: {
          summary: 'Fixture implementation evidence',
          candidateCommit,
          checks: [
            {
              name: 'Read result',
              result: 'passed',
              acceptanceIds: ['A1'],
              note: 'Observed child work',
            },
          ],
          acceptanceReview: [
            {
              id: 'A1',
              status: 'implemented-with-evidence',
              evidence: ['Child result.txt'],
              note: 'Candidate worktree',
            },
          ],
          requireIndependentReview: true,
        },
      }),
    );
    await cli(
      'next',
      name,
      '--action',
      builder.id,
      '--session',
      'fixture-builder',
      '--result',
      resultPath,
    );

    const classicDir = path.join(projectDir, 'openspec', 'changes', 'classic-review');
    await fs.mkdir(classicDir, { recursive: true });
    await fs.writeFile(
      path.join(classicDir, '.comet.yaml'),
      'phase: verify\nverify_result: fail\n',
    );
    const handle = await startDashboardServer({
      projectPath: projectDir,
      webRoot: webDir,
      port: 0,
    });
    handles.push(handle);
    const { currentProjectId } = JSON.parse(
      (await request(handle.port, '/api/dashboard/projects')).body,
    );
    const prefix = `/api/dashboard/projects/${currentProjectId}`;
    const response = await request(handle.port, `${prefix}/workflow-attention`);
    expect(response.status, response.body).toBe(200);
    const attention = JSON.parse(response.body);
    expect(attention.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          workflow: 'classic',
          name: 'classic-review',
          status: 'verification-blocker',
        }),
        expect.objectContaining({
          workflow: 'native',
          name: 'proof-child',
          runId: name,
          status: 'ready',
          workspace: expect.objectContaining({
            branch: 'comet/supervisor/attention-parent/proof-child',
          }),
        }),
        expect.objectContaining({
          name: 'dependent-child',
          status: 'waiting',
          reason: 'dependency',
          related: ['proof-child'],
        }),
        expect.objectContaining({
          name: 'queued-child',
          status: 'waiting',
          reason: 'dispatch-slot',
        }),
      ]),
    );
    const proof = attention.items.find((item: { name: string }) => item.name === 'proof-child');
    const selected = await request(
      handle.port,
      `${prefix}/native-change?status=active&changeLocator=${encodeURIComponent(proof.locator)}`,
    );
    expect(selected.status, selected.body).toBe(200);
    expect(JSON.parse(selected.body)).toMatchObject({
      name: 'proof-child',
      acceptanceEvidence: {
        runId: name,
        candidateCommit,
        projectRoot: worktree,
        child: 'proof-child',
        items: [
          {
            id: 'A1',
            evidence: ['Child result.txt'],
            checks: [{ name: 'Read result', stage: 'build' }],
          },
        ],
      },
    });
    expect(JSON.stringify(attention)).not.toContain('claimToken');
    expect(
      (
        await request(
          handle.port,
          `${prefix}/workflow-attention`,
          {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
          },
          {},
        )
      ).status,
    ).toBe(405);
  }, 60_000);

  it.skipIf(process.platform !== 'linux')(
    'closes static file descriptors after aborted responses',
    async () => {
      const asset = path.join(webDir, 'large.js');
      await fs.writeFile(asset, Buffer.alloc(4 * 1024 * 1024, 120));
      const handle = await startDashboardServer({
        projectPath: projectDir,
        webRoot: webDir,
        port: 0,
      });
      handles.push(handle);
      const countOpen = async () => {
        const descriptors = await fs.readdir('/proc/self/fd');
        const targets = await Promise.all(
          descriptors.map((fd) => fs.readlink('/proc/self/fd/' + fd).catch(() => '')),
        );
        return targets.filter((target) => target === asset).length;
      };
      expect(await countOpen()).toBe(0);
      for (let index = 0; index < 5; index++) {
        await new Promise<void>((resolve, reject) => {
          const req = http.get(
            { host: '127.0.0.1', port: handle.port, path: '/large.js' },
            (res) => {
              res.once('data', () => res.destroy());
              res.once('close', resolve);
            },
          );
          req.once('error', reject);
        });
        await vi.waitFor(async () => expect(await countOpen()).toBe(0));
      }
      expect((await request(handle.port, '/large.js', { method: 'HEAD' })).status).toBe(200);
      expect((await request(handle.port, '/app.js')).body).toBe('console.log(1);');
    },
  );

  it('removes a missing project only through a trusted JSON POST without deleting files', async () => {
    const missing = path.join(webDir, 'missing-project');
    await upsertProjectInstallation(missing, [], 'init');
    await upsertProjectInstallation(projectDir, [], 'init');
    const handle = await startDashboardServer({
      projectPath: projectDir,
      webRoot: webDir,
      port: 0,
    });
    handles.push(handle);
    const directory = JSON.parse((await request(handle.port, '/api/dashboard/projects')).body);
    const entry = directory.projects.find((project: { path: string }) => project.path === missing);
    const endpoint = `/api/dashboard/projects/${entry.id}/forget`;
    expect((await request(handle.port, endpoint)).status).toBe(405);
    expect(
      (
        await request(handle.port, endpoint, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            origin: 'https://example.com',
          },
        })
      ).status,
    ).toBe(403);
    expect((await request(handle.port, endpoint, { method: 'POST' })).status).toBe(415);
    expect(
      (
        await request(handle.port, `/api/dashboard/projects/${directory.currentProjectId}/forget`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
        })
      ).status,
    ).toBe(409);
    // Recreated projects must be rechecked at mutation time.
    await fs.mkdir(missing);
    await fs.writeFile(path.join(missing, 'keep.txt'), 'keep');
    expect(
      (
        await request(handle.port, endpoint, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
          },
        })
      ).status,
    ).toBe(409);
    expect(await fs.readFile(path.join(missing, 'keep.txt'), 'utf8')).toBe('keep');
    await fs.rm(missing, { recursive: true });
    const removed = await request(handle.port, endpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
      },
    });
    expect(removed.status).toBe(200);
    expect(JSON.parse(removed.body).projects).toHaveLength(1);
    expect(
      (
        await request(handle.port, endpoint, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
          },
        })
      ).status,
    ).toBe(404);
  });

  it('preserves the launch identity after a symlink target is deleted', async () => {
    const alias = path.join(webDir, 'launch-alias');
    await fs.symlink(projectDir, alias, process.platform === 'win32' ? 'junction' : 'dir');
    await upsertProjectInstallation(alias, [], 'init');
    const handle = await startDashboardServer({ projectPath: alias, webRoot: webDir, port: 0 });
    handles.push(handle);
    const before = JSON.parse((await request(handle.port, '/api/dashboard/projects')).body);
    await fs.rm(projectDir, { recursive: true });
    const after = JSON.parse((await request(handle.port, '/api/dashboard/projects')).body);
    expect(after.currentProjectId).toBe(before.currentProjectId);
    expect(after.projects).toHaveLength(1);
    expect(after.projects[0].isCurrent).toBe(true);
    expect(
      (
        await request(handle.port, `/api/dashboard/projects/${before.currentProjectId}/forget`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
        })
      ).status,
    ).toBe(409);
  });

  it.each([false, true])(
    'keeps reads and writes bound to the launch target when an alias is retargeted (registered=%s)',
    async (registered) => {
      const alias = path.join(webDir, 'unregistered-launch-alias');
      const replacement = path.join(webDir, 'replacement-project');
      await fs.mkdir(replacement);
      await writeProjectConfig(projectDir, defaultProjectConfig('docs'));
      await writeProjectConfig(replacement, defaultProjectConfig('docs'));
      const replacementConfigPath = path.join(replacement, '.comet', 'config.yaml');
      const replacementConfig = await fs.readFile(replacementConfigPath, 'utf8');
      await fs.symlink(projectDir, alias, process.platform === 'win32' ? 'junction' : 'dir');
      if (registered) await upsertProjectInstallation(alias, [], 'init');
      const handle = await startDashboardServer({ projectPath: alias, webRoot: webDir, port: 0 });
      handles.push(handle);
      const before = JSON.parse((await request(handle.port, '/api/dashboard/projects')).body);
      const endpoint = `/api/dashboard/projects/${before.currentProjectId}/config`;
      const loadedResponse = await request(handle.port, endpoint);
      expect(loadedResponse.status).toBe(200);
      const loaded = JSON.parse(loadedResponse.body);
      await fs.unlink(alias);
      await fs.symlink(replacement, alias, process.platform === 'win32' ? 'junction' : 'dir');
      const overview = JSON.parse(
        (await request(handle.port, `/api/dashboard/projects/${before.currentProjectId}/overview`))
          .body,
      );
      expect(overview.project.path).toBe(projectDir);
      const updated = await request(
        handle.port,
        endpoint,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
        },
        {
          expectedRevision: loaded.revision,
          config: {
            defaultWorkflow: loaded.defaultWorkflow,
            workflows: loaded.workflows,
            ambientResume: false,
            hookAllowPaths: loaded.hookAllowPaths,
            native: loaded.native,
            classic: loaded.classic,
          },
        },
      );
      expect(updated.status).toBe(200);
      expect(JSON.parse(updated.body).ambientResume).toBe(false);
      expect(await fs.readFile(replacementConfigPath, 'utf8')).toBe(replacementConfig);
    },
  );

  it('routes same-remote worktrees to their own overview and current change details', async () => {
    const linked = path.join(webDir, 'linked');
    const git = (...args: string[]) =>
      execFileSync('git', ['-C', projectDir, ...args], { stdio: 'pipe' });
    git('init', '-b', 'main');
    git(
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.com',
      'commit',
      '--allow-empty',
      '-m',
      'fixture',
    );
    git('remote', 'add', 'origin', 'https://example.com/team/shared.git');
    git('worktree', 'add', '-b', 'linked', linked);
    await upsertProjectInstallation(linked, [], 'init', { homeDir: os.homedir() });
    for (const [root, branch] of [
      [projectDir, 'main'],
      [linked, 'linked'],
    ]) {
      const changeDir = path.join(root, 'openspec', 'changes', 'same-name');
      await fs.mkdir(changeDir, { recursive: true });
      await fs.writeFile(
        path.join(changeDir, '.comet.yaml'),
        `phase: build\nbound_branch: ${branch}\n`,
      );
      await fs.writeFile(path.join(changeDir, 'proposal.md'), `# ${branch} proposal\n`);
      await fs.writeFile(path.join(changeDir, 'tasks.md'), `- [ ] ${branch} task\n`);
    }
    const handle = await startDashboardServer({
      projectPath: projectDir,
      webRoot: webDir,
      port: 0,
    });
    handles.push(handle);
    const directory = JSON.parse((await request(handle.port, '/api/dashboard/projects')).body) as {
      projects: Array<{ id: string; path: string }>;
    };
    expect(new Set(directory.projects.map(({ id }) => id)).size).toBe(2);
    for (const entry of directory.projects) {
      const branch = entry.path === projectDir ? 'main' : 'linked';
      const base = `/api/dashboard/projects/${entry.id}`;
      const overview = await request(handle.port, `${base}/overview`);
      expect(overview.status).toBe(200);
      expect(JSON.parse(overview.body)).toMatchObject({
        project: { path: entry.path },
        git: { branch },
      });
      const page = await request(handle.port, `${base}/changes?status=active`);
      expect(page.status).toBe(200);
      const current = JSON.parse(page.body).items.find(
        (item: { workspace: { current: boolean } }) => item.workspace.current,
      );
      expect(current).toBeDefined();
      const detail = await request(
        handle.port,
        `${base}/change?changeLocator=${encodeURIComponent(current.locator)}`,
      );
      expect(detail.status).toBe(200);
      expect(JSON.parse(detail.body)).toMatchObject({
        path: path.join(entry.path, 'openspec', 'changes', 'same-name'),
        artifactPreviews: expect.arrayContaining([
          expect.objectContaining({ key: 'proposal', content: `# ${branch} proposal\n` }),
        ]),
      });
    }
  });

  it('serves /api/dashboard with a valid snapshot payload', async () => {
    const handle = await startDashboardServer({
      projectPath: projectDir,
      port: 0,
      webRoot: webDir,
    });
    handles.push(handle);

    const res = await request(handle.port, '/api/dashboard');
    expect(res.status).toBe(200);
    const snap = JSON.parse(res.body) as Record<string, unknown>;

    expect(snap).toMatchObject({
      project: expect.objectContaining({ path: projectDir }),
      summary: expect.objectContaining({
        activeChanges: 0,
        archivedChanges: 0,
      }),
      changes: { active: [], archived: [] },
    });
  });

  it('lists the current project and only resolves snapshot requests by registered project id', async () => {
    const handle = await startDashboardServer({
      projectPath: projectDir,
      port: 0,
      webRoot: webDir,
    });
    handles.push(handle);

    const directoryResponse = await request(handle.port, '/api/dashboard/projects');
    expect(directoryResponse.status).toBe(200);
    const directory = JSON.parse(directoryResponse.body) as {
      currentProjectId: string;
      projects: Array<{ id: string; path: string }>;
    };
    expect(directory.projects).toEqual(
      expect.arrayContaining([expect.objectContaining({ path: projectDir })]),
    );

    const snapshotResponse = await request(
      handle.port,
      `/api/dashboard/projects/${directory.currentProjectId}`,
    );
    expect(snapshotResponse.status).toBe(200);
    expect(JSON.parse(snapshotResponse.body)).toMatchObject({
      project: expect.objectContaining({ path: projectDir }),
    });

    const unknownResponse = await request(handle.port, '/api/dashboard/projects/not-a-project-id');
    expect(unknownResponse.status).toBe(404);
    expect(JSON.parse(unknownResponse.body)).toEqual({ error: 'Unknown dashboard project id' });
  });

  it('serves paginated change rows and loads a selected change detail on demand', async () => {
    const changesRoot = path.join(projectDir, 'openspec', 'changes');
    await fs.mkdir(changesRoot, { recursive: true });
    for (let index = 0; index < 6; index += 1) {
      const changeDir = path.join(changesRoot, `server-${index}`);
      await fs.mkdir(changeDir, { recursive: true });
      await fs.writeFile(path.join(changeDir, '.comet.yaml'), 'phase: build\n');
      await fs.writeFile(path.join(changeDir, 'tasks.md'), '- [ ] pending\n');
      await fs.writeFile(path.join(changeDir, 'proposal.md'), '# Proposal\n');
    }

    const handle = await startDashboardServer({
      projectPath: projectDir,
      port: 0,
      webRoot: webDir,
    });
    handles.push(handle);

    const directoryResponse = await request(handle.port, '/api/dashboard/projects');
    const directory = JSON.parse(directoryResponse.body) as { currentProjectId: string };
    const base = `/api/dashboard/projects/${directory.currentProjectId}`;

    const overviewResponse = await request(handle.port, `${base}/overview`);
    expect(overviewResponse.status).toBe(200);
    expect(JSON.parse(overviewResponse.body)).toMatchObject({
      summary: { activeChanges: 6 },
    });
    expect(JSON.parse(overviewResponse.body)).not.toHaveProperty('changes');

    const summaryResponse = await request(handle.port, `${base}/change-summary`);
    expect(summaryResponse.status).toBe(200);
    expect(JSON.parse(summaryResponse.body)).toMatchObject({ total: 6, nextCursor: null });
    expect(JSON.parse(summaryResponse.body).items).toHaveLength(6);
    const pageResponse = await request(handle.port, `${base}/changes?status=active&limit=5`);
    expect(pageResponse.status).toBe(200);
    const page = JSON.parse(pageResponse.body) as {
      items: Array<{ id: string; locator: string; status: string }>;
      total: number;
      nextCursor: string | null;
    };
    expect(page.total).toBe(6);
    expect(page.items).toHaveLength(5);
    expect(page.nextCursor).toEqual(expect.any(String));

    const detailResponse = await request(
      handle.port,
      `${base}/change?changeLocator=${encodeURIComponent(page.items[0].locator)}`,
    );
    expect(detailResponse.status).toBe(200);
    expect(JSON.parse(detailResponse.body)).toMatchObject({
      id: page.items[0].id,
      locator: page.items[0].locator,
      artifacts: expect.any(Object),
      artifactPreviews: expect.any(Array),
    });
  });

  it('opens the Native overview without scanning Classic changes', async () => {
    await writeProjectConfig(projectDir, defaultProjectConfig('docs'));
    const native = await nativeProjectPaths(projectDir, 'docs');
    await storedNativeChangeFixture({ paths: native, name: 'native-first', language: 'en' });
    const changes = path.join(await fs.realpath(projectDir), 'openspec', 'changes');
    const archive = path.join(changes, 'archive');
    await fs.mkdir(path.join(archive, '2026-08-12-classic-history'), {
      recursive: true,
    });
    const readdir = vi.spyOn(fs, 'readdir');

    const handle = await startDashboardServer({
      projectPath: projectDir,
      port: 0,
      webRoot: webDir,
    });
    handles.push(handle);
    const directory = JSON.parse((await request(handle.port, '/api/dashboard/projects')).body);
    const base = '/api/dashboard/projects/' + directory.currentProjectId;
    const overview = await request(handle.port, base + '/overview?workflow=native');
    expect(overview.status).toBe(200);
    expect(JSON.parse(overview.body).native).toMatchObject({ activeChangeCount: 1 });
    const enumerated = readdir.mock.calls.map(([target]) => target);
    expect(enumerated).not.toContain(changes);
    expect(enumerated).not.toContain(archive);
    expect((await request(handle.port, base + '/overview?workflow=any')).status).toBe(400);
  });

  it('loads Classic active summaries before visiting archive or Native directories', async () => {
    await writeProjectConfig(projectDir, defaultProjectConfig('docs'));
    const native = await nativeProjectPaths(projectDir, 'docs');
    await storedNativeChangeFixture({ paths: native, name: 'other-workflow', language: 'en' });
    const classic = path.join(projectDir, 'openspec', 'changes');
    const archive = path.join(classic, 'archive');
    for (const dir of [
      path.join(classic, 'active-first'),
      path.join(archive, '2026-08-12-history-one'),
      path.join(archive, '2026-08-13-history-two'),
    ]) {
      await fs.mkdir(dir, { recursive: true });
      await fs.writeFile(path.join(dir, 'tasks.md'), '- [ ] Pending\n');
    }
    const readdir = vi.spyOn(fs, 'readdir');
    const handle = await startDashboardServer({
      projectPath: projectDir,
      port: 0,
      webRoot: webDir,
    });
    handles.push(handle);
    const directory = JSON.parse((await request(handle.port, '/api/dashboard/projects')).body);
    const base = '/api/dashboard/projects/' + directory.currentProjectId;
    const overview = await request(handle.port, base + '/overview?workflow=classic');
    expect(overview.status).toBe(200);
    expect(JSON.parse(overview.body)).toMatchObject({
      summary: { activeChanges: 1, archivedChanges: null, tasksIncomplete: 1 },
      initialChanges: { total: 1, items: [{ name: 'active-first' }] },
    });
    for (const endpoint of ['/changes', '/change-summary']) {
      const page = await request(handle.port, base + endpoint + '?status=active');
      expect(page.status).toBe(200);
      expect(JSON.parse(page.body)).toMatchObject({ total: 1, items: [{ name: 'active-first' }] });
    }
    expect(readdir.mock.calls.map(([target]) => target)).not.toContain(archive);
    expect(readdir.mock.calls.map(([target]) => target)).not.toContain(native.changesDir);

    const history = await request(handle.port, base + '/changes?status=archived&limit=1');
    expect(JSON.parse(history.body)).toMatchObject({
      total: 2,
      items: [{ name: '2026-08-13-history-two' }],
      nextCursor: expect.any(String),
    });
    const all = await request(handle.port, base + '/changes?status=all&limit=3');
    expect(JSON.parse(all.body)).toMatchObject({ total: 3, nextCursor: null });
    const full = await request(handle.port, base + '/overview');
    expect(JSON.parse(full.body)).toMatchObject({
      summary: { activeChanges: 1, archivedChanges: 2 },
      native: { activeChangeCount: 1 },
    });
  });

  it('serves Native changes from a paginated endpoint instead of embedding them in overview', async () => {
    execFileSync('git', ['init', '-q', projectDir]);
    await writeProjectConfig(projectDir, defaultProjectConfig('docs'));
    const paths = await nativeProjectPaths(projectDir, 'docs');
    for (let index = 0; index < 6; index += 1) {
      const state = await storedNativeChangeFixture({
        paths,
        name: `native-server-${index}`,
        language: 'en',
      });
      await fs.writeFile(path.join(nativeChangeDir(paths, state.name), 'brief.md'), '# Outcome\n');
    }

    const handle = await startDashboardServer({
      projectPath: projectDir,
      port: 0,
      webRoot: webDir,
    });
    handles.push(handle);

    const directoryResponse = await request(handle.port, '/api/dashboard/projects');
    const directory = JSON.parse(directoryResponse.body) as { currentProjectId: string };
    const base = `/api/dashboard/projects/${directory.currentProjectId}`;

    const overviewResponse = await request(handle.port, `${base}/overview`);
    expect(overviewResponse.status).toBe(200);
    expect(JSON.parse(overviewResponse.body)).toMatchObject({
      native: {
        totalChangeCount: 6,
        activeChangeCount: 6,
        changes: [],
      },
    });

    const firstResponse = await request(
      handle.port,
      `${base}/native-changes?status=active&limit=5`,
    );
    expect(firstResponse.status).toBe(200);
    const first = JSON.parse(firstResponse.body) as {
      items: Array<{ name: string; status: string; locator: string }>;
      total: number;
      nextCursor: string | null;
    };
    expect(first.total).toBe(6);
    expect(first.items).toHaveLength(5);
    expect(first.items.every((item) => item.status === 'active')).toBe(true);
    expect(first.items[0]).not.toHaveProperty('artifacts');
    expect(first.items[0]).not.toHaveProperty('repositoryPlan');
    expect(first.nextCursor).toEqual(expect.any(String));

    const planDir = path.join(projectDir, '.comet', 'repository-plans', 'native');
    await fs.mkdir(planDir, { recursive: true });
    const planPath = path.join(planDir, first.items[0].name + '.yaml');
    await fs.writeFile(
      planPath,
      JSON.stringify({
        schema: 'comet.repository-plan.v1',
        workflow: 'native',
        change: first.items[0].name,
        repositories: [
          { path: '.', role: 'implementation', purpose: 'CLI', paths: ['feature.txt'] },
          { path: '../sibling', role: 'reference', purpose: 'Interface' },
        ],
      }),
    );
    await fs.writeFile(path.join(projectDir, 'feature.txt'), 'uncommitted');
    const detailPath = `${base}/native-change?status=active&changeLocator=${encodeURIComponent(first.items[0].locator)}`;
    const detailResponse = await request(handle.port, detailPath);
    expect(detailResponse.status).toBe(200);
    const plan = JSON.parse(detailResponse.body).repositoryPlan;
    expect(plan?.repositories[0]).toMatchObject({ role: 'implementation', paths: ['feature.txt'] });
    expect(plan.repositories[0]).not.toHaveProperty('observed');
    const inspected = await request(handle.port, detailPath + '&delivery=1');
    expect(JSON.parse(inspected.body).repositoryPlan).toMatchObject({
      readOnly: true,
      repositories: [
        {
          observed: { plannedChanges: ['feature.txt'] },
          remaining: expect.arrayContaining(['check-evidence']),
        },
        { observed: null, remaining: ['explicit-checkout-required'] },
      ],
    });
    await fs.writeFile(planPath, 'invalid');
    expect(JSON.parse((await request(handle.port, detailPath)).body)).toMatchObject({
      name: first.items[0].name,
      repositoryPlan: { unavailable: true },
    });
    expect(JSON.parse(detailResponse.body)).toMatchObject({
      name: first.items[0].name,
      locator: first.items[0].locator,
      artifacts: expect.arrayContaining([
        expect.objectContaining({ key: 'comet-state.yaml' }),
        expect.objectContaining({ key: 'brief' }),
      ]),
    });

    const secondResponse = await request(
      handle.port,
      `${base}/native-changes?status=active&limit=5&cursor=${encodeURIComponent(first.nextCursor!)}`,
    );
    expect(secondResponse.status).toBe(200);
    expect(JSON.parse(secondResponse.body)).toMatchObject({
      total: 6,
      items: expect.arrayContaining([expect.objectContaining({ name: 'native-server-5' })]),
      nextCursor: null,
    });
  });

  it('rejects a Native page limit above the Classic Dashboard maximum', async () => {
    await writeProjectConfig(projectDir, defaultProjectConfig('docs'));

    const handle = await startDashboardServer({
      projectPath: projectDir,
      port: 0,
      webRoot: webDir,
    });
    handles.push(handle);

    const directoryResponse = await request(handle.port, '/api/dashboard/projects');
    const directory = JSON.parse(directoryResponse.body) as { currentProjectId: string };
    const response = await request(
      handle.port,
      `/api/dashboard/projects/${directory.currentProjectId}/native-changes?status=active&limit=51`,
    );

    expect(response.status).toBe(400);
    expect(JSON.parse(response.body).error).toContain('between 1 and 50');
  });

  it('serves the static index for the root path', async () => {
    const handle = await startDashboardServer({
      projectPath: projectDir,
      port: 0,
      webRoot: webDir,
    });
    handles.push(handle);

    const res = await request(handle.port, '/');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/html');
    expect(res.body).toContain('Dashboard');
  });

  it('serves static assets next to index.html', async () => {
    const handle = await startDashboardServer({
      projectPath: projectDir,
      port: 0,
      webRoot: webDir,
    });
    handles.push(handle);

    const res = await request(handle.port, '/app.js');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('application/javascript');
    expect(res.body).toContain('console.log');

    await fs.writeFile(path.join(webDir, 'ui.woff2'), 'wOF2');
    const font = await request(handle.port, '/ui.woff2');
    expect(font.status).toBe(200);
    expect(font.headers['content-type']).toBe('font/woff2');
  });

  it('rejects static paths that escape its web root', () => {
    expect(resolveDashboardStaticPath(webDir, '/../etc/passwd')).toBeNull();
  });

  it('rejects encoded path traversal attempts', async () => {
    const handle = await startDashboardServer({
      projectPath: projectDir,
      port: 0,
      webRoot: webDir,
    });
    handles.push(handle);

    const response = await request(handle.port, '/%2e%2e/etc/passwd');
    expect(response.status).toBe(404);
    expect(JSON.parse(response.body)).toEqual({ error: 'Not found' });
  });

  it('falls back to the next available port when the requested one is taken', async () => {
    const blocker = await new Promise<net.Server>((resolve) => {
      const server = net.createServer();
      server.listen(0, '127.0.0.1', () => resolve(server));
    });
    const blockedPort = (blocker.address() as net.AddressInfo).port;

    try {
      const handle = await startDashboardServer({
        projectPath: projectDir,
        port: blockedPort,
        webRoot: webDir,
      });
      handles.push(handle);
      expect(handle.port).toBeGreaterThan(blockedPort);
    } finally {
      await new Promise<void>((resolve) => blocker.close(() => resolve()));
    }
  });
});

it('serves one actual current Native Shape through Dashboard pagination without rewriting its state', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dashboard-current-native-')),
    web = await fs.mkdtemp(path.join(os.tmpdir(), 'dashboard-current-web-'));
  let handle: Awaited<ReturnType<typeof startDashboardServer>> | undefined;
  try {
    await fs.writeFile(path.join(web, 'index.html'), '<title>SIMULATED Dashboard fixture</title>');
    await writeProjectConfig(root, defaultProjectConfig('docs'));
    const paths = await nativeProjectPaths(root, 'docs');
    await createNativePortableChange({ paths, name: 'current-shape', language: 'en' });
    const stateFile = path.join(nativeChangeDir(paths, 'current-shape'), 'comet-state.yaml'),
      stateBytes = await fs.readFile(stateFile);
    handle = await startDashboardServer({ projectPath: root, webRoot: web, port: 0 });
    const directory = JSON.parse((await request(handle.port, '/api/dashboard/projects')).body);
    const base = '/api/dashboard/projects/' + directory.currentProjectId;
    const response = await request(handle.port, base + '/native-changes?status=active&limit=5');
    expect(response.status).toBe(200);
    const page = JSON.parse(response.body);
    expect(page).toMatchObject({
      total: 1,
      items: [{ name: 'current-shape', status: 'active' }],
      nextCursor: null,
    });
    expect(page.items[0]).not.toHaveProperty('artifacts');
    const detail = await request(
      handle.port,
      base +
        '/native-change?status=active&changeLocator=' +
        encodeURIComponent(page.items[0].locator),
    );
    expect(detail.status).toBe(200);
    expect(JSON.parse(detail.body)).toMatchObject({
      name: 'current-shape',
      artifacts: expect.arrayContaining([expect.objectContaining({ key: 'comet-state.yaml' })]),
    });
    expect(await fs.readFile(stateFile)).toEqual(stateBytes);
  } finally {
    await handle?.close();
    await fs.rm(root, { recursive: true, force: true });
    await fs.rm(web, { recursive: true, force: true });
  }
});
