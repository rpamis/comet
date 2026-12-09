import { compactCliStdout } from '../../domains/workflow-contract/compact-output.js';
import { splitCompactOutputArgs } from './compact-output.js';
import * as nativeCli from '../../domains/comet-native/native-cli.js';
import type { NativeCliDetailedResult } from '../../domains/comet-native/native-cli.js';
import {
  parseNativeLifecycleEvidence,
  parseNativeOutcomeEvidence,
} from '../../domains/comet-native/native-experience.js';
import {
  collectCometTaskContext as collectCometPluginContext,
  recordCometTaskWorkflowResults,
} from './comet-task-context.js';
import type { recordCometWorkflowResult } from '../../domains/comet-entry/plugin-context.js';
import path from 'node:path';

export async function runNativeFacade(args: readonly string[]): Promise<number> {
  const outputArgs = splitCompactOutputArgs(args);
  const integration = splitIntegrationArgs(outputArgs.args);
  const projectRoot = path.resolve(integration.projectRoot ?? process.cwd());
  if (!integration.deferShapeApprovalContext) await emitContext(projectRoot, integration);
  const detailed =
    typeof nativeCli.runNativeCliDetailed === 'function'
      ? await nativeCli.runNativeCliDetailed(integration.cliArgs)
      : undefined;
  const result = detailed?.output ?? (await nativeCli.runNativeCli(integration.cliArgs));
  // Compat may dispatch children using a previously selected mode without
  // reporting whether the invocation completed work.
  const skipPluginWork =
    integration.deferShapeApprovalContext && detailed?.dispatch?.workflowCompleted === false;
  if (!skipPluginWork) {
    if (integration.deferShapeApprovalContext) await emitContext(projectRoot, integration);
    await recordNativeResult(
      integration.cliArgs,
      result,
      integration.workflow,
      detailed,
      Boolean(
        integration.task?.trim() ||
        integration.contextPath ||
        integration.phase ||
        integration.workflow,
      ),
    );
  }
  if (result.stdout) process.stdout.write(compactCliStdout(result.stdout, outputArgs.compact)!);
  if (result.stderr)
    process.stderr.write(result.stderr + (result.stderr.endsWith('\n') ? '' : '\n'));
  return result.exitCode;
}

async function recordNativeResult(
  args: readonly string[],
  result: Awaited<ReturnType<typeof nativeCli.runNativeCli>>,
  workflowOverride?: string,
  detailed?: NativeCliDetailedResult,
  explicitContext = false,
): Promise<void> {
  const commandIndex = findNativePositional(args);
  const command = args[commandIndex];
  if (!command || !['next', 'archive', 'handoff', 'check'].includes(command)) return;
  if (command === 'next' && detailed?.dispatch?.workflowCompleted === false && !explicitContext)
    return;
  if (args.includes('--dry-run')) return;
  if (result.exitCode !== 0 && command !== 'check') return;
  const projectIndex = args.indexOf('--project-root');
  const projectRoot = projectIndex >= 0 ? args[projectIndex + 1] : process.cwd();
  if (!projectRoot) return;
  const changeId = args[findNativePositional(args, commandIndex + 1)];
  try {
    const verificationCommand = command === 'check' ? 'comet native check' : undefined;
    const evidence = detailed?.experience.lifecycle ?? parseNativeLifecycleEvidence(result.stdout);
    const base: Parameters<typeof recordCometWorkflowResult>[0] = {
      projectRoot: path.resolve(projectRoot),
      workflow: workflowOverride ?? 'native',
      changeId: changeId ?? command,
      command,
      success: result.exitCode === 0,
      eventType:
        command === 'archive'
          ? 'change.archived'
          : command === 'check' || args.includes('--result')
            ? 'verification.completed'
            : 'episode.completed',
      ...(verificationCommand
        ? {
            verificationCommands: [verificationCommand],
            verificationResults: [{ command: verificationCommand, success: result.exitCode === 0 }],
          }
        : {}),
      ...(evidence.changedPaths.length > 0 ? { changedPaths: evidence.changedPaths } : {}),
      ...(evidence.artifactRefs.length > 0 ? { artifactRefs: evidence.artifactRefs } : {}),
    };
    const results = [base];
    const archive = detailed?.dispatch.completedArchiveLearning;
    if (command === 'next' && archive && result.exitCode === 0) {
      results.push({ ...base, ...archive, eventType: 'change.archived' });
    }
    const outcome = detailed?.experience.outcome ?? parseNativeOutcomeEvidence(result.stdout);
    if (result.exitCode === 0 && outcome.reviewResolved) {
      results.push({
        ...base,
        eventType: 'review.resolved',
        summary: outcome.summary ?? 'Native verifier accepted the change.',
      });
    }
    if (result.exitCode === 0 && outcome.failureResolved) {
      results.push({
        ...base,
        eventType: 'failure.resolved',
        summary: outcome.summary ?? 'A previous Native verification failure was resolved.',
      });
    }
    await recordCometTaskWorkflowResults(results, { reuseProcessed: command === 'next' });
  } catch {
    // Plugin learning must never make a workflow command fail.
  }
}

