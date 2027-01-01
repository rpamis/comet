import { expect, it } from 'vitest';
import {
  createAgentTimeline,
  activeAgentPlan,
  prependAgentHistory,
  projectAgentEvents,
} from '../../../domains/dashboard/web/src/dashboard-agent-data.js';

it('keeps the plan in the transcript while an Agent permission is pending', () => {
  const plan = { turnId: 't', cursor: 8 };
  expect(activeAgentPlan(true, plan, 't', [{ id: 'p' }])).toBeUndefined();
  expect(activeAgentPlan(true, plan, 't', [])).toBe(plan);
  expect(activeAgentPlan(true, plan, 'other', [])).toBeUndefined();
});

it('discards a late history page after reopening the same Agent session', () => {
  const view = { sessionId: 's', older: [], hasMore: true };
  const reopened = { ...view, older: [] };
  const rows = [{ cursor: 1 }];
  expect(prependAgentHistory(reopened, view, rows, false)).toBe(reopened);
  expect(prependAgentHistory({ ...view, cursor: 23 }, view, rows, false)).toEqual({
    ...view,
    older: rows,
    cursor: 23,
    hasMore: false,
  });
});

it('clears stale usage after reported compaction until the next measurement', () => {
  const timeline = createAgentTimeline();
  timeline.add({
    cursor: 1,
    turnId: 't',
    data: { type: 'usage', contextTokens: 900, contextWindow: 1000 },
  });
  timeline.add({ cursor: 2, turnId: 't', data: { type: 'context-compacted' } });
  expect(timeline.snapshot().usage).toBeUndefined();
  expect(timeline.snapshot().rows).toMatchObject([{ type: 'context-compacted' }]);
  timeline.add({ cursor: 3, turnId: 't', data: { type: 'usage', contextTokens: 120 } });
  expect(timeline.snapshot().usage).toMatchObject({ contextTokens: 120 });
});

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

it('keeps the same row for replayed cursors and never infers success from a missing tool result', () => {
  const timeline = createAgentTimeline();
  const user = { cursor: 1, turnId: 'turn', data: { type: 'user-message', text: 'request' } };
  timeline.add(user);
  const row = timeline.snapshot().rows[0];
  timeline.add(user);
  timeline.add({
    cursor: 2,
    turnId: 'turn',
    data: { type: 'tool', toolId: 'edit', status: 'running', pending: true },
  });
  timeline.add({ cursor: 3, turnId: 'turn', data: { type: 'terminal', status: 'completed' } });
  const { rows } = timeline.snapshot();
  expect(rows).toHaveLength(3);
  expect(rows[0]).toBe(row);
  expect(rows[1].tools[0]).toMatchObject({ status: 'unknown', pending: false });
});

it('preserves message boundaries around tools and updates the original activity in place', () => {
  const msg = (text: string) => ({ type: 'message', messageId: 'acp-message', text });
  const events = [
    msg('先'),
    msg('读'),
    { type: 'tool', toolId: 'x', status: 'running', title: 'read' },
    msg('再改'),
    { type: 'tool', toolId: 'x', status: 'completed' },
    { type: 'tool', toolId: 'y', title: 'write', status: 'completed' },
    msg('完成'),
  ].map((data, cursor) => ({ data, cursor, turnId: 'a' }));
  const rows = projectAgentEvents(events, { chronological: true });
  expect(rows.map((row) => row.text ?? row.type)).toEqual([
    '先读',
    'tool',
    '再改',
    'activity',
    '完成',
  ]);
  expect(rows[1].tools).toMatchObject([
    { title: 'read', status: 'completed' },
    { title: 'write', status: 'completed' },
  ]);
});
