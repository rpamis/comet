import { fileURLToPath } from 'node:url';
import type {
  CometPluginContextContribution,
  CometPluginContextRequest,
} from '../../domains/comet-plugin/comet.js';
import {
  ExternalCommandError,
  runExternalCommandAsync,
} from '../../platform/process/external-command.js';
import {
  areCometWorkflowResultsProcessed,
  type CometWorkflowResult,
} from '../../domains/comet-entry/workflow-learning-receipt.js';

type WorkflowResult = CometWorkflowResult;
type WorkflowLearningStatus = undefined;

/** One process deadline covers the whole checkpoint batch, including Provider I/O. */
export async function recordCometTaskWorkflowResults(
  workflowResults: readonly WorkflowResult[],
  options: { readonly reuseProcessed?: boolean } = {},
): Promise<readonly WorkflowLearningStatus[]> {
  if (workflowResults.length === 0) return [];
  const started = performance.now();
  try {
    if (
      options.reuseProcessed &&
      workflowResults.every((result) => result.command === 'next' && !result.captureOnly)
    ) {
      const controller = new AbortController();
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const processed = await Promise.race([
          areCometWorkflowResultsProcessed(workflowResults, controller.signal).catch(() => false),
          new Promise<false>((resolve) => {
            timer = setTimeout(() => {
              controller.abort();
              resolve(false);
            }, 100);
          }),
        ]);
        if (processed) return workflowResults.map(() => undefined);
      } finally {
        clearTimeout(timer);
        controller.abort();
      }
    }
    const output = await runExternalCommandAsync(
      process.execPath,
      [fileURLToPath(new URL('./comet-task-context-worker.js', import.meta.url))],
      {
        input: JSON.stringify({ workflowResults }),
        timeoutMs: Math.max(1, Math.ceil(5_000 - (performance.now() - started))),
        maxBufferBytes: 1024 * 1024,
        onStderr: (chunk) => process.stderr.write(chunk),
      },
    );
    const results: unknown = JSON.parse(output);
    if (!Array.isArray(results) || results.length !== workflowResults.length)
      throw new Error('Invalid workflow learning response');
    return results.map((result) => result ?? undefined);
  } catch (error) {
    process.stderr.write(
      error instanceof ExternalCommandError && error.timedOut
        ? 'Workflow learning exceeded 5 seconds and was canceled. The workflow result is unchanged; captured events remain in the Experience Journal.\n'
        : 'Workflow learning is unavailable. The workflow result is unchanged; the Experience Journal may be unavailable.\n',
    );
    return [];
  }
}

export async function recordCometTaskWorkflowResult(
  result: WorkflowResult,
): Promise<WorkflowLearningStatus> {
  return (await recordCometTaskWorkflowResults([result]))[0];
}

/** Isolate advisory retrieval so its deadline also stops pending I/O and child processes. */
export async function collectCometTaskContext(
  projectRoot: string,
  request: CometPluginContextRequest,
  trace?: { workflow: 'native' | 'classic'; change: string },
): Promise<readonly CometPluginContextContribution[]> {
  return (await collectCometTaskContextResult(projectRoot, request, trace)).context;
}

/** 返回可用性，避免把检索失败解释为已成功交付空上下文。 */
export async function collectCometTaskContextResult(
  projectRoot: string,
  request: CometPluginContextRequest,
  trace?: { workflow: 'native' | 'classic'; change: string },
  options: { timeoutMs: number } = { timeoutMs: 10_000 },
): Promise<{
  status: 'available' | 'unavailable';
  context: readonly CometPluginContextContribution[];
}> {
  try {
    const output = await runExternalCommandAsync(
      process.execPath,
      [fileURLToPath(new URL('./comet-task-context-worker.js', import.meta.url))],
      {
        input: JSON.stringify({ projectRoot, request, ...(trace ? { trace } : {}) }),
        timeoutMs: options.timeoutMs,
        maxBufferBytes: 1024 * 1024,
        onStderr: (chunk) => {
          process.stderr.write(chunk);
        },
      },
    );
    const context: unknown = JSON.parse(output);
    if (!Array.isArray(context)) throw new Error('Invalid task context response');
    return { status: 'available', context };
  } catch (error) {
    process.stderr.write(
      error instanceof ExternalCommandError && error.timedOut
        ? `Task context retrieval exceeded ${options.timeoutMs / 1000} seconds and was canceled. Continue project exploration without recalled context; do not retry this lookup for the same task.\n`
        : 'Task context retrieval is unavailable. Continue project exploration without recalled context; do not retry this lookup for the same task.\n',
    );
    return { status: 'unavailable', context: [] };
  }
}
