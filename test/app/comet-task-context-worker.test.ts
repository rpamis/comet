import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  collectCometPluginContext,
  recordCometWorkflowResult,
} from '../../domains/comet-entry/plugin-context.js';
import { readStdinTextWithTimeoutAsync } from '../../platform/process/stdin-read.js';
import { observeRuntimeSpan } from '../../platform/process/runtime-trace.js';
import type { CometPluginContextContribution } from '../../domains/comet-plugin/comet.js';

vi.mock('../../domains/comet-entry/plugin-context.js', () => ({
  collectCometPluginContext: vi.fn(),
  recordCometWorkflowResult: vi.fn(),
}));
vi.mock('../../platform/process/stdin-read.js', () => ({
  readStdinTextWithTimeoutAsync: vi.fn(),
}));
vi.mock('../../platform/process/runtime-trace.js', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  observeRuntimeSpan: vi.fn(async (_options, run) => run()),
}));

const context: CometPluginContextContribution[] = [
  {
    pluginId: 'comet.context-director',
    text: 'Keep the shipping label attached.',
    episodeId: 'shipping',
    manifest: [],
    applications: [],
  },
];
const readInput = vi.mocked(readStdinTextWithTimeoutAsync);
const collect = vi.mocked(collectCometPluginContext);
const record = vi.mocked(recordCometWorkflowResult);
let output: unknown[];
let previousExitCode: typeof process.exitCode;

beforeEach(() => {
  vi.resetModules();
  vi.resetAllMocks();
  output = [];
  previousExitCode = process.exitCode;
  vi.spyOn(process, 'exit').mockReturnValue(undefined as never);
  vi.spyOn(process.stdout, 'write').mockImplementation((data, callbackOrEncoding) => {
    output.push(JSON.parse(String(data)));
    if (typeof callbackOrEncoding === 'function') callbackOrEncoding();
    return true;
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  process.exitCode = previousExitCode;
});

it.each([true, false])(
  'flushes one response before finishing the provider call (incomplete: %s)',
  async (incomplete) => {
    const request = { task: 'Check the shipping rules' };
    const projectRoot = process.cwd();
    const candidateDeadline = 28_000;
    const trace = incomplete ? { workflow: 'native', change: 'shipping' } : undefined;
    readInput.mockResolvedValueOnce({
      text: JSON.stringify({ projectRoot, request, candidateDeadline, trace }),
    });
    const response = incomplete
      ? { context, incompleteSources: ['remote knowledge', 'personal memory'], timedOut: true }
      : context;
    collect.mockImplementationOnce(async (root, input, options) => {
      expect(root).toBe(projectRoot);
      expect(input).toEqual(request);
      const budget = options!.budget!;
      expect(budget.deadline).toBe(candidateDeadline);
      if (incomplete) {
        budget.onIncomplete(['remote knowledge'], true);
        budget.onIncomplete(['remote knowledge', 'personal memory'], false);
      }
      await budget.deliver!(context);
      expect(output).toEqual([response]);
      expect(process.exit).not.toHaveBeenCalled();
      return context;
    });

    await import('../../app/commands/comet-task-context-worker.js');
    expect(output).toEqual([response]);
    expect(process.exit).toHaveBeenCalledExactlyOnceWith(0);
    if (trace) {
      expect(observeRuntimeSpan).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ ...trace, runId: trace.change, kind: 'retrieval' }),
        expect.any(Function),
      );
    } else {
      expect(observeRuntimeSpan).not.toHaveBeenCalled();
    }
  },
);

it('captures all checkpoints before running task-specific learning', async () => {
  const result = {
    projectRoot: process.cwd(),
    workflow: 'native',
    changeId: 'shipping',
    success: true,
  };
  const next = { ...result, command: 'next' };
  const task = { ...result, command: 'task' };
  readInput.mockResolvedValueOnce({ text: JSON.stringify({ workflowResults: [next, task] }) });
  record.mockResolvedValue(undefined);

  await import('../../app/commands/comet-task-context-worker.js');
  expect(record.mock.calls).toEqual([
    [{ ...next, captureOnly: true }],
    [{ ...task, captureOnly: true }],
    [task],
  ]);
  expect(output).toEqual([[null, null]]);
  expect(process.exit).toHaveBeenCalledExactlyOnceWith(0);
});

it('reports a write failure without claiming the worker exited successfully', async () => {
  readInput.mockResolvedValueOnce({
    text: JSON.stringify({
      projectRoot: process.cwd(),
      request: { task: 'Check the shipping rules' },
      candidateDeadline: 28_000,
    }),
  });
  vi.mocked(process.stdout.write).mockImplementationOnce((_data, callbackOrEncoding) => {
    if (typeof callbackOrEncoding === 'function') callbackOrEncoding(new Error('broken pipe'));
    return false;
  });
  collect.mockImplementationOnce(async (_root, _request, options) => {
    await options!.budget!.deliver!(context);
    return context;
  });

  await import('../../app/commands/comet-task-context-worker.js');
  expect(output).toEqual([]);
  expect(process.exit).not.toHaveBeenCalled();
  expect(process.exitCode).toBe(1);
});
