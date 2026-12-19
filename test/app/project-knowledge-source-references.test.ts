import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { projectKnowledgeRecordCommand } from '../../app/commands/project-knowledge.js';
import { ProjectKnowledgeLocalStore } from '../../domains/project-knowledge/local-store.js';
import { createUserProjectKnowledgeRecord } from '../../domains/project-knowledge/records.js';
import { openProjectKnowledgeDatabase } from '../../domains/project-knowledge/sqlite.js';
import { defaultProjectKnowledgeStorageRoot } from '../../platform/paths/project-knowledge-storage.js';
import { ensureCliBuilt } from '../helpers/ensure-cli-built.js';

beforeAll(() => ensureCliBuilt(path.resolve('.')), 180_000);

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
});

const source = 'docs/comet/specs/recovery/spec.md';
const original =
  '# Recovery\n\n## Retry\nClear the cache before retry.\n\n## Display\nOld wording.\n';
const lesson = 'Clear the cache before retry to avoid stale state.';

async function fixture(prefix = 'comet-knowledge-reference-') {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  roots.push(root);
  const project = path.join(root, 'project');
  const cacheRoot = defaultProjectKnowledgeStorageRoot(root);
  await fs.mkdir(path.dirname(path.join(project, source)), { recursive: true });
  await fs.mkdir(path.join(project, '.comet'));
  await fs.writeFile(path.join(project, source), original);
  await fs.writeFile(
    path.join(project, '.comet/config.yaml'),
    'schema: comet.project.v1\ndefault_workflow: native\nworkflows: [native]\nnative:\n  artifact_root: docs\n',
  );
  const run = (...args: string[]) => {
    const result = spawnSync(process.execPath, [path.resolve('bin/comet.js'), ...args, '--json'], {
      encoding: 'utf8',
      env: {
        ...process.env,
        COMET_DATA_DIR: path.join(root, 'data'),
        COMET_DAEMON: 'off',
        HOME: root,
        USERPROFILE: root,
        LOCALAPPDATA: cacheRoot,
        XDG_CACHE_HOME: cacheRoot,
      },
      windowsHide: true,
      timeout: 15_000,
    });
    expect(result.status, result.stdout + result.stderr).toBe(0);
    return JSON.parse(result.stdout);
  };
  const remember = (evidence = source) =>
    run(
      'knowledge',
      'remember',
      project,
      '--title',
      'Cache recovery',
      '--slug',
      'cache-recovery',
      '--text',
      lesson,
      '--evidence',
      evidence,
    );
  const expand = (target: string, id: string) =>
    run('task', target, '--task', 'Recover from stale cache', '--expand-context', id).expansion;
  return { root, project, cacheRoot, run, remember, expand };
}

it('returns the recorded fact as JSON and prints no success for an invalid source', async () => {
  const { project } = await fixture();
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  const input = {
    id: 'model-retry',
    type: 'fact' as const,
    title: 'Retry behavior',
    text: 'Clear the cache before retry.',
    json: true,
  };
  try {
    await expect(
      projectKnowledgeRecordCommand(project, { ...input, evidence: ['missing.md'] }),
    ).rejects.toThrow();
    expect(log).not.toHaveBeenCalled();
    const saved = await projectKnowledgeRecordCommand(project, {
      ...input,
      evidence: [source + '#L4'],
    });
    expect(log).toHaveBeenCalledOnce();
    expect(JSON.parse(log.mock.calls[0][0])).toEqual(saved);
    expect(saved.result.record).toMatchObject({ id: input.id, type: 'fact', verification: [] });
  } finally {
    log.mockRestore();
  }
});

