import { readDraft, writeDraft } from '../../../domains/dashboard/web/src/agent-compose.js';
import { expect, it } from 'vitest';
import {
  readAgentModel,
  saveAgentModel,
} from '../../../domains/dashboard/web/src/dashboard-agent-data.js';

it('remembers the last model or CLI default separately for each project and connection', () => {
  const entries = new Map<string, string>();
  const storage = {
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => entries.set(key, value),
  };
  const pro = { id: 'example-pro', label: 'Pro' };
  const fast = { id: 'example-fast', label: 'Fast' };
  saveAgentModel('/projects/a/agent', 'codex', pro, storage);
  expect(readAgentModel('/projects/b/agent', 'codex', storage)).toBeUndefined();
  expect(readAgentModel('/projects/a/agent', 'other', storage)).toBeUndefined();
  saveAgentModel('/projects/b/agent', 'codex', fast, storage);
  expect(readAgentModel('/projects/a/agent', 'codex', storage)).toEqual(pro);
  saveAgentModel('/projects/a/agent', 'codex', { id: '', label: '' }, storage);
  expect(readAgentModel('/projects/a/agent', 'codex', storage)?.id).toBe('');
  expect(readAgentModel('/projects/b/agent', 'codex', storage)).toEqual(fast);
});

it('keeps model selection usable with blocked or malformed browser storage', () => {
  const blocked = () => {
    throw new Error('storage unavailable');
  };
  expect(readAgentModel('project', 'codex', { getItem: blocked })).toBeUndefined();
  expect(readAgentModel('project', 'codex', { getItem: () => '{' })).toBeUndefined();
  expect(() =>
    saveAgentModel('project', 'codex', { id: 'fast', label: 'Fast' }, { setItem: blocked }),
  ).not.toThrow();
});

it('restores unsent chat drafts independently by project and session', () => {
  const entries = new Map<string, string>();
  const storage = {
    getItem: (key: string) => entries.get(key),
    setItem: (key: string, value: string) => entries.set(key, value),
    removeItem: (key: string) => entries.delete(key),
  };
  const draft = { text: '保留追问草稿', files: [{ name: 'file.ts', text: 'hello' }], queue: [] };
  writeDraft(storage, 'project', 'session', draft);
  writeDraft(storage, 'project', null, { ...draft, text: '新会话独立草稿' });
  expect(readDraft(storage, 'project', 'session')).toEqual(draft);
  expect(readDraft(storage, 'project', 'other').text).toBe('');
  expect(readDraft(storage, 'other', 'session').text).toBe('');
  writeDraft(storage, 'project', 'session', null);
  expect(readDraft(storage, 'project', 'session').text).toBe('');
  expect(readDraft(storage, 'project', null).text).toBe('新会话独立草稿');
});
