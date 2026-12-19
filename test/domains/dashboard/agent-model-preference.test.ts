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
