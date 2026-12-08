import path from 'node:path';
import { workflowResultEvent, type CometWorkflowResult } from './workflow-learning-receipt.js';
export { areCometWorkflowResultsProcessed } from './workflow-learning-receipt.js';
export type { CometWorkflowResult } from './workflow-learning-receipt.js';

import {
  createDefaultCometPluginBridge,
  type CometPluginContextContribution,
  type CometPluginContextRequest,
  type TaskContextBudget,
} from '../comet-plugin/comet.js';
import { type AgentContextExpansion } from '../agent-learning/index.js';
import { resolveStableProjectId } from '../../platform/paths/project-identity.js';

export async function collectCometPluginContext(
  projectRoot: string,
  request: CometPluginContextRequest,
  options: { lockTimeoutMs?: number; bestEffortContext?: boolean; budget?: TaskContextBudget } = {},
): Promise<readonly CometPluginContextContribution[]> {
  const bridge = await createBridge(projectRoot, {
    lockTimeoutMs: options.lockTimeoutMs ?? 750,
    ...(options.bestEffortContext === true ? { bestEffortContext: true } : {}),
  });
  const contributions = await bridge.collectContext(request, options.budget);
  for (const diagnostic of await bridge.diagnostics()) {
    if (diagnostic.pluginId !== 'comet.project-knowledge' || diagnostic.phase !== 'context')
      continue;
    process.stderr.write(`Project knowledge: ${diagnostic.message}\n`);
  }
  return contributions;
}

/**
 * Hook context is advisory.  Bound the whole bridge path so a held plugin,
 * memory, or provider lock can never delay a write Hook indefinitely.  The
 * in-flight operation is intentionally allowed to finish on its own; the
 * best-effort bridge performs no durable context writes or reflection replay.
 */
export async function collectCometHookContext(
  projectRoot: string,
  request: CometPluginContextRequest,
): Promise<readonly CometPluginContextContribution[]> {
  const task = collectCometPluginContext(projectRoot, request, {
    lockTimeoutMs: 750,
    bestEffortContext: true,
  });
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      resolve([]);
    }, 1_500);
    void task.then(
      (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

export async function expandCometPluginContext(
  projectRoot: string,
  id: string,
  request: CometPluginContextRequest,
): Promise<AgentContextExpansion | null> {
  const bridge = await createBridge(projectRoot, { lockTimeoutMs: 750 });
  return bridge.expandContext(id, request);
}

export async function recordCometWorkflowResult(options: CometWorkflowResult): Promise<void> {
  if (!options.changeId.trim()) return;
  try {
    const bridge = await createBridge(options.projectRoot, {
      lockTimeoutMs: 750,
    });
    const language = bridge.currentLanguage;
    const event = workflowResultEvent(options, bridge.currentProjectId, language);
    await bridge.pluginRuntime.enqueueEvents([event]);
    if (options.captureOnly) return undefined;
    await bridge.dispatchExperience(event);
  } catch {
    // Memory learning is optional and must never block a workflow checkpoint.
    process.stderr.write(
      'Workflow learning checkpoint is unavailable; the workflow result is unchanged.\n',
    );
    return undefined;
  }
}

async function createBridge(
  projectRoot: string,
  options: { lockTimeoutMs?: number; bestEffortContext?: boolean } = {},
) {
  const resolved = path.resolve(projectRoot);
  return createDefaultCometPluginBridge({
    projectRoot: resolved,
    projectId: resolveStableProjectId(resolved),
    // CLI and Hook invocations are short-lived processes. Complete the
    // durable Reflection before returning so learning is not lost at exit.
    scheduleLearning: (task) => task(),
    ...(options.lockTimeoutMs === undefined ? {} : { lockTimeoutMs: options.lockTimeoutMs }),
    ...(options.bestEffortContext === true ? { bestEffortContext: true } : {}),
  });
}
