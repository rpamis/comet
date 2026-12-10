import { fileURLToPath } from 'node:url';
import type {
  CometPluginContextContribution,
  CometPluginContextRequest,
} from '../../domains/comet-plugin/comet.js';
import {
  ExternalCommandError,
  runExternalCommandAsync,
} from '../../platform/process/external-command.js';
import type { CometWorkflowResult } from '../../domains/comet-entry/workflow-learning-receipt.js';

export interface TaskContextDiagnostic {
  readonly status: 'incomplete' | 'unavailable';
  readonly timeoutMs?: number;
  readonly sources?: readonly string[];
}

export async function collectExplicitTaskContext(
  projectRoot: string,
  request: CometPluginContextRequest,
  trace?: { workflow: 'native' | 'classic'; change: string },
) {
  const started = Date.now();
  let timeoutMs;
  try {
    const [{ readWorkflowProjectConfig }, { DEFAULT_TASK_CONTEXT_TIMEOUT_MS }] = await Promise.all([
      import('../../domains/workflow-contract/project-config-reader.js'),
      import('../../domains/workflow-contract/project-config.js'),
    ]);
    const { resolveProjectWorktreeRootAsync } =
      await import('../../platform/paths/project-worktree-root.js');
    const config = await readWorkflowProjectConfig(
      await resolveProjectWorktreeRootAsync(projectRoot, 750),
    );
    timeoutMs = config?.task_context?.timeout_ms ?? DEFAULT_TASK_CONTEXT_TIMEOUT_MS;
  } catch (error) {
    process.stderr.write(
      `Task context configuration is unavailable: ${(error as Error).message}\n`,
    );
    return { context: [], diagnostic: { status: 'unavailable' as const } };
  }
  return collectCometTaskContextResult(projectRoot, request, trace, {
    timeoutMs,
    deadline: started + timeoutMs,
  });
}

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
          import('../../domains/comet-entry/workflow-learning-receipt.js')
            .then(({ areCometWorkflowResultsProcessed }) =>
              areCometWorkflowResultsProcessed(workflowResults, controller.signal),
            )
            .catch(() => false),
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
  options: { timeoutMs: number; deadline?: number } = { timeoutMs: 10_000 },
): Promise<{
  status: 'available' | 'unavailable';
  diagnostic?: TaskContextDiagnostic;
  context: readonly CometPluginContextContribution[];
}> {
  try {
    const received: Buffer[] = [];
    const output = await runExternalCommandAsync(
      process.execPath,
      [fileURLToPath(new URL('./comet-task-context-worker.js', import.meta.url))],
      {
        input: JSON.stringify({
          projectRoot,
          request,
          ...(trace ? { trace } : {}),
          ...(options.deadline === undefined ? {} : { candidateDeadline: options.deadline - 750 }),
        }),
        timeoutMs:
          options.deadline === undefined
            ? options.timeoutMs
            : Math.max(1, options.deadline - Date.now()),
        ...(options.deadline !== undefined
          ? { onStdout: (chunk: Buffer) => received.push(chunk) }
          : {}),
        maxBufferBytes: 1024 * 1024,
        onStderr: (chunk) => {
          process.stderr.write(chunk);
        },
      },
    ).catch((error) => {
      if (!received.length) throw error;
      const response = Buffer.concat(received).toString('utf8');
      // A flushed selection remains deliverable if the worker stops while recording usage.
      try {
        JSON.parse(response);
      } catch {
        throw error;
      }
      process.stderr.write('Task context was retrieved, but delivery recording was interrupted.\n');
      return response;
    });
    const context: unknown = JSON.parse(output);
    if (
      options.deadline !== undefined &&
      context &&
      typeof context === 'object' &&
      'context' in context &&
      Array.isArray(context.context) &&
      'incompleteSources' in context &&
      Array.isArray(context.incompleteSources) &&
      context.incompleteSources.every((source) => typeof source === 'string')
    ) {
      process.stderr.write(
        'timedOut' in context && context.timedOut
          ? `Task context retrieval was incomplete. Unfinished sources (${context.incompleteSources.join(', ')}) were canceled within the ${options.timeoutMs / 1000}-second deadline. Continue with available context.\n`
          : `Task context retrieval was incomplete for ${context.incompleteSources.join(', ')}. Continue with available context.\n`,
      );
      return {
        status: 'available',
        context: context.context,
        diagnostic: {
          status: 'incomplete',
          timeoutMs: options.timeoutMs,
          sources: context.incompleteSources,
        },
      };
    }
    if (!Array.isArray(context)) throw new Error('Invalid task context response');
    return { status: 'available', context };
  } catch (error) {
    process.stderr.write(
      error instanceof ExternalCommandError && error.timedOut
        ? `Task context retrieval exceeded ${options.timeoutMs / 1000} seconds and was canceled. Continue project exploration without recalled context; do not retry this lookup for the same task.\n`
        : 'Task context retrieval is unavailable. Continue project exploration without recalled context; do not retry this lookup for the same task.\n',
    );
    return {
      status: 'unavailable',
      context: [],
      ...(options.deadline !== undefined
        ? { diagnostic: { status: 'unavailable' as const, timeoutMs: options.timeoutMs } }
        : {}),
    };
  }
}