it('records sourced Gradle modules and directed dependencies without executing the build', async () => {
  const { project, run } = await fixture();
  const settings = 'settings.gradle.kts';
  const build = 'tooling/cli/build.gradle.kts';
  await fs.mkdir(path.join(project, 'tooling/cli'), { recursive: true });
  await fs.mkdir(path.join(project, 'runtime/core'), { recursive: true });
  await fs.writeFile(
    path.join(project, settings),
    'include(":runtime:core", ":tooling:cli")\ninclude(dynamicName)\n',
  );
  await fs.writeFile(
    path.join(project, build),
    'dependencies { implementation(project(":runtime:core")) }\n',
  );
  await fs.writeFile(path.join(project, 'gradlew.bat'), '@echo executed > ran.txt\n');
  await fs.writeFile(path.join(project, 'gradlew'), '#!/bin/sh\ntouch ran.txt\n', { mode: 0o755 });
  const initial = run('knowledge', 'list', project).result.records;
  expect(JSON.stringify(initial)).toContain('gradlew.bat');
  expect(initial).not.toContainEqual(expect.objectContaining({ type: 'dependency' }));
  expect(initial.flatMap((r: ProjectKnowledgeRecord) => r.verification)).toEqual([]);
  const save = (id: string, type: string, title: string, ...args: string[]) =>
    run(
      'knowledge',
      'record',
      project,
      '--id',
      id,
      '--type',
      type,
      '--title',
      title,
      '--text',
      title,
      ...args,
    ).result;
  const core = save(
    'model-core',
    'topology',
    'runtime:core',
    '--paths',
    'runtime/core/',
    '--evidence',
    settings + '#L1',
  );
  expect(core.record).toMatchObject({
    id: 'model-core',
    authority: 'automatic',
    state: 'proven',
    verification: [],
  });
  const cli = () =>
    save(
      'model-cli',
      'dependency',
      'tooling:cli depends on runtime:core',
      '--paths',
      'tooling/cli/',
      '--depends-on',
      'model-core',
      '--evidence',
      settings + '#L1',
      build + '#L1',
    );
  expect(cli().changed).toBe(true);
  expect(cli().changed).toBe(false);
  save(
    'model-wrapper',
    'fact',
    'Wrapper present, dynamic includes unresolved',
    '--evidence',
    'gradlew.bat',
    settings + '#L2',
  );
  run('knowledge', 'rebuild', project);
  const records: ProjectKnowledgeRecord[] = run('knowledge', 'list', project).result.records;
  expect(records.find((r) => r.id === 'model-cli')).toMatchObject({
    relations: [
      {
        type: 'depends-on',
        targetId: 'model-core',
        sources: [
          { source: settings, lineStart: 1 },
          { source: build, lineStart: 1 },
        ],
      },
    ],
  });
  expect(records.find((r) => r.id === 'model-core')?.relations).toEqual([]);
  expect(records.find((r) => r.id === 'model-wrapper')?.verification).toEqual([]);
  expect(
    run('knowledge', 'query', project, '--task', 'runtime:core').result.records,
  ).toContainEqual(expect.objectContaining({ id: 'model-core' }));
  await fs.writeFile(path.join(project, settings), '');
  expect(run('knowledge', 'get', project, '--id', 'model-core').diagnostics).toContainEqual(
    expect.objectContaining({
      code: 'project-model-source',
      message: expect.stringContaining(settings),
    }),
  );
  expect(await fs.readdir(project)).not.toContain('ran.txt');
}, 30000);

it('links Maven and Python modules by evidence and refuses missing or retired targets', async () => {
  const { project, run } = await fixture();
  await fs.writeFile(
    path.join(project, 'pom.xml'),
    '<project><modules><module>bridge</module></modules></project>',
  );
  await fs.mkdir(path.join(project, 'tools'), { recursive: true });
  await fs.writeFile(path.join(project, 'tools/prepare.py'), 'build("bridge")');
  const link = (id: string, dep: string) =>
    run(
      'knowledge',
      'record',
      project,
      '--type',
      'dependency',
      '--id',
      id,
      '--title',
      'Prepare',
      '--text',
      'Prepares bridge',
      '--depends-on',
      dep,
      '--evidence',
      'tools/prepare.py#L1',
    );
  expect(() => link('model-tools', 'model-bridge')).toThrow(/有效的项目模型记录/);
  run(
    'knowledge',
    'record',
    project,
    '--type',
    'topology',
    '--id',
    'model-bridge',
    '--title',
    'Bridge',
    '--text',
    'Maven module',
    '--evidence',
    'pom.xml',
  );
  expect(link('model-tools', 'model-bridge').result.record.relations).toMatchObject([
    { type: 'depends-on', targetId: 'model-bridge' },
  ]);
  expect(() => link('model-tools', 'model-tools')).toThrow(/有效的项目模型记录/);
  run('knowledge', 'forget', project, '--id', 'model-bridge');
  expect(() => link('model-other', 'model-bridge')).toThrow(/有效的项目模型记录/);
  expect(run('task', project, '--sources').sources.knowledge.record).toBe(
    'comet knowledge record --help',
  );
}, 30000);

