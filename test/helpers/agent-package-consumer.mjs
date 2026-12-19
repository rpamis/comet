import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, realpath } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import path from 'node:path';

for (const method of [
  'spawn',
  'spawnSync',
  'exec',
  'execSync',
  'execFile',
  'execFileSync',
  'fork',
]) {
  childProcess[method] = () => assert.fail('Loading or using the Agent plugin started a process');
}
syncBuiltinESMExports();

await import('@rpamis/comet/runtime');
await import('@rpamis/comet/plugins');
await import('@rpamis/comet/plugins/comet');
const { createAgentPlugin } = await import('@rpamis/comet/plugins/agent');

const root = await realpath(process.argv[2]);
const projectRoot = path.join(root, 'chat-project');
const worktreeRoot = path.join(root, 'chat-worktree');
const cwd = path.join(worktreeRoot, 'packages');
await mkdir(projectRoot);
await mkdir(cwd, { recursive: true });

const dataDir = path.join(root, 'chat-data');
const original = { id: 'original', platformId: 'codex', adapterId: 'fixture' };
const alternate = { id: 'alternate', platformId: 'claude', adapterId: 'fixture' };
let sends = 0;
let resolutions = 0;
const serviceOptions = {
  dataDir,
  authorize: (_operation, binding) =>
    binding.projectRoot === projectRoot &&
    binding.worktreeRoot === worktreeRoot &&
    binding.cwd === cwd &&
    binding.executionScope === 'read-only',
  resolveTransport(connection) {
    resolutions += 1;
    assert.deepEqual(connection, original);
    return {
      executionScopes: ['read-only'],
      supportsFollowUp: true,
      async send(context, text, emit) {
        assert.equal(context.binding.cwd, cwd);
        assert.equal(context.binding.executionScope, 'read-only');
        sends += 1;
        emit({ type: 'references', platformSessionId: 'stable-session' });
        emit({ type: 'message', messageId: 'message', text: 'Adapter reply to ' + text });
        emit({ type: 'terminal', status: 'completed' });
      },
    };
  },
};
const service = createAgentPlugin(serviceOptions);
assert.deepEqual(service.getSettings(), { enabled: false, defaultConnection: null });
assert.equal(existsSync(dataDir), false);
await assert.rejects(
  service.send({ projectRoot, worktreeRoot, cwd, executionScope: 'read-only', text: 'Disabled' }),
  { code: 'disabled' },
);
service.setEnabled(true);
service.setDefaultConnection(original);
await assert.rejects(
  service.send({
    projectRoot,
    worktreeRoot,
    cwd,
    executionScope: 'workspace-write',
    text: 'Unapproved write scope',
  }),
  { code: 'forbidden' },
);
assert.deepEqual(service.listSessions(), []);
assert.equal(resolutions, 0);

const { sessionId } = await service.send({
  projectRoot,
  worktreeRoot,
  cwd,
  executionScope: 'read-only',
  text: 'Installed package',
});
service.setDefaultConnection(alternate);
service.close();
assert.ok(existsSync(path.join(dataDir, 'agent.sqlite')));

const reopened = createAgentPlugin(serviceOptions);
try {
  assert.deepEqual(reopened.getSettings().defaultConnection, alternate);
  const session = reopened.getSession(sessionId);
  assert.deepEqual(session.binding, {
    projectRoot,
    worktreeRoot,
    cwd,
    executionScope: 'read-only',
    connection: original,
  });
  assert.deepEqual(
    reopened.readEvents(sessionId).map(({ data }) => data.type),
    ['user-message', 'message', 'terminal'],
  );
  assert.equal(reopened.readEvents(sessionId)[1].data.text, 'Adapter reply to Installed package');
  assert.equal(resolutions, 1);
  const events = [];
  const unsubscribe = reopened.subscribe(sessionId, session.cursor, (event) => events.push(event));
  const turn = await reopened.send({ sessionId, text: 'Follow up', submissionId: 'consumer-turn' });
  unsubscribe();
  assert.deepEqual(
    events.map(({ turnId }) => turnId),
    [turn.turnId, turn.turnId, turn.turnId],
  );
  assert.deepEqual(
    events.map(({ data }) => data.type),
    ['user-message', 'message', 'terminal'],
  );
  assert.equal(reopened.getSession(sessionId).turn.status, 'completed');
  assert.equal(sends, 2);
} finally {
  reopened.close();
}
