import { expect, it } from 'vitest';
import { projectAgentEvents } from '../../../domains/dashboard/web/src/dashboard-agent-data.js';

it('folds tool activity once per turn without swallowing messages or mixing tool results', () => {
  const tool = { type: 'tool', title: 'Command', status: 'running', toolId: 'a' };
  const events = [
    { turnId: 'first', data: { ...tool, detail: 'one' } },
    { turnId: 'first', data: { type: 'message', messageId: 'm', text: 'Checking' } },
    { turnId: 'first', data: { ...tool, toolId: 'b', status: 'failed' } },
    { turnId: 'first', data: { ...tool, status: 'completed', detail: 'done' } },
    { turnId: 'first', data: { type: 'message', messageId: 'm', text: ' changes' } },
    { turnId: 'second', data: tool },
  ].map((event, cursor) => ({ ...event, cursor }));
  expect(projectAgentEvents(events)).toMatchObject([
    {
      type: 'tool',
      cursor: 0,
      tools: [
        { toolId: 'a', status: 'completed', initialDetail: 'one', detail: 'done' },
        { toolId: 'b', status: 'failed' },
      ],
    },
    { type: 'message', text: 'Checking changes' },
    { type: 'tool', cursor: 5, tools: [{ toolId: 'a', status: 'running' }] },
  ]);
});
