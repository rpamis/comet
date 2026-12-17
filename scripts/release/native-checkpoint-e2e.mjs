// Runs inside the isolated consumer created by package-e2e.mjs. Use the installed
// store for fault injection and inspection, and the installed CLI for recovery.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtemp, readdir, readFile, rename, stat } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parse } from 'yaml';

const packageRoot = process.argv[2];
const cli = path.join(packageRoot, 'bin/comet.js');
const installed = (file) =>
  import(pathToFileURL(path.join(packageRoot, 'dist/domains', file)).href);
const { createFileRuntimeStore, readPortableRunCheckpoint } = await installed('engine/runtime.js');
const { createNativeSdkStateStore } = await installed('comet-native/native-sdk-state-store.js');
const { resolveWorkspaceRuntimeRootSync } = await installed(
  'workflow-contract/workspace-runtime.js',
);

async function records(directory) {
  const snapshot = new Map();
  const files = await readdir(directory, { recursive: true, withFileTypes: true });
  for (const file of files) {
    if (!file.isFile() || file.name.startsWith('.write.lock.')) continue;
    const full = path.join(file.parentPath, file.name);
    snapshot.set(path.relative(directory, full), await readFile(full));
  }
  assert.ok(snapshot.size);
  return snapshot;
}

const name = 'checkpoint';
const session = 'SIMULATED-package-shape-agent';
for (const scenario of ['missing', 'partial', 'drift']) {
  const cwd = await mkdtemp(path.resolve('native-' + scenario + '-'));
  const init = () => execFileSync('git', ['init', '-b', 'main'], { cwd, stdio: 'pipe' });
  const native = (command, code, ...args) => {
    const result = spawnSync(process.execPath, [cli, 'native', command, name, ...args, '--json'], {
      cwd,
      encoding: 'utf8',
    });
    assert.equal(result.status, code, `${scenario} ${command}: ${result.stderr} ${result.stdout}`);
    return JSON.parse(result.stdout);
  };
  const runDirectory = () => path.join(resolveWorkspaceRuntimeRootSync(cwd), 'sdk-runs/native');
  const rawStore = () => createFileRuntimeStore({ rootDir: runDirectory() });
  init();
  native('new', 0);
  native('next', 0, '--session', session);
  const originalStore = rawStore();
  const original = await originalStore.read(name);
  const previousDirectory = runDirectory();
  const previousRecords = await records(previousDirectory);
  const action = original.actions.find((item) => item.stepId === 'shape.prepare');
  assert.equal(action.status, 'running');
  assert.equal(action.claim.sessionId, session);
  assert.equal(action.claim.executorId, 'native-host');
  const file = path.join(cwd, 'docs/comet/changes', name, 'comet-state.yaml');
  const bytes = await readFile(file);
  const saved = readPortableRunCheckpoint(parse(bytes.toString()).run_checkpoint, name, {
    preserveSourceRevision: true,
  });
  assert.ok(saved.revision > 1);
  assert.equal(saved.revision, original.revision);
  const portable = saved.actions.find((item) => item.id === action.id);
  assert.equal(portable.inputHash, action.inputHash);
  assert.equal(portable.status, 'unknown');
  assert.equal(portable.claim.sessionId, session);
  assert.equal(portable.claim.executorId, action.claim.executorId);
  assert.match(portable.claim.token, /^portable-/);

  // Retain a store across Git replacement, and another across first initialization.
  const beforeReplacement = createNativeSdkStateStore(cwd);
  await rename(path.join(cwd, '.git'), path.join(cwd, '.git-original'));
  const beforeInit = createNativeSdkStateStore(cwd);
  init();
  assert.deepEqual(await beforeReplacement.read(name), original);
  await assert.rejects(beforeInit.read(name), /workspace identity changed/);
  for (const store of [beforeReplacement, beforeInit]) {
    await assert.rejects(
      store.compareAndSwap(name, original.revision, {
        ...original,
        revision: original.revision + 1,
      }),
      /workspace identity changed/,
    );
  }
  await assert.rejects(stat(resolveWorkspaceRuntimeRootSync(cwd)), { code: 'ENOENT' });
  assert.deepEqual(await records(previousDirectory), previousRecords);
  assert.deepEqual(await readFile(file), bytes);
  const current = rawStore();
  const partial = { ...saved, revision: 1 };
  if (scenario === 'drift') {
    partial.state = { ...saved.state, language: saved.state.language === 'en' ? 'zh-CN' : 'en' };
  }
  if (scenario !== 'missing') assert.equal(await current.compareAndSwap(name, null, partial), true);
  const initial = await current.read(name);
  const initialRecords = initial && (await records(runDirectory()));
  const drift = scenario === 'drift';
  assert.match(
    native('status', drift ? 65 : 73).summary,
    drift ? /interrupted checkpoint import/ : /checkpoint recovery/,
  );
  assert.deepEqual(await current.read(name), initial);
  if (initial) assert.deepEqual(await records(runDirectory()), initialRecords);
  assert.deepEqual(await readFile(file), bytes);
  for (let attempt = 0; attempt < 2; attempt++) {
    const result = native('next', drift ? 65 : 0);
    if (drift) assert.match(result.summary, /interrupted checkpoint import/);
    assert.deepEqual(await current.read(name), drift ? partial : saved);
    if (drift) assert.deepEqual(await records(runDirectory()), initialRecords);
    assert.deepEqual(await originalStore.read(name), original);
    assert.deepEqual(await readFile(file), bytes);
  }
}
