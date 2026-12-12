import path from 'node:path';
import {
  collectExplicitTaskContext,
  type TaskContextDiagnostic,
  recordCometTaskWorkflowResult as recordCometWorkflowResult,
} from './comet-task-context.js';
import { withProjectIdentityScope } from '../../platform/paths/project-identity.js';

import type {
  collectCometPluginContext,
  expandCometPluginContext,
} from '../../domains/comet-entry/plugin-context.js';
import type { ProjectMemoryCompletionStatus } from '../../domains/project-knowledge/index.js';

export interface CometTaskCommandOptions {
  readonly sources?: boolean;
  readonly task?: string;
  readonly path?: string;
  readonly phase?: string;
  readonly operation?: string;
  readonly session?: string;
  readonly contextBudget?: string | number;
  readonly contextMode?: 'incremental' | 'snapshot';
  readonly expandContext?: string;
  readonly complete?: boolean;
  readonly workflow?: string;
  readonly change?: string;
  readonly json?: boolean;
}

export interface CometTaskCommandResult {
  readonly sources?: Awaited<
    ReturnType<typeof import('../../domains/comet-plugin/comet.js').readTaskSources>
  >;
  readonly retrieval?: TaskContextDiagnostic;
  readonly context: Awaited<ReturnType<typeof collectCometPluginContext>>;
  readonly expansion?: Awaited<ReturnType<typeof expandCometPluginContext>>;
  readonly projectMemory?: ProjectMemoryCompletionStatus;
}

/**
 * One host entry for ordinary Skill tasks. It keeps context selection and the
 * task-completion checkpoint on the same public bridge used by Native, Classic,
 * and Dashboard.
 */
export async function cometTaskCommand(
  targetPath = '.',
  options: CometTaskCommandOptions,
): Promise<CometTaskCommandResult> {
  return withProjectIdentityScope(() => runCometTaskCommand(targetPath, options));
}

async function runCometTaskCommand(
  targetPath: string,
  options: CometTaskCommandOptions,
): Promise<CometTaskCommandResult> {
  const projectRoot = path.resolve(targetPath);
  if (options.sources) {
    if (
      Object.entries(options).some(
        ([key, value]) =>
          key !== 'sources' && key !== 'json' && value !== undefined && value !== false,
      )
    )
      throw new Error('--sources accepts only a project directory and --json');
    const { readTaskSources } = await import('../../domains/comet-plugin/comet.js');
    const sources = await readTaskSources(projectRoot);
    const result = { context: [], sources };
    console.log(JSON.stringify(options.json ? result : sources, null, 2));
    return result;
  }
  if (options.complete) {
    if (
      [
        options.task,
        options.phase,
        options.operation,
        options.session,
        options.contextBudget,
        options.contextMode,
        options.expandContext,
      ].some((value) => value !== undefined)
    ) {
      throw new Error('--complete accepts only --workflow, --change, --path and --json');
    }
    requireText(options.workflow, '--workflow');
    requireText(options.change, '--change');
  }
  const request = {
    task: options.complete ? '' : requireText(options.task, '--task'),
    ...(options.path ? { path: options.path } : {}),
    ...(options.phase ? { phase: options.phase } : {}),
    ...(options.operation ? { operation: options.operation } : {}),
    ...(options.session ? { sessionId: options.session } : {}),
    ...(options.contextMode ? { contextMode: options.contextMode } : {}),
    ...(contextBudget(options.contextBudget) === undefined
      ? {}
      : { charBudget: contextBudget(options.contextBudget) }),
  };
  const expansion = options.expandContext
    ? await (
        await import('../../domains/comet-entry/plugin-context.js')
      ).expandCometPluginContext(projectRoot, options.expandContext, request)
    : undefined;
  if (options.expandContext && expansion === null) {
    throw new Error(`Unknown or unavailable context: ${options.expandContext}`);
  }
  const lookup =
    options.expandContext || options.complete
      ? undefined
      : (options.workflow === 'native' || options.workflow === 'classic') && options.change
        ? await collectExplicitTaskContext(projectRoot, request, {
            workflow: options.workflow,
            change: options.change,
          })
        : await collectExplicitTaskContext(projectRoot, request);
  const context = lookup?.context ?? [];
  let projectMemory: ProjectMemoryCompletionStatus | undefined;
  if (options.complete) {
    await recordCometWorkflowResult({
      projectRoot,
      workflow: requireText(options.workflow, '--workflow'),
      changeId: requireText(options.change, '--change'),
      command: 'task',
      success: true,
      eventType: 'episode.completed',
      ...(options.path === undefined ? {} : { changedPaths: [options.path] }),
    });
    try {
      const { renderProjectMemoryCompletionReminder, readProjectMemoryEntries } =
        await import('../../domains/project-knowledge/index.js');
      projectMemory = renderProjectMemoryCompletionReminder(
        await readProjectMemoryEntries(projectRoot),
      );
      console.error(`Project memory: ${projectMemory.reminder}`);
    } catch {
      // The reminder is advisory and must never block the completion checkpoint.
    }
    console.error(
      'Personal memory: if this change confirmed a reusable preference or collaboration habit, run comet memory remember.',
    );
  }
  const result = {
    context,
    ...(lookup?.diagnostic ? { retrieval: lookup.diagnostic } : {}),
    ...(expansion === undefined ? {} : { expansion }),
    ...(projectMemory === undefined ? {} : { projectMemory }),
  };
  if (options.json) console.log(JSON.stringify(result, null, 2));
  else if (expansion) {
    console.log(
      [
        expansion.title,
        expansion.content,
        `应用原因：${expansion.whyApplied}`,
        ...(expansion.sources.length === 0
          ? []
          : [
              `来源：${expansion.sources
                .map((source) => [source.source, source.anchor].filter(Boolean).join('#'))
                .join('、')}`,
            ]),
        ...(expansion.verification.length === 0
          ? []
          : [
              `验证：${expansion.verification
                .map((entry) =>
                  entry.expected ? `${entry.command}（${entry.expected}）` : entry.command,
                )
                .join('、')}`,
            ]),
      ].join('\n'),
    );
  } else if (context.length > 0) console.log(context.map((entry) => `- ${entry.text}`).join('\n'));
  return result;
}

function contextBudget(value: string | number | undefined): number | undefined {
  if (value === undefined) return undefined;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    throw new Error('--context-budget must be a positive integer');
  }
  return parsed;
}

function requireText(value: string | undefined, option: string): string {
  if (!value?.trim()) throw new Error(`${option} must not be empty`);
  return value.trim();
}