it('rejects unsupported project facts and retains user corrections across agent updates', async () => {
  const { project, run, source } = await fixture();
  const record = (id: string, ...args: string[]) =>
    run(
      'knowledge',
      'record',
      project,
      '--id',
      id,
      '--title',
      'Module',
      '--text',
      'Original',
      '--type',
      'fact',
      ...args,
    );
  for (const ref of [
    '../outside',
    'missing',
    source + '#L99',
    'docs/comet/specs/recovery/spec.md#L99',
  ]) {
    expect(() => record('model-wrong', '--evidence', ref)).toThrow();
  }
  expect(() =>
    record('generated-project-map', '--evidence', 'docs/comet/specs/recovery/spec.md'),
  ).toThrow();
  expect(() =>
    record(
      'model-wrong',
      '--depends-on',
      'model-missing',
      '--evidence',
      'docs/comet/specs/recovery/spec.md',
    ),
  ).toThrow();
  expect(run('knowledge', 'list', project).result.records).not.toContainEqual(
    expect.objectContaining({ id: 'model-wrong' }),
  );
  const save = () =>
    record('model-example', '--evidence', 'docs/comet/specs/recovery/spec.md#L2-L3');
  expect(save().result.changed).toBe(true);
  run('knowledge', 'correct', project, '--id', 'model-example', '--text', 'User correction');
  expect(save().result).toMatchObject({ changed: false, record: { summary: 'User correction' } });
}, 30000);

it('expands legacy project memory after an unrelated source edit', async () => {
  const { project, remember, expand, run } = await fixture();
  const entry = remember();
  const raw = await fs.readFile(entry.file, 'utf8');
  const versions = JSON.stringify([
    {
      source,
      size: Buffer.byteLength(original),
      modifiedAt: 1,
      digest: createHash('sha256').update(original).digest('hex'),
    },
  ]);
  await fs.writeFile(
    entry.file,
    raw.replace(/^.*(?:evidence|sourceVersions):.*\n/m, () => `sourceVersions: ${versions}\n`),
  );
  await fs.writeFile(path.join(project, source), original.replace('Old wording.', 'New wording.'));
  expect(
    JSON.stringify(run('task', project, '--task', 'Recover from stale cache').context),
  ).toContain('cache-recovery');
  expect(expand(project, 'project-memory-index').content).toContain('cache-recovery');
  const content = expand(project, 'project-memory:cache-recovery').content;
  expect(content).toContain(lesson);
  expect(content).toContain(source);
  expect(remember().slug).toBe(entry.slug);
  expect(await fs.readFile(entry.file, 'utf8')).not.toContain('sourceVersions');
});

it('expands historical project memory with a missing source diagnostic', async () => {
  const { project, remember, expand } = await fixture();
  const entry = remember();
  expect(entry.entry).toHaveProperty('evidence', [source]);
  expect(entry.entry).not.toHaveProperty('sourceVersions');
  await fs.rename(path.join(project, source), path.join(project, 'moved.md'));
  const content = expand(project, 'project-memory:cache-recovery').content;
  expect(content).toContain(lesson);
  expect(content).toContain(source);
  expect(content).toMatch(/找不到来源|source not found/i);
  await fs.mkdir(path.join(project, source));
  expect(expand(project, 'project-memory:cache-recovery').content).toMatch(
    /来源无法访问|source unavailable/i,
  );
  expect(remember('moved.md')).toMatchObject({
    slug: entry.slug,
    action: 'updated',
    entry: { evidence: ['moved.md'] },
  });
  expect(expand(project, 'project-memory:cache-recovery').content).toContain('moved.md');
});

