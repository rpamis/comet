import {
  collectCometPluginContext,
  recordCometWorkflowResult,
} from '../../domains/comet-entry/plugin-context.js';
import { withProjectWorktreeRootScope } from '../../platform/paths/project-worktree-root.js';
import { withProjectIdentityScope } from '../../platform/paths/project-identity.js';
import { readStdinTextWithTimeoutAsync } from '../../platform/process/stdin-read.js';
import { observeRuntimeSpan } from '../../platform/process/runtime-trace.js';
import type {
  CometPluginContextRequest,
  CometPluginContextContribution,
} from '../../domains/comet-plugin/comet.js';
try {
  const input = await readStdinTextWithTimeoutAsync();
  if (!input.text) throw new Error('Task context input is unavailable');
  const { projectRoot, request, workflowResults, trace, candidateDeadline } = JSON.parse(
    input.text,
  ) as {
    projectRoot: string;
    candidateDeadline?: number;
    request: CometPluginContextRequest;
    workflowResults?: readonly Parameters<typeof recordCometWorkflowResult>[0][];
    trace?: { workflow: 'native' | 'classic'; change: string };
  };
  const incompleteSources = new Set<string>();
  let timedOut = false;
  const options =
    candidateDeadline === undefined
      ? {}
      : {
          budget: {
            deadline: candidateDeadline,
            deliver: (items: readonly CometPluginContextContribution[]) =>
              new Promise<void>((resolve, reject) => {
                const response = incompleteSources.size
                  ? { context: items, incompleteSources: [...incompleteSources], timedOut }
                  : items;
                process.stdout.write(JSON.stringify(response), (error) =>
                  error ? reject(error) : resolve(),
                );
              }),
            onIncomplete: (sources: readonly string[], expired: boolean) => {
              for (const source of sources) incompleteSources.add(source);
              timedOut ||= expired;
            },
          },
        };
  const context = await withProjectWorktreeRootScope(() =>
    withProjectIdentityScope(async () => {
      if (workflowResults !== undefined) {
        if (!Array.isArray(workflowResults) || workflowResults.length > 3)
          throw new Error('Expected at most three workflow checkpoints');
        for (const result of workflowResults)
          await recordCometWorkflowResult({ ...result, captureOnly: true });
        const results = [];
        for (const result of workflowResults)
          results.push(
            result.captureOnly || result.command !== 'task'
              ? null
              : await recordCometWorkflowResult(result),
          );
        return results;
      }
      return trace &&
        ['native', 'classic'].includes(trace.workflow) &&
        typeof trace.change === 'string' &&
        trace.change.length > 0 &&
        trace.change.length <= 240
        ? observeRuntimeSpan(
            {
              projectRoot: () => projectRoot,
              workflow: trace.workflow,
              change: trace.change,
              runId: trace.change,
              kind: 'retrieval',
              name: '任务上下文检索',
            },
            () => collectCometPluginContext(projectRoot, request, options),
          )
        : collectCometPluginContext(projectRoot, request, options);
    }),
  );
  // All context persistence has completed. Exit after flushing the response so
  // provider connection pools cannot keep this one-shot helper alive.
  if (candidateDeadline === undefined || workflowResults !== undefined) {
    process.stdout.write(JSON.stringify(context), () => process.exit(0));
  } else {
    process.exit(0);
  }
} catch {
  process.exitCode = 1;
}
