import { execFile, spawn } from 'node:child_process';
import { promises as fs } from 'node:fs';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { build } from 'esbuild';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { SqliteAgentContextApplicationStore } from '../../domains/agent-learning/index.js';
import { readRuntimeTraceSpans } from '../../platform/process/runtime-trace.js';
import { JsonFilePluginStorageStore } from '../../platform/fs/plugin-store.js';
import { resolveStableProjectId } from '../../platform/paths/project-identity.js';

const execFileAsync = promisify(execFile);
let root: string;
beforeAll(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'comet-task-process-'));
  await build({
    entryPoints: ['app/commands/comet-task.ts'],
    outfile: path.join(root, 'command.mjs'),
    bundle: true,
    platform: 'node',
    format: 'esm',
    define: { __COMET_VERSION__: '"0.5.0"' },
    banner: {
      js: "import { createRequire as taskTestRequire } from 'node:module'; const require = taskTestRequire(import.meta.url);",
    },
  });
  await build({
    entryPoints: ['app/commands/comet-task-context-worker.ts'],
    outfile: path.join(root, 'comet-task-context-worker.js'),
    bundle: true,
    platform: 'node',
    format: 'esm',
    define: { __COMET_VERSION__: '"0.5.0"' },
    banner: {
      js: "import { createRequire as taskTestRequire } from 'node:module'; const require = taskTestRequire(import.meta.url);",
    },
  });
  await fs.writeFile(path.join(root, 'package.json'), '{"type":"module"}');
  await build({
    entryPoints: ['app/commands/task-facade.ts'],
    outfile: path.join(root, 'facade.mjs'),
    bundle: true,
    platform: 'node',
    format: 'esm',
    define: { __COMET_VERSION__: '"0.5.1"' },
    banner: {
      js: "import { createRequire as taskTestRequire } from 'node:module'; const require = taskTestRequire(import.meta.url);",
    },
  });
  await fs.writeFile(
    path.join(root, 'facade-runner.mjs'),
    "import { runTaskFacade } from './facade.mjs'; await runTaskFacade(process.argv.slice(2));\n",
  );
  await build({
    entryPoints: ['app/commands/project-knowledge.ts'],
    outfile: path.join(root, 'knowledge.mjs'),
    bundle: true,
    platform: 'node',
    format: 'esm',
    define: { __COMET_VERSION__: '"0.5.0"' },
    banner: {
      js: "import { createRequire as taskTestRequire } from 'node:module'; const require = taskTestRequire(import.meta.url);",
    },
  });
  await build({
    entryPoints: ['domains/comet-entry/plugin-context.ts'],
    outfile: path.join(root, 'bridge.mjs'),
    bundle: true,
    platform: 'node',
    format: 'esm',
    define: { __COMET_VERSION__: '"0.5.0"' },
    banner: {
      js: "import { createRequire as taskTestRequire } from 'node:module'; const require = taskTestRequire(import.meta.url);",
    },
  });
  await fs.writeFile(
    path.join(root, 'runner.mjs'),
    `
    import { cometTaskCommand } from './command.mjs';
    const options = JSON.parse(process.argv[3] ?? '{}');
    await cometTaskCommand(process.argv[2], { ...(options.complete ? {} : { task: '开启全新的报表功能 change' }), json: true, ...options });
  `,
  );
});
afterAll(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

async function fixture(name: string) {
  const home = path.join(root, name, 'home');
  const project = path.join(root, name, 'project');
  await fs.mkdir(path.join(home, '.comet'), { recursive: true });
  await fs.mkdir(path.join(home, '.cache'), { recursive: true });
  await fs.mkdir(project, { recursive: true });
  return { home, project };
}
function fixtureEnvironment(home: string): NodeJS.ProcessEnv {
  return {
    ...process.env,
    HOME: home,
    USERPROFILE: home,
    XDG_CACHE_HOME: path.join(home, '.cache'),
    LOCALAPPDATA: path.join(home, 'AppData', 'Local'),
    // The temporary worker bundle resolves the packaged ripgrep dependency outside the checkout.
    NODE_PATH: path.resolve('node_modules'),
  };
}
async function run(home: string, project: string, options = {}) {
  return execFileAsync(
    process.execPath,
    [path.join(root, 'runner.mjs'), project, JSON.stringify(options)],
    {
      env: fixtureEnvironment(home),
      timeout: 18_000,
      killSignal: 'SIGKILL',
      windowsHide: true,
    },
  );
}

test('a new project with no memory returns an empty successful response', async () => {
  const { home, project } = await fixture('empty');
  const result = await run(home, project);
  expect(JSON.parse(result.stdout)).toEqual({ context: [] });
  expect(result.stderr).not.toMatch(/timed out|exceeded/i);
});

test('an unavailable project memory expansion returns a CLI diagnostic without a Node stack', async () => {
  const { home, project } = await fixture('missing-expansion');
  const error = await execFileAsync(
    process.execPath,
    [
      path.join(root, 'facade-runner.mjs'),
      project,
      '--task',
      'Read the recorded resolution',
      '--expand-context',
      'project-memory:missing-lesson',
      '--json',
    ],
    { env: fixtureEnvironment(home), timeout: 18000, windowsHide: true },
  ).catch((error) => error);
  expect(error.code).toBe(1);
  expect(error.stderr).not.toMatch(/\n\s+at |Node\.js v|file:\/\//u);
  expect(JSON.parse(error.stdout)).toMatchObject({
    error: {
      code: 'TASK_FAILED',
      message: expect.stringContaining('project-memory:missing-lesson'),
    },
  });
});
test('associates real task-context retrieval with its explicitly selected Change', async () => {
  const { home, project } = await fixture('trace-retrieval');
  const result = await run(home, project, {
    workflow: 'native',
    change: 'trace-example',
    phase: 'build',
  });
  expect(JSON.parse(result.stdout)).toEqual({ context: [] });
  const { spans } = await readRuntimeTraceSpans(project);
  const rootSpan = spans.find((span) => span.parentSpanId === null);
  expect(rootSpan).toMatchObject({
    change: 'trace-example',
    runId: 'trace-example',
    kind: 'retrieval',
    status: 'succeeded',
  });
  expect(rootSpan!.startedAt).not.toBeNull();
  expect(rootSpan!.endedAt).not.toBeNull();
  expect(JSON.stringify(spans)).not.toContain('开启全新的报表功能');
});

test('expands real project memory after source edits and rejects deleted memory', async () => {
  const { home, project } = await fixture('completion');
  await fs.writeFile(path.join(project, 'retry.ts'), 'retry(1);');
  await fs.writeFile(
    path.join(root, 'remember.mjs'),
    `
    import { projectKnowledgeRememberCommand } from './knowledge.mjs';
    await projectKnowledgeRememberCommand(process.argv[2], { title: 'Retry once', text: 'Retry once after a transient failure.', workflow: 'native', change: 'current', evidence: ['retry.ts'], json: true });
  `,
  );
  const written = await execFileAsync(
    process.execPath,
    [path.join(root, 'remember.mjs'), project],
    {
      env: fixtureEnvironment(home),
      timeout: 18_000,
      windowsHide: true,
    },
  );
  const receipt = JSON.parse(written.stdout);
  expect(receipt.entry).toMatchObject({ workflow: 'native', change: 'current' });
  const expanded = JSON.parse(
    (
      await run(home, project, {
        task: 'Retry once',
        expandContext: `project-memory:${receipt.slug}`,
      })
    ).stdout,
  );
  expect(expanded.expansion.content).toContain('Retry once after a transient failure.');
  const options = { complete: true, workflow: 'native', change: 'current' };
  const completion = await run(home, project, options);
  expect(JSON.parse(completion.stdout)).not.toHaveProperty('projectLearning');
  expect(completion.stderr).toContain('Project memory:');
  expect(completion.stderr).toContain('Personal memory:');
  await fs.writeFile(path.join(project, 'retry.ts'), 'retry(2);');
  const request = { task: 'Retry once', expandContext: 'project-memory:' + receipt.slug };
  expect(JSON.parse((await run(home, project, request)).stdout).expansion.content).toContain(
    'Retry once after a transient failure.',
  );
  await fs.writeFile(
    path.join(root, 'forget.mjs'),
    `
    import { projectKnowledgeForgetCommand } from './knowledge.mjs';
    await projectKnowledgeForgetCommand(process.argv[2], { memory: process.argv[3], json: true });
  `,
  );
  const forgotten = await execFileAsync(
    process.execPath,
    [path.join(root, 'forget.mjs'), project, receipt.slug],
    { env: fixtureEnvironment(home), timeout: 18_000, windowsHide: true },
  );
  expect(JSON.parse(forgotten.stdout)).toMatchObject({ removed: true });
  await expect(run(home, project, request)).rejects.toMatchObject({
    stderr: expect.stringContaining(
      'Unknown or unavailable context: project-memory:' + receipt.slug,
    ),
  });
}, 45_000);

test('a new change still recalls user preferences and persists their application for later feedback', async () => {
  const { home, project } = await fixture('preferences');
  await fs.mkdir(path.join(home, '.comet/memory'), { recursive: true });
  await fs.writeFile(
    path.join(home, '.comet/memory/profile.md'),
    '# 个人画像\n\n## 沟通偏好\n\n- 使用中文回复\n',
  );
  const request = { session: 'builder', phase: 'build' };
  const result = await run(home, project, request);
  const response = JSON.parse(result.stdout);
  expect(response.context).toHaveLength(1);
  expect(response.context[0].text).toContain('使用中文回复');
  expect(response.context[0].applications).not.toHaveLength(0);
  const applicationStore = new SqliteAgentContextApplicationStore(
    path.join(home, '.comet/plugins/storage/context-applications.sqlite'),
  );
  expect((await applicationStore.list()).map((application) => application.applicationId)).toContain(
    response.context[0].applications[0].applicationId,
  );
  expect(JSON.parse((await run(home, project, request)).stdout).context).toEqual([]);
  const restored = JSON.parse(
    (await run(home, project, { ...request, contextMode: 'snapshot' })).stdout,
  );
  expect(restored.context[0].text).toContain('使用中文回复');
  expect(restored.context[0].applications[0].applicationId).toBe(
    response.context[0].applications[0].applicationId,
  );
  const verify = JSON.parse((await run(home, project, { ...request, phase: 'verify' })).stdout);
  expect(verify.context[0].text).toContain('使用中文回复');
  const independent = JSON.parse(
    (await run(home, project, { phase: 'verify', session: 'verifier', contextMode: 'snapshot' }))
      .stdout,
  );
  expect(independent.context[0].text).toContain('使用中文回复');
  expect(independent.context[0].applications[0].applicationId).not.toBe(
    verify.context[0].applications[0].applicationId,
  );
  expect(await applicationStore.list()).toHaveLength(3);
});

async function explicitTask(home: string, project: string, task: string, ...flags: string[]) {
  return execFileAsync(
    process.execPath,
    [path.join(root, 'facade-runner.mjs'), project, '--task', task, '--json', ...flags],
    { env: fixtureEnvironment(home), timeout: 20_000, windowsHide: true },
  );
}

test('finds a changed source at the end of a 661-file knowledge corpus', async () => {
  const { home, project } = await fixture('661-sources');
  const specs = path.join(project, 'docs/comet/specs');
  await fs.mkdir(specs, { recursive: true });
  await fs.mkdir(path.join(project, '.comet'), { recursive: true });
  await fs.writeFile(
    path.join(project, '.comet/config.yaml'),
    'schema: comet.project.v1\ndefault_workflow: native\nnative:\n  artifact_root: docs\n',
  );
  const tail = path.join(specs, '660.md');
  await Promise.all(
    Array.from({ length: 661 }, (_, index) =>
      fs.writeFile(
        path.join(specs, String(index).padStart(3, '0') + '.md'),
        '# Inventory\n\n' + 'Inventory procedure for this module. '.repeat(119),
      ),
    ),
  );
  await fs.writeFile(tail, '# RadishNeedle\n\nRadishNeedle uses violet receipts.\n');
  const delayIndexRead = path.join(root, 'delay-index-read.cjs');
  await fs.writeFile(
    delayIndexRead,
    `
      const fs = require('node:fs/promises');
      const path = require('node:path');
      const open = fs.open;
      let delayed = false;
      fs.open = async function (file, ...options) {
        if (!delayed && typeof file === 'string' && path.basename(file) === '000.md') {
          delayed = true;
          await new Promise((resolve) => setTimeout(resolve, 2100));
        }
        return open(file, ...options);
      };
    `,
  );
  const cold = await execFileAsync(
    process.execPath,
    [path.join(root, 'facade-runner.mjs'), project, '--task', 'RadishNeedle', '--json'],
    {
      env: {
        ...fixtureEnvironment(home),
        PATH: home,
        NODE_OPTIONS:
          `${process.env.NODE_OPTIONS ?? ''} --require="${delayIndexRead.replaceAll('\\', '/')}"`.trim(),
      },
      timeout: 20_000,
      windowsHide: true,
    },
  );
  expect(cold.stderr).toContain('[index-budget]');
  expect(cold.stderr).not.toContain('[local-tool-missing]');
  expect(JSON.stringify(JSON.parse(cold.stdout).context), cold.stderr).toContain('violet receipts');
  const query = async (task: string) =>
    JSON.parse((await explicitTask(home, project, task)).stdout).context;
  await fs.writeFile(tail, '# ParsleyNeedle\n\nParsleyNeedle uses orange receipts.\n');
  expect(JSON.stringify(await query('ParsleyNeedle'))).toContain('orange receipts');
  expect(JSON.stringify(await query('RadishNeedle'))).not.toContain('violet receipts');
}, 45_000);

test('returns completed personal and project memory when knowledge exceeds the task deadline', async () => {
  const { home, project } = await fixture('partial-knowledge');
  await fs.mkdir(path.join(project, '.comet'), { recursive: true });
  await fs.mkdir(path.join(home, '.comet/memory'), { recursive: true });
  await fs.writeFile(
    path.join(home, '.comet/memory/profile.md'),
    '# Profile\n\n## Preferences\n\n- Always answer in Spanish.\n',
  );
  const remember = path.join(root, 'partial-remember.mjs');
  await fs.writeFile(
    remember,
    "import {projectKnowledgeRememberCommand} from './knowledge.mjs'; await projectKnowledgeRememberCommand(process.argv[2], {title:'Retry policy',text:'Retry after a transient fault.',json:true});",
  );
  await execFileAsync(process.execPath, [remember, project], { env: fixtureEnvironment(home) });
  const server = createServer(() => {});
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const port = (server.address() as { port: number }).port;
    await fs.writeFile(
      path.join(project, '.comet/config.yaml'),
      `schema: comet.project.v1\ndefault_workflow: native\nnative:\n  artifact_root: docs\ntask_context:\n  timeout_ms: 10000\nknowledge:\n  provider: remote\n  remote:\n    endpoint: http://127.0.0.1:${port}\n    timeout_ms: 30000\n`,
    );
    const result = await explicitTask(home, project, 'Retry policy', '--session', 'partial');
    const response = JSON.parse(result.stdout);
    expect(response.retrieval).toEqual({
      status: 'incomplete',
      timeoutMs: 10000,
      sources: ['comet.project-knowledge'],
    });
    expect(response.context[0].text).toContain('Always answer in Spanish.');
    expect(response.context[0].text).toContain('Retry after a transient fault.');
    const store = new SqliteAgentContextApplicationStore(
      path.join(home, '.comet/plugins/storage/context-applications.sqlite'),
    );
    expect((await store.list()).map((item) => item.applicationId).sort()).toEqual(
      response.context[0].applications
        .map((item: { applicationId: string }) => item.applicationId)
        .sort(),
    );
    expect(result.stderr).toMatch(/10-second deadline/);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}, 30_000);

test('accepts a knowledge response after ten seconds within the configured task timeout', async () => {
  const { home, project } = await fixture('slow-knowledge');
  await fs.mkdir(path.join(project, '.comet'), { recursive: true });
  let searches = 0;
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const envelope = JSON.parse(body);
    const kind = envelope.input.kind;
    if (kind === 'search') {
      searches++;
      await new Promise((resolve) => setTimeout(resolve, 10_500));
    }
    res.end(
      JSON.stringify({
        schema: envelope.schema,
        operation: envelope.operation,
        projectId: envelope.projectId,
        result: { kind, hits: [], records: [], results: [], truncated: false, diagnostics: [] },
      }),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const port = (server.address() as { port: number }).port;
    await fs.writeFile(
      path.join(project, '.comet/config.yaml'),
      `schema: comet.project.v1\ndefault_workflow: native\nnative:\n  artifact_root: docs\ntask_context:\n  timeout_ms: 16000\nknowledge:\n  provider: remote\n  remote:\n    endpoint: http://127.0.0.1:${port}\n    timeout_ms: 20000\n`,
    );
    const result = await explicitTask(home, project, 'Find slow knowledge');
    expect(searches).toBe(1);
    expect(JSON.parse(result.stdout)).toEqual({ context: [] });
    expect(result.stderr).not.toMatch(/canceled|incomplete|unavailable/i);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}, 30_000);

test('an unresponsive memory provider is canceled without blocking a new task or requiring retry', async () => {
  const { home, project } = await fixture('unavailable');
  await fs.mkdir(path.join(project, '.comet'), { recursive: true });
  await fs.writeFile(
    path.join(project, '.comet/config.yaml'),
    'schema: comet.project.v1\ndefault_workflow: native\nnative:\n  artifact_root: docs\ntask_context:\n  timeout_ms: 10000\n',
  );
  let requests = 0;
  const server = createServer(() => {
    requests += 1;
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  await fs.writeFile(
    path.join(home, '.comet/config.yaml'),
    `personal_memory:\n  provider: remote\n  remote:\n    endpoint: http://127.0.0.1:${port}\n    timeout_ms: 120000\n`,
  );
  try {
    const result = await run(home, project);
    expect(requests).toBeGreaterThan(0);
    expect(JSON.parse(result.stdout)).toMatchObject({
      context: [],
      retrieval: { status: 'incomplete', timeoutMs: 10000 },
    });
    expect(result.stderr).toMatch(/canceled/i);
    expect(result.stderr).toMatch(/continue/i);
    await expect
      .poll(
        () =>
          new Promise<number>((resolve, reject) =>
            server.getConnections((error, count) => (error ? reject(error) : resolve(count))),
          ),
        { timeout: 2_000 },
      )
      .toBe(0);
    await fs.unlink(path.join(home, '.comet/config.yaml'));
    const recovered = await run(home, project);
    expect(JSON.parse(recovered.stdout)).toEqual({ context: [] });
    expect(recovered.stderr).not.toMatch(/canceled|unavailable/i);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  // Cancellation and recovery each launch a CLI with its own 18-second harness limit.
}, 45_000);

test('captures all implicit checkpoints without contacting the personal provider', async () => {
  const { home, project } = await fixture('checkpoint-unavailable');
  let requests = 0;
  const server = createServer(() => {
    requests++;
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  await fs.writeFile(
    path.join(home, '.comet/config.yaml'),
    `personal_memory:\n  provider: remote\n  remote:\n    endpoint: http://127.0.0.1:${port}\n    timeout_ms: 120000\n`,
  );
  await build({
    entryPoints: ['app/commands/comet-task-context.ts'],
    outfile: path.join(root, 'checkpoint-helper.mjs'),
    bundle: true,
    platform: 'node',
    format: 'esm',
  });
  await fs.writeFile(
    path.join(root, 'checkpoint-runner.mjs'),
    `
    import { recordCometTaskWorkflowResults } from './checkpoint-helper.mjs';
    const started = performance.now();
    const results = await recordCometTaskWorkflowResults(['native', 'classic', 'native'].map((workflow, i) => ({
      projectRoot: process.argv[2], workflow, changeId: 'checkpoint-' + i, command: 'check', success: true
    })));
    console.log(JSON.stringify({ results, elapsed: performance.now() - started }));
  `,
  );
  try {
    const result = await execFileAsync(
      process.execPath,
      [path.join(root, 'checkpoint-runner.mjs'), project],
      {
        env: fixtureEnvironment(home),
        timeout: 15_000,
        windowsHide: true,
      },
    );
    const response = JSON.parse(result.stdout);
    expect(response.results).toEqual([null, null, null]);
    expect(response.elapsed).toBeLessThan(9_000);
    expect(result.stderr).not.toContain('exceeded 5 seconds');
    expect(requests).toBe(0);
    const files = await fs.readdir(path.join(home, '.comet/plugins/storage'));
    const journalFile = files.find(
      (file) => file.startsWith('comet.agent-learning-project-') && file.endsWith('.json'),
    )!;
    const journal = JSON.parse(
      await fs.readFile(path.join(home, '.comet/plugins/storage', journalFile), 'utf8'),
    );
    expect(journal.events).toHaveLength(3);
    expect(
      journal.events.map((event: { context: { changeId: string } }) => event.context.changeId),
    ).toEqual(['checkpoint-0', 'checkpoint-1', 'checkpoint-2']);
    expect(
      Object.values(journal.reflections).every(
        (entry) => (entry as { status: string }).status === 'pending',
      ),
    ).toBe(true);
    await expect
      .poll(
        () =>
          new Promise<number>((resolve, reject) =>
            server.getConnections((error, count) => (error ? reject(error) : resolve(count))),
          ),
        { timeout: 2_000 },
      )
      .toBe(0);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}, 20_000);

test('implicit workflow checkpoints stay durable and pending without inline reflection', async () => {
  const { home, project } = await fixture('queued-checkpoint');
  const payload = {
    workflowResults: [
      {
        projectRoot: project,
        workflow: 'native',
        changeId: 'queued',
        command: 'next',
        success: true,
      },
    ],
  };
  const capture = () =>
    new Promise<string>((resolve, reject) => {
      const child = spawn(process.execPath, [path.join(root, 'comet-task-context-worker.js')], {
        env: fixtureEnvironment(home),
        windowsHide: true,
        timeout: 10_000,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      let output = '';
      let diagnostic = '';
      child.stdout.on('data', (chunk) => {
        output += chunk;
      });
      child.stderr.on('data', (chunk) => {
        diagnostic += chunk;
      });
      child.on('error', reject);
      child.on('close', (code) => (code === 0 ? resolve(output) : reject(new Error(diagnostic))));
      child.stdin.end(JSON.stringify(payload));
    });
  expect(JSON.parse(await capture())).toEqual([null]);
  expect(JSON.parse(await capture())).toEqual([null]);
  const storage = new JsonFilePluginStorageStore(path.join(home, '.comet/plugins/storage'));
  const journal = (await (
    await storage.open('comet.agent-learning', 'project', resolveStableProjectId(project))
  ).read()) as { events: unknown[]; reflections: Record<string, unknown> };
  expect(journal.events).toHaveLength(1);
  expect(Object.values(journal.reflections)).toEqual([
    { status: 'pending', attempts: 0, updatedAt: expect.any(String) },
  ]);
});

test('workflow learning resolves a canonical Git root once across both durable capture and full recording', async () => {
  const { home, project } = await fixture('learning-git-root');
  await execFileAsync('git', ['init', project]);
  const trace = path.join(home, 'git-trace.jsonl');
  const result = await new Promise<{ stdout: string; stderr: string }>((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(root, 'comet-task-context-worker.js')], {
      env: {
        ...fixtureEnvironment(home),
        GIT_TRACE2_EVENT: trace,
      },
      stdio: ['pipe', 'pipe', 'pipe'],
      timeout: 18_000,
      killSignal: 'SIGKILL',
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    child.on('error', reject);
    child.on('close', (code) =>
      code === 0
        ? resolve({ stdout, stderr })
        : reject(new Error(`worker exit ${code}: ${stderr}`)),
    );
    child.stdin.end(
      JSON.stringify({
        projectRoot: project,
        workflowResults: [
          {
            projectRoot: project,
            workflow: 'native',
            changeId: 'git-count',
            command: 'next',
            success: true,
          },
        ],
      }),
    );
  });
  expect(result.stderr).not.toContain('checkpoint is unavailable');
  expect(JSON.parse(result.stdout)).toHaveLength(1);
  const starts = (await fs.readFile(trace, 'utf8'))
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
    .filter((event) => event.event === 'start');
  expect(starts.filter((event) => event.argv.includes('--show-toplevel'))).toHaveLength(1);
});