it('checks anchored memory evidence against its file and keeps the anchor in diagnostics', async () => {
  const { project, remember, expand } = await fixture();
  const evidence = `${source}#retry`;
  remember(evidence);
  const content = expand(project, 'project-memory:cache-recovery').content;
  expect(content).toContain(evidence);
  expect(content).not.toMatch(/找不到来源|source not found|来源无法访问|source unavailable/i);
  await fs.rename(path.join(project, source), path.join(project, 'moved.md'));
  const missing = expand(project, 'project-memory:cache-recovery').content;
  expect(missing).toMatch(/找不到来源|source not found/i);
  expect(missing).toContain(evidence);
});

it('expands shared knowledge after a worktree source edit without retiring it', async () => {
  const { root, project, cacheRoot, run, expand } = await fixture();
  const worktree = path.join(root, 'linked');
  const git = (...args: string[]) => execFileSync('git', args, { cwd: project, stdio: 'ignore' });
  git('init', '--initial-branch=main');
  git('add', '.');
  git(
    '-c',
    'user.name=Comet Test',
    '-c',
    'user.email=test@example.test',
    '-c',
    'commit.gpgSign=false',
    'commit',
    '-m',
    'Add recovery spec',
  );
  git('worktree', 'add', '--detach', worktree);
  const store = new ProjectKnowledgeLocalStore({ projectRoot: project, cacheRoot });
  const id = 'record-stale-cache-recovery';
  const record = {
    id,
    projectId: store.repositoryId,
    type: 'failure-resolution',
    state: 'proven',
    authority: 'automatic',
    title: 'Cache recovery',
    summary: lesson,
    applicablePaths: [],
    operations: [],
    conclusions: [{ text: lesson, sources: [{ source, anchor: 'retry' }] }],
    relations: [],
    verification: [],
    sourceVersions: [
      {
        source,
        size: Buffer.byteLength(original),
        modifiedAt: 1,
        digest: createHash('sha256').update(original).digest('hex'),
      },
    ],
    applicationCount: 3,
    successCount: 3,
    failureCount: 0,
    updatedAt: '2026-11-20T00:00:00Z',
  };
  store.close();
  const database = openProjectKnowledgeDatabase(store.databasePath);
  try {
    database
      .prepare(
        'INSERT INTO pk_records(id, project_id, type, state, authority, payload_json, source_versions_json, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        id,
        record.projectId,
        record.type,
        record.state,
        record.authority,
        JSON.stringify(record),
        JSON.stringify(record.sourceVersions),
        record.updatedAt,
      );
  } finally {
    database.close();
  }
  const contextId = `comet.project-knowledge::${id}`;
  expect(expand(project, contextId).content).toContain(lesson);
  const linkedSource = path.join(worktree, source);
  const linkedText = await fs.readFile(linkedSource, 'utf8');
  await fs.writeFile(linkedSource, linkedText.replace('Old wording.', 'New wording.'));
  expect(expand(worktree, contextId).content).toContain(lesson);
  expect(expand(project, contextId).content).toContain(lesson);
  expect(run('knowledge', 'get', project, '--id', id).result.record).toMatchObject({
    state: 'proven',
    successCount: 3,
    updatedAt: record.updatedAt,
  });
}, 30_000);

it('keeps global preferences readable when the project has no valid memory filename', async () => {
  const { project, run, root } = await fixture();
  run('memory', 'remember', project, '--scope', 'global', '--text', 'Answer briefly');
  for (const name of ['.github', '_project']) {
    const directory = path.join(root, name);
    await fs.mkdir(directory);
    const { personal } = run('task', directory, '--sources').sources;
    expect(personal.provider).toBe('local');
    expect(personal.project).toBeUndefined();
    expect(await fs.readFile(personal.profile, 'utf8')).toContain('Answer briefly');
  }
}, 30_000);

