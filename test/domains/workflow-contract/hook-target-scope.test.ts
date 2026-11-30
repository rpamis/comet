import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { promises as fs } from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'node:child_process';

import {
  resolveProjectHookDestinations,
  scopeCometHookTargets,
} from '../../../domains/workflow-contract/hook-target-scope.js';

describe('scopeCometHookTargets', () => {
  let root: string;
  let externalRoot: string;

  beforeEach(async () => {
    root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'comet-hook-scope-project-')));
    externalRoot = await fs.realpath(
      await fs.mkdtemp(path.join(os.tmpdir(), 'comet-hook-scope-external-')),
    );
  });

  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true });
    await fs.rm(externalRoot, { recursive: true, force: true });
  });

  it('keeps missing project files in scope and relative escapes out of scope', async () => {
    await expect(
      scopeCometHookTargets(root, [
        'src/new-file.ts',
        '..secret.ts',
        path.join('...cache', 'note.md'),
        path.join('..', 'memory.md'),
      ]),
    ).resolves.toEqual({
      projectTargets: ['src/new-file.ts', '..secret.ts', path.join('...cache', 'note.md')],
      externalTargets: [path.join('..', 'memory.md')],
    });
  });

  it('does not attribute non-file resource addresses to a project', async () => {
    await expect(
      scopeCometHookTargets(root, [
        'agent:/Main',
        'proc:/worker/kill',
        'xd:/report_issue',
        'src/new-file.ts',
      ]),
    ).resolves.toEqual({ projectTargets: ['src/new-file.ts'], externalTargets: [] });
  });

  it('keeps canonical and Windows short-name project targets in scope', async () => {
    const shortRoot =
      process.platform === 'win32'
        ? execFileSync('cmd.exe', ['/d', '/c', 'for %I in (.) do @echo %~sI'], {
            cwd: root,
            encoding: 'utf8',
            windowsVerbatimArguments: true,
          }).trim()
        : root;
    const target = path.join(shortRoot, 'src', 'new-file.ts');
    await expect(scopeCometHookTargets(await fs.realpath(root), [target])).resolves.toEqual({
      projectTargets: [target],
      externalTargets: [],
    });
  });

  it('resolves distinct existing and missing runtime files through an internal directory link', async () => {
    const runtime = path.join(root, 'runtime');
    const scripts = path.join(root, 'scripts');
    await fs.mkdir(runtime);
    await fs.writeFile(path.join(runtime, 'router.mjs'), 'ordinary test file');
    await fs.symlink(runtime, scripts, process.platform === 'win32' ? 'junction' : 'dir');

    await expect(
      resolveProjectHookDestinations(root, [
        path.join(scripts, 'router.mjs'),
        path.join(scripts, 'guard.mjs'),
      ]),
    ).resolves.toEqual([path.join(runtime, 'router.mjs'), path.join(runtime, 'guard.mjs')]);
    await expect(fs.readdir(runtime)).resolves.toEqual(['router.mjs']);
    expect((await fs.lstat(scripts)).isSymbolicLink()).toBe(true);
  });

  it('refuses two runtime destinations that resolve to the same missing path', async () => {
    const runtime = path.join(root, 'runtime');
    const scripts = path.join(root, 'scripts');
    await fs.mkdir(runtime);
    await fs.symlink(runtime, scripts, process.platform === 'win32' ? 'junction' : 'dir');

    await expect(
      resolveProjectHookDestinations(root, [
        path.join(scripts, 'router.mjs'),
        path.join(runtime, 'router.mjs'),
      ]),
    ).rejects.toThrow('Hook runtime destinations resolve to the same file');
    await expect(fs.readdir(runtime)).resolves.toEqual([]);
  });

  it('refuses different runtime path names for one existing file object', async () => {
    const router = path.join(root, 'router.mjs');
    const guard = path.join(root, 'guard.mjs');
    await fs.writeFile(router, 'ordinary test file');
    await fs.link(router, guard);

    await expect(resolveProjectHookDestinations(root, [router, guard])).rejects.toThrow(
      'Hook runtime destinations resolve to the same file',
    );
    await expect(fs.readFile(router, 'utf8')).resolves.toBe('ordinary test file');
  });

  it('refuses an existing directory as a runtime file destination', async () => {
    const guard = path.join(root, 'guard.mjs');
    await fs.mkdir(guard);

    await expect(
      resolveProjectHookDestinations(root, [path.join(root, 'router.mjs'), guard]),
    ).rejects.toThrow(`Hook runtime destination must be a regular file: ${guard}`);
    await expect(fs.readdir(root)).resolves.toEqual(['guard.mjs']);
  });

  it('treats a project path redirected through a symlink or junction as external', async () => {
    const linkedDir = path.join(root, 'linked-memory');
    await fs.symlink(externalRoot, linkedDir, process.platform === 'win32' ? 'junction' : 'dir');

    await expect(
      scopeCometHookTargets(root, [path.join('linked-memory', 'note.md')]),
    ).resolves.toEqual({
      projectTargets: [],
      externalTargets: [path.join('linked-memory', 'note.md')],
    });
  });
});
