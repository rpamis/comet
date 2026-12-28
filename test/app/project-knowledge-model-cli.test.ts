import { execFile } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeAll, beforeEach, expect, test } from 'vitest';
import { ensureCliBuilt } from '../helpers/ensure-cli-built.js';

const execute = promisify(execFile);
const cli = path.resolve('bin/comet.js');
let directory: string;
let root: string;

beforeAll(() => ensureCliBuilt(path.resolve('.')));
beforeEach(async () => {
  directory = await fs.mkdtemp(path.join(os.tmpdir(), 'comet-model-cli-'));
  root = path.join(directory, 'project');
  await fs.mkdir(path.join(root, '.comet'), { recursive: true });
  await fs.writeFile(
    path.join(root, '.comet/config.yaml'),
    'schema: comet.project.v1\ndefault_workflow: native\nnative:\n  artifact_root: docs\n',
  );
  await fs.writeFile(path.join(root, 'package.json'), '{"scripts":{"test":"node --test"}}');
});
afterEach(async () => {
  await fs.rm(directory, { recursive: true, force: true });
});

async function knowledge(action: string, ...args: string[]) {
  const home = path.join(directory, 'home');
  const { stdout } = await execute(
    process.execPath,
    [cli, 'knowledge', action, '.', '--json', ...args],
    {
      cwd: root,
      env: {
        ...process.env,
        HOME: home,
        USERPROFILE: home,
        LOCALAPPDATA: home,
        XDG_CACHE_HOME: home,
        COMET_DATA_DIR: home,
      },
    },
  );
  return JSON.parse(stdout);
}

test('finds a matching module beyond the first 500 stored records', async () => {
  for (let i = 0; i < 500; i++) {
    const dir = path.join(root, 'src', 'mod-' + i);
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, 'main.py'), 'pass');
  }
  await fs.mkdir(path.join(root, 'src/z-last'));
  await fs.writeFile(path.join(root, 'src/z-last/main.py'), 'pass');
  const id = 'generated-module-src-z-last';
  const listed = await knowledge('list');
  expect(listed.result.records).toHaveLength(500);
  expect(listed.result.records).not.toContainEqual(expect.objectContaining({ id }));
  expect((await knowledge('get', '--id', id)).result.record.id).toBe(id);
  const query = await knowledge('query', '--task', 'z-last', '--path', 'src/z-last/main.py');
  expect(query.result.records).toContainEqual(expect.objectContaining({ id }));
  expect(listed.result.truncated).toBe(true);
});

test('rebuilds beyond 512 source files and keeps the late module queryable', async () => {
  const heavy = path.join(root, 'domains/a-heavy');
  const target = path.join(root, 'domains/z-target');
  await fs.mkdir(heavy, { recursive: true });
  await fs.mkdir(target, { recursive: true });
  await Promise.all(
    Array.from({ length: 512 }, (_, i) =>
      fs.writeFile(path.join(heavy, 'file-' + i + '.ts'), 'export const value = true;'),
    ),
  );
  await fs.writeFile(path.join(target, 'main.ts'), 'export const target = true;');
  const id = 'generated-module-domains-z-target';
  const rebuilt = await knowledge('rebuild');
  expect(rebuilt.result.records).toContainEqual(expect.objectContaining({ id }));
  expect(rebuilt.diagnostics).toEqual([]);
  expect((await knowledge('get', '--id', id)).result.record).toMatchObject({
    id,
    conclusions: [{ sources: [{ source: 'domains/z-target/main.ts' }] }],
  });
  const query = await knowledge(
    'query',
    '--task',
    'z-target',
    '--path',
    'domains/z-target/main.ts',
  );
  expect(query.result.records).toContainEqual(expect.objectContaining({ id }));
  expect(query.diagnostics).toEqual([]);
});

test('prepares modules beyond the old directory and record limits on first lookup', async () => {
  const modules = Array.from({ length: 65 }, (_, i) => 'm' + String(i).padStart(2, '0'));
  await Promise.all(
    modules.map(async (name) => {
      const dir = path.join(root, 'domains', name);
      await fs.mkdir(dir, { recursive: true });
      await fs.writeFile(path.join(dir, 'main.ts'), 'export const main = true;');
    }),
  );
  for (let i = 0; i < 30; i++) await fs.mkdir(path.join(root, 'extra-' + i));
  await fs.mkdir(path.join(root, 'z-last'));
  await fs.writeFile(path.join(root, 'z-last/index.ts'), 'export const last = true;');
  const listed = await knowledge('list');
  const expected = [
    'generated-project-map',
    'generated-build-test',
    ...modules.map((name) => 'generated-module-domains-' + name),
    'generated-module-z-last',
  ];
  expect(listed.result.records.map((record: { id: string }) => record.id).sort()).toEqual(
    expected.sort(),
  );
  expect(listed.diagnostics).toEqual([]);
});