it('locates readable sources without running task retrieval', async () => {
  const { project, run, remember, root } = await fixture('comet reading ');
  const entry = remember();
  const indexFile = path.join(path.dirname(entry.file), 'MEMORY.md');
  await fs.writeFile(
    indexFile,
    '## Earlier entries\n'.repeat(2000) + (await fs.readFile(indexFile, 'utf8')),
  );
  run('memory', 'remember', project, '--text', 'Check the layout', '--phase', 'verify');
  run('memory', 'remember', project, '--scope', 'global', '--text', 'Answer briefly');
  const result = run('task', project, '--sources');
  expect(result.context).toEqual([]);
  const { personal, knowledge } = result.sources;
  expect(await fs.readFile(personal.profile, 'utf8')).toContain('Answer briefly');
  expect(await fs.readFile(personal.project, 'utf8')).toContain('Check the layout');
  expect(personal.conditions).toEqual([expect.objectContaining({ phases: ['verify'] })]);
  expect(knowledge.index).toBe(path.join(path.dirname(entry.file), 'MEMORY.md'));
  const index = await fs.readFile(knowledge.index, 'utf8');
  expect(index.indexOf('cache-recovery.md')).toBeGreaterThan(32000);
  const link = index.match(/\]\((cache-recovery\.md)\)/u)?.[1];
  expect(await fs.readFile(path.resolve(path.dirname(knowledge.index), link!), 'utf8')).toContain(
    lesson,
  );
  expect(knowledge.specs).toContain('docs/comet/specs');
  expect(JSON.stringify(result)).not.toContain(lesson);
  expect(JSON.stringify(result)).not.toContain('Answer briefly');
  await fs.appendFile(path.join(project, '.comet/config.yaml'), 'memory:\n  retrieval: false\n');
  expect(run('task', project, '--sources').sources.personal).toEqual({ provider: 'disabled' });
  expect(root).toContain(' ');
  const pluginState = path.join(root, '.comet', 'plugins', 'state.json');
  const state = JSON.parse(await fs.readFile(pluginState, 'utf8'));
  const knowledgePlugin = state.plugins.find(
    (plugin: { id: string }) => plugin.id === 'comet.project-knowledge',
  );
  knowledgePlugin.status = 'disabled';
  await fs.writeFile(pluginState, JSON.stringify(state));
  expect(run('task', project, '--sources').sources.knowledge).toEqual({ provider: 'disabled' });
}, 30000);

it('preserves personal selectors after heading and whitespace edits without reconciling files', async () => {
  const { root, project, run } = await fixture();
  const text = 'Check narrow layouts';
  run('memory', 'remember', project, '--text', text, '--phase', 'verify');
  run('memory', 'remember', project, '--scope', 'global', '--text', text, '--phase', 'build');
  const { personal } = run('task', project, '--sources').sources;
  const state = path.join(root, '.comet/memory/.comet/runtime/memory-state.json');
  const before = await fs.readFile(state);
  const edited =
    '# Preferences\r\n\r\n## Layout\r\n\r\n- Other preference\r\n- Check   narrow layouts\r\n';
  await fs.writeFile(personal.project, edited);
  const located = run('task', project, '--sources');
  expect(located.sources.personal.conditions).toEqual([
    expect.objectContaining({ file: 'profile', line: 5, phases: ['build'] }),
    expect.objectContaining({ file: 'project', line: 6, phases: ['verify'] }),
  ]);
  expect(JSON.stringify(located)).not.toContain('narrow layouts');
  expect(await fs.readFile(state)).toEqual(before);
  expect(await fs.readFile(personal.project, 'utf8')).toBe(edited);
  const retrieve = (phase: string) =>
    run('memory', 'retrieve', project, '--task', text, '--phase', phase)
      .records.filter((entry: { text: string }) => entry.text === text)
      .map((entry: { scope: string }) => entry.scope);
  expect(retrieve('build')).toEqual(['global']);
  expect(retrieve('verify')).toEqual(['project']);
  expect(run('task', project, '--sources').sources.personal.conditions).toEqual(
    located.sources.personal.conditions,
  );
}, 30000);