interface NativeIntegrationArgs {
  readonly cliArgs: readonly string[];
  readonly projectRoot?: string;
  readonly task?: string;
  readonly contextPath?: string;
  readonly phase?: string;
  readonly workflow?: string;
  readonly deferShapeApprovalContext: boolean;
}

function findNativePositional(args: readonly string[], startIndex = 0): number {
  return args.findIndex(
    (value, index) =>
      index >= startIndex && !value.startsWith('-') && args[index - 1] !== '--project-root',
  );
}

function splitIntegrationArgs(args: readonly string[]): NativeIntegrationArgs {
  const cliArgs: string[] = [];
  let projectRoot: string | undefined;
  let task: string | undefined;
  let contextPath: string | undefined;
  let phase: string | undefined;
  let workflow: string | undefined;
  let summary: string | undefined;
  let expectedAction: string | undefined;
  for (let index = 0; index < args.length; index += 1) {
    const value = args[index];
    const next = args[index + 1];
    if (
      value === '--comet-task' ||
      value === '--comet-path' ||
      value === '--comet-phase' ||
      value === '--comet-workflow'
    ) {
      if (next === undefined) throw new Error(`${value} requires a value`);
      if (value === '--comet-task') task = next;
      if (value === '--comet-path') contextPath = next;
      if (value === '--comet-phase') phase = next;
      if (value === '--comet-workflow') workflow = next;
      index += 1;
      continue;
    }
    cliArgs.push(value);
    if (value === '--project-root' && next !== undefined) projectRoot = next;
    if (value === '--summary' && next !== undefined) summary = next;
    if (value === '--expected-action') expectedAction = next;
  }
  const requestedTask = task ?? process.env.COMET_TASK;
  const command = cliArgs[findNativePositional(cliArgs)];
  // The approval note describes the decision. Supervisor and Compat runner work
  // can finish real actions during the same invocation.
  const deferShapeApprovalContext =
    command === 'next' &&
    expectedAction === 'confirm-shape' &&
    cliArgs.includes('--confirmed') &&
    !cliArgs.includes('--coordination-mode') &&
    !cliArgs.includes('--runner-input') &&
    !requestedTask?.trim() &&
    !contextPath &&
    !phase &&
    !workflow;
  return {
    cliArgs,
    projectRoot,
    task: requestedTask ?? summary,
    contextPath,
    phase,
    workflow,
    deferShapeApprovalContext,
  };
}

async function emitContext(projectRoot: string, options: NativeIntegrationArgs): Promise<void> {
  if (!options.task?.trim()) return;
  try {
    const contributions =
      (await collectCometPluginContext(projectRoot, {
        task: options.task,
        ...(options.contextPath ? { path: options.contextPath } : {}),
        ...(options.phase ? { phase: options.phase } : {}),
      })) ?? [];
    if (contributions.length === 0) return;
    process.stderr.write(
      `Comet context:\n${contributions.map((entry) => `- ${entry.text}`).join('\n')}\n`,
    );
  } catch {
    // Context injection is best effort and must not block the workflow.
  }
}
