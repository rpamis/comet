import { expect, it } from 'vitest';
import { createDemoAgentClient } from '../../../domains/dashboard/web/src/dashboard-agent-demo.js';
import { createLocalAgentConnections } from '../../../platform/agent/local-connections.js';

const settings = '/api/dashboard/agent';
const project = '/api/dashboard/projects/demo/agent';
const catalog = createLocalAgentConnections({ allowPlatformPermissions: true }).list();

it('offers Agent settings and simulated connections in each isolated demo', async () => {
  const { request, storage } = createDemoAgentClient(catalog);
  expect(await request(settings)).toMatchObject({
    enabled: true,
    demo: true,
    defaultConnection: { platformId: 'codex' },
  });
  expect((await request(project + '/platforms')).platforms).toHaveLength(39);
  expect(await request(project + '/query', { query: 'status', workspaceId: 'demo' })).toMatchObject(
    { demo: true, ok: true, output: expect.stringContaining('8/12') },
  );
  const { connection } = await request(project + '/platforms/inspect', { platformId: 'oh-my-pi' });
  expect(
    (await request(settings, { defaultConnectionId: connection.id })).defaultConnection.platformId,
  ).toBe('oh-my-pi');
  expect((await request(settings, { enabled: false })).enabled).toBe(false);
  expect((await request(settings + '?details=1')).enabled).toBe(false);
  storage.setItem('model', 'sample');
  const next = createDemoAgentClient(catalog);
  expect(next.storage.getItem('model')).toBeUndefined();
  expect(await next.request(settings)).toMatchObject({
    enabled: true,
    defaultConnection: { platformId: 'codex' },
  });
  await expect(request('/api/dashboard/projects/real/agent')).rejects.toThrow();
});

it('opens sample conversations and keeps new Agent chats and branch changes in the demo', async () => {
  const { request } = createDemoAgentClient(catalog);
  const { sessions, workspaces } = await request(project);
  expect(sessions).toHaveLength(2);
  const { sessionId } = await request(project + '/send', {
    submissionId: 'sample',
    connectionId: sessions[0].binding.connection.id,
    executionScope: 'read-only',
    text: 'New message',
  });
  const session = project + '/sessions/' + sessionId;
  expect((await request(session + '/archive', {})).archived).toBe(true);
  expect((await request(session + '/restore', {})).archived).toBe(false);
  await request(session + '/delete', { confirm: true });
  expect((await request(project)).sessions).toEqual(sessions);
  await request(project + '/branches/switch', { branch: 'main' });
  expect((await request(project)).workspaces[0].branch).toBe('main');
  expect((await createDemoAgentClient(catalog).request(project)).workspaces).toEqual(workspaces);
});
