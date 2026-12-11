import http from 'node:http';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startDashboardServer } from '../../../domains/dashboard/server.js';
import { createRuntime } from '../../../domains/engine/runtime.js';
import { inspectNativeSdkRun } from '../../../domains/comet-native/native-runtime-ownership.js';
import { prepareDashboardAgentNativeWait } from '../../helpers/dashboard-agent-native-wait-fixture.js';
import { loadWorkflowApplication } from '../../../domains/workflow-application/index.js';
import {
  defaultProjectConfig,
  writeProjectConfig,
} from '../../../domains/comet-native/native-config.js';
import { completeFixtureAction } from '../../helpers/dashboard-application-fixture.js';
import type { AgentTransport } from '../../../domains/comet-agent/index.js';

describe('Dashboard Agent interactions', () => {
  let root: string;
  let project: string;
  let server: Awaited<ReturnType<typeof startDashboardServer>>;
  let base: string;
  let agent: string;
  let sends: string[];
  let platformReplies: string[];

  async function request(url: string, input?: unknown) {
    return new Promise<{ status: number; body: any }>((resolve, reject) => {
      const req = http.request(
        base + url,
        input === undefined
          ? {}
          : {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
            },
        async (res) => {
          let data = '';
          for await (const chunk of res) data += chunk;
          resolve({ status: res.statusCode!, body: JSON.parse(data) });
        },
      );
      req.on('error', reject);
      req.end(input === undefined ? undefined : JSON.stringify(input));
    });
  }

  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'comet-agent-interactions-'));
    project = path.join(root, 'project');
    await mkdir(project);
    vi.stubEnv('COMET_DATA_DIR', path.join(root, 'data'));
    vi.spyOn(os, 'homedir').mockReturnValue(path.join(root, 'home'));
    await writeProjectConfig(project, defaultProjectConfig('docs'));
    sends = [];
    platformReplies = [];
  });

  afterEach(async () => {
    await server?.close();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    await rm(root, { recursive: true, force: true });
  });

  async function start(usingFixture = true) {
    const transport: AgentTransport = {
      executionScopes: ['read-only'],
      async send(context, message, emit) {
        sends.push(message);
        emit({
          type: 'references',
          platformSessionId: 'original-thread',
          platformTurnId: 'original-turn',
        });
        await new Promise<void>((resolve) =>
          context.signal.addEventListener('abort', () => resolve(), { once: true }),
        );
      },
      async reply(_context, id) {
        platformReplies.push(id);
      },
    };
    server = await startDashboardServer({
      projectPath: project,
      port: 0,
      webRoot: project,
      agent: {
        dataDir: path.join(root, 'agent'),
        connections: usingFixture
          ? {
              list: () => [
                {
                  id: 'fixture',
                  platformId: 'codex',
                  adapterId: 'fixture',
                  label: 'Fixture',
                  executionScopes: ['read-only'],
                },
              ],
              resolveTransport: () => transport,
            }
          : undefined,
      },
    });
    base = 'http://127.0.0.1:' + server.port;
    const { body } = await request('/api/dashboard/projects');
    agent = '/api/dashboard/projects/' + encodeURIComponent(body.currentProjectId) + '/agent';
  }

  async function chat(submissionId?: string) {
    await request('/api/dashboard/agent', { enabled: true });
    const { body } = await request(agent);
    const input = {
      workspaceId: body.workspaces[0].id,
      connectionId: 'fixture',
      executionScope: 'read-only',
      text: 'ordinary chat',
      submissionId,
    };
    const sent = await request(agent + '/send', input);
    expect(sent.status).toBe(202);
    return { input, ...sent.body };
  }

  async function workflow() {
    const packageRoot = path.join(root, 'fixed-app');
    await mkdir(packageRoot);
    const file = path.join(packageRoot, 'application.json');
    const definition = {
      id: 'review-draft',
      version: '1',
      entry: 'draft',
      steps: {
        draft: { type: 'handoff', ref: 'draft' },
        observe: { type: 'handoff', ref: 'observe' },
        approve: { type: 'ask_user', proposalFrom: 'draft', choices: ['approved', 'rejected'] },
      },
      transitions: [
        { from: 'draft', to: 'approve' },
        { from: 'draft', to: 'observe' },
      ],
    };
    await Promise.all([
      writeFile(
        file,
        JSON.stringify({
          schema: 'comet.workflow.application.v1',
          id: 'review-app',
          version: '1.0.0',
          base: 'standalone',
          runtimeVersion: '0.5.0',
          entrySkill: 'SKILL.md',
          module: 'application.mjs',
          skills: [],
          bindings: [],
        }),
      ),
      writeFile(path.join(packageRoot, 'SKILL.md'), '# Review draft\n'),
      writeFile(
        path.join(packageRoot, 'application.mjs'),
        'export function createApplication() { return ' +
          JSON.stringify({ workflows: [definition] }) +
          '; }',
      ),
    ]);
    const { implementation, store } = await loadWorkflowApplication({ file, projectRoot: project });
    const runtime = createRuntime({ ...implementation, store });
    return { runtime, definition };
  }

  it('lists the real platform catalog from the Dashboard server without enabling Agent', async () => {
    await start(false);
    const { body: settings } = await request('/api/dashboard/agent');
    expect(settings.enabled).toBe(false);
    const { status, body } = await request(agent + '/platforms');
    expect(status).toBe(200);
    expect(body.platforms).toHaveLength(39);
    expect(
      body.platforms.find((item: { platformId: string }) => item.platformId === 'codex'),
    ).toMatchObject({ adapterId: 'codex-app-server' });
  });

  it('returns a previous send receipt after restart without relaunching the platform', async () => {
    await start();
    const { input, sessionId, turnId } = await chat('original-send');
    await server.close();
    await start();
    const repeated = await request(agent + '/send', input);
    expect(repeated).toEqual({ status: 202, body: { sessionId, turnId } });
    expect(sends).toEqual(['ordinary chat']);
    const { body } = await request(agent);
    expect(body.sessions[0].turn.status).toBe('unknown');
    expect((await request(agent + '/send', { ...input, text: 'changed' })).status).toBe(409);
  });

  it('routes an explicit decision only to the linked original Runtime Wait and reads its receipt on duplicate', async () => {
    const { runtime, definition } = await workflow();
    await start();
    const { sessionId, turnId } = await chat();
    const target = agent + '/sessions/' + sessionId;
    expect((await request(target + '/workflow')).body.workflow).toBeNull();
    const run = await completeFixtureAction(
      runtime,
      await runtime.start({ runId: 'review-original', workflow: definition, input: {} }),
      'draft',
      { summary: 'Approve this exact draft', token: 'hidden' },
    );
    const other = await completeFixtureAction(
      runtime,
      await runtime.start({ runId: 'review-other', workflow: definition, input: {} }),
      'draft',
      { summary: 'A separate draft' },
    );
    const link = await request(target + '/workflow', {
      workflow: 'application',
      applicationId: 'review-app',
      runId: run.runId,
    });
    expect(link.status).toBe(200);
    const wait = run.waits[0]!;
    const decision = {
      waitId: wait.id,
      proposalHash: wait.proposalHash,
      revision: run.revision,
      choice: 'approved',
    };
    expect(link.body.waits[0]).toMatchObject({
      id: wait.id,
      proposal: { outputs: { draft: { summary: 'Approve this exact draft' } } },
      choices: ['approved', 'rejected'],
    });
    expect(JSON.stringify(link.body)).not.toContain('hidden');
    expect(
      (await request(target + '/reply', { turnId, requestId: wait.id, answer: 'approved' })).status,
    ).toBe(400);
    expect(
      (await request(target + '/decision', { ...decision, waitId: other.waits[0]!.id })).status,
    ).toBe(409);
    expect(
      (await request(target + '/decision', { ...decision, revision: run.revision - 1 })).status,
    ).toBe(409);
    expect((await request(target + '/decision', decision)).status).toBe(200);
    const accepted = await runtime.inspect(run.runId);
    expect(accepted.waits[0]!.decision?.choice).toBe('approved');
    expect((await runtime.inspect(other.runId)).waits[0]!.status).toBe('pending');
    expect(platformReplies).toEqual([]);
    await server.close();
    await start();
    const restored = await request(agent + '/sessions/' + sessionId + '/decision', decision);
    expect(restored.status).toBe(200);
    expect(restored.body.waits[0].decision).toEqual({ choice: 'approved' });
    expect(await runtime.inspect(run.runId)).toEqual(accepted);
  });

  it('records the original built-in Native Shape decision without claiming Build', async () => {
    const { runId: name, run: before, wait } = await prepareDashboardAgentNativeWait(project);
    expect(wait.status).toBe('pending');

    await start();
    const { sessionId } = await chat();
    const target = agent + '/sessions/' + sessionId;
    expect((await request(target + '/workflow', { workflow: 'native', runId: name })).status).toBe(
      200,
    );
    const result = await request(target + '/decision', {
      waitId: wait.id,
      proposalHash: wait.proposalHash,
      revision: before.revision,
      choice: 'approved',
    });
    expect(result.status, JSON.stringify(result.body)).toBe(200);
    const after = (await inspectNativeSdkRun(project, name, { readOnly: true })).run;
    expect(after.waits.find(({ id }) => id === wait.id)?.decision?.choice).toBe('approved');
    expect(
      after.actions.filter(({ status }) => status === 'running' || status === 'unknown'),
    ).toEqual([]);
    expect(platformReplies).toEqual([]);
  });

  it('lets a linked Run be observed while its original Action is claimed elsewhere', async () => {
    const { runtime, definition } = await workflow();
    await start();
    const { sessionId } = await chat();
    const target = agent + '/sessions/' + sessionId;
    let run = await completeFixtureAction(
      runtime,
      await runtime.start({ runId: 'busy-run', workflow: definition, input: {} }),
      'draft',
      'review me',
    );
    const action = run.actions.find(({ stepId }) => stepId === 'observe')!;
    run = await runtime.claim({
      runId: run.runId,
      actionId: action.id,
      attempt: action.attempt,
      inputHash: action.inputHash,
      executorId: 'external-worker',
    });
    const linked = await request(target + '/workflow', {
      workflow: 'application',
      applicationId: 'review-app',
      runId: run.runId,
    });
    expect(linked.body.observeOnly).toBe(true);
    expect(
      (
        await request(target + '/decision', {
          waitId: run.waits[0]!.id,
          proposalHash: run.waits[0]!.proposalHash,
          revision: run.revision,
          choice: 'approved',
        })
      ).status,
    ).toBe(409);
    expect(await runtime.inspect(run.runId)).toEqual(run);
  });
});