it('withholds restored forgotten files and retains safe personal sources until explicit reconciliation', async () => {
  const { project, run, root } = await fixture();
  const removed = run('memory', 'remember', project, '--scope', 'global', '--text', 'Use purple');
  run('memory', 'remember', project, '--scope', 'global', '--text', 'Keep it short');
  run('memory', 'remember', project, '--text', 'Use purple', '--phase', 'build');
  const locate = () => run('task', project, '--sources').sources.personal;
  const original = locate();
  const old = await fs.readFile(original.profile, 'utf8');
  run('memory', 'forget', project, '--id', removed.id);
  expect(await fs.readFile(original.profile, 'utf8')).not.toContain('Use purple');
  await fs.writeFile(original.profile, old);
  const state = path.join(root, '.comet/memory/.comet/runtime/memory-state.json');
  const before = await fs.readFile(state);
  const located = locate();
  expect(located).not.toHaveProperty('profile');
  expect(located).toMatchObject({
    provider: 'local',
    project: original.project,
    conditions: [{ file: 'project', phases: ['build'] }],
    read: expect.stringContaining('comet memory retrieve'),
  });
  expect(JSON.stringify(located)).not.toContain('purple');
  expect(await fs.readFile(original.profile, 'utf8')).toBe(old);
  expect(await fs.readFile(state)).toEqual(before);
  const records = run('memory', 'retrieve', project, '--task', 'Use purple', '--phase', 'verify');
  expect(records.text).toContain('Keep it short');
  expect(records.text).not.toContain('Use purple');
  expect(locate()).toEqual(original);
  expect(await fs.readFile(original.profile, 'utf8')).not.toContain('Use purple');
}, 30000);

it('does not offer a stale personal file while its replacement is pending', async () => {
  const { project, run, root } = await fixture();
  const record = run('memory', 'remember', project, '--text', 'Old preference');
  const original = run('task', project, '--sources').sources.personal;
  const old = await fs.readFile(original.project, 'utf8');
  const stateFile = path.join(root, '.comet/memory/.comet/runtime/memory-state.json');
  const before = JSON.parse(await fs.readFile(stateFile, 'utf8'));
  const file = before.projectFiles[record.projectKey];
  run('memory', 'correct', project, '--id', record.id, '--text', 'Current preference');
  const state = JSON.parse(await fs.readFile(stateFile, 'utf8'));
  // Crash after persisting the correction but before projecting the updated Markdown.
  state.pendingFileProjections[file] = {
    content: await fs.readFile(original.project, 'utf8'),
    baseHash: before.files[file].hash,
    projectKey: record.projectKey,
    scope: 'project',
    queuedAt: record.updatedAt,
  };
  await fs.writeFile(stateFile, JSON.stringify(state));
  await fs.writeFile(original.project, old);
  const located = run('task', project, '--sources').sources.personal;
  expect(located).not.toHaveProperty('project');
  expect(located.read).toContain('comet memory retrieve');
  expect(await fs.readFile(original.project, 'utf8')).toBe(old);
  const result = run('memory', 'retrieve', project, '--task', 'preference');
  expect(result.text).toContain('Current preference');
  expect(result.text).not.toContain('Old preference');
  expect(run('task', project, '--sources').sources.personal).toEqual(original);
}, 30000);

it('locates configured Markdown and enforced policy commands without indexing the corpus', async () => {
  const { project, run, cacheRoot, root } = await fixture('comet custom ');
  const config = path.join(project, '.comet/config.yaml');
  const relative = 'team docs/checkout.md';
  const patterns = [
    'team docs/**/*.md',
    'notes/*.md',
    'team docs/checkout.md',
    '**/guide.md',
    'linked/*.md',
    'linked/external.md',
  ];
  const outside = path.join(root, 'external');
  await fs.mkdir(outside);
  await fs.writeFile(path.join(outside, 'external.md'), 'External guidelines');
  await fs.symlink(
    outside,
    path.join(project, 'linked'),
    process.platform === 'win32' ? 'junction' : 'dir',
  );
  await fs.mkdir(path.join(project, 'team docs'));
  await fs.writeFile(
    path.join(project, relative),
    '# Checkout\nUse ORANGE_KITE payment gateway.\n',
  );
  await fs.appendFile(
    config,
    'knowledge:\n  provider: local\n  local:\n    include: ' + JSON.stringify(patterns) + '\n',
  );
  const result = run('task', project, '--sources');
  expect(result.sources.knowledge).toMatchObject({
    provider: 'local',
    specs: ['docs/comet/specs'],
    include: ['team docs/**/*.md', 'team docs/checkout.md', '**/guide.md'],
    enforced: 'comet knowledge list . --state enforced --json',
  });
  expect(JSON.stringify(result)).not.toContain('ORANGE_KITE');
  expect(result.context).toEqual([]);
  const product = process.platform === 'linux' ? 'comet' : 'Comet';
  await expect(fs.access(path.join(cacheRoot, product, 'project-knowledge'))).rejects.toMatchObject(
    {
      code: 'ENOENT',
    },
  );
  const query = run('knowledge', 'query', project, '--task', 'ORANGE_KITE payment gateway');
  expect(query.result.results).toContainEqual(expect.objectContaining({ source: relative }));
  const store = new ProjectKnowledgeLocalStore({ projectRoot: project, cacheRoot });
  const policy = createUserProjectKnowledgeRecord(
    {
      type: 'constraint',
      title: 'Checkout verification',
      summary: 'Verify the payment gateway before shipping.',
      applicablePaths: ['src/payments/'],
      operations: ['verify'],
      phases: ['verify'],
      verification: [{ command: 'node --version', expected: 'success' }],
    },
    store.repositoryId,
  );
  try {
    await store.apply({ kind: 'upsert', record: policy });
    expect(store.list({ state: 'enforced' })).toEqual([]);
    execFileSync(process.execPath, ['--version'], { cwd: project, stdio: 'ignore' });
    const verified = await store.apply({
      kind: 'verify',
      projectId: policy.projectId,
      commands: ['node --version'],
      updatedAt: new Date().toISOString(),
    });
    expect(verified.changed).toBe(true);
  } finally {
    store.close();
  }
  const enforced = run('knowledge', 'list', project, '--state', 'enforced').result;
  expect(enforced.kind).toBe('list');
  expect(enforced.records).toContainEqual(
    expect.objectContaining({
      id: policy.id,
      state: 'enforced',
      applicablePaths: policy.applicablePaths,
      operations: policy.operations,
      phases: policy.phases,
      verification: policy.verification,
    }),
  );
  expect(run('knowledge', 'list', project).result.records).not.toContainEqual(
    expect.objectContaining({ id: policy.id }),
  );
}, 30000);

it('locates local Markdown independently of both providers without contacting a remote server', async () => {
  const { root, project, run, remember } = await fixture();
  const { file } = remember();
  const config = path.join(project, '.comet/config.yaml');
  const initial = await fs.readFile(config, 'utf8');
  const settings = path.join(root, '.comet/config.yaml');
  await fs.mkdir(path.dirname(settings), { recursive: true });
  const remote =
    '  provider: remote\n  remote:\n    endpoint: http://127.0.0.1:1/provider\n    timeout_ms: 200\n';
  const local = '  provider: local\n';
  for (const personal of ['remote', 'local']) {
    await fs.writeFile(settings, 'personal_memory:\n' + (personal === 'remote' ? remote : local));
    for (const knowledge of ['remote', 'local']) {
      await fs.writeFile(
        config,
        initial + 'knowledge:\n' + (knowledge === 'remote' ? remote : local),
      );
      const result = run('task', project, '--sources').sources;
      expect(result.personal.provider).toBe(personal);
      expect(result.knowledge.provider).toBe(knowledge);
      expect(result.knowledge.include).toEqual([]);
      expect(result.knowledge.enforced).toBe('comet knowledge list . --state enforced --json');
      expect(result.knowledge.index).toBe(path.join(path.dirname(file), 'MEMORY.md'));
      expect(result.knowledge.specs).toEqual(['docs/comet/specs']);
      expect(result.knowledge.archives).toEqual([]);
      if (personal === 'remote') expect(result.personal.read).toContain('memory retrieve');
      expect(JSON.stringify(result)).not.toMatch(/127\.0\.0|applicationId|contextDelivery/);
    }
  }
  await fs.writeFile(
    config,
    initial.replace('[native]', '[native, classic]') + 'classic:\n  artifact_layout: docs\n',
  );
  await fs.mkdir(path.join(project, 'docs/openspec/specs'), { recursive: true });
  await fs.mkdir(path.join(project, 'docs/openspec/changes/archive'), { recursive: true });
  const sources = run('task', project, '--sources').sources;
  expect(sources.knowledge.specs).toEqual(['docs/comet/specs', 'docs/openspec/specs']);
  expect(sources.knowledge.archives).toEqual(['docs/openspec/changes/archive']);
}, 30000);
