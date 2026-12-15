import path from 'path';

import {
  COMET_WORKFLOW_RESOLUTION_SCHEMA,
  formatCometWorkflowResolution,
  resolveCometWorkflowResolution,
} from '../../domains/comet-entry/workflow-resolution.js';
import { resolveOrActivateCometEntry } from '../../domains/comet-entry/project-activation.js';
import { collectCometPluginContext } from '../../domains/comet-entry/plugin-context.js';
import { inspectWorkflowWorkspace } from '../../domains/comet-entry/workflow-workspace.js';

function formatDeliveryPaths(paths: readonly string[]): string {
  if (!paths.length) return '—';
  const names = paths.join(', ');
  return names.length <= (process.stdout.columns ?? 100)
    ? names
    : `${paths.length} paths (use --json for the full list)`;
}

export async function workflowWorkspaceCommand(
  startPath: string,
  options: { repository: string[]; json?: boolean; delivery?: true | string },
): Promise<void> {
  const workspace = await inspectWorkflowWorkspace(startPath, options.repository, options.delivery);
  if (options.json) {
    console.log(JSON.stringify(workspace, null, 2));
    return;
  }
  const { projectRoot, workflow, current, repositories } = workspace;
  console.log(`Project: ${projectRoot} (${workflow})`);
  console.log(
    `Selection: ${current.status === 'selected' ? current.selection.workflow + '/' + current.selection.change : current.status}`,
  );
  console.log(`Git checkouts (${workspace.scope}): ${repositories.length}`);
  for (const repo of repositories)
    console.log(
      `  ${repo.root} [${repo.kind} · ${repo.branch ?? 'detached HEAD'}]${repo.configured ? ' · Comet configuration present' : ''}`,
    );
  for (const item of workspace.unavailable)
    console.log(`  Unavailable: ${item.root} · ${item.reason}`);
  if (workspace.delivery) {
    console.log(`Delivery plan: ${workspace.delivery.file} · read-only`);
    if (workspace.delivery.uninspected.length)
      console.log('Uninspected checkouts: ' + workspace.delivery.uninspected.join(', '));
    for (const row of workspace.delivery.repositories) {
      console.log(`${row.role} · ${row.path} · ${row.purpose}`);
      if (row.paths.length) {
        const label = row.paths.some((ref) => ref.endsWith('/'))
          ? 'Planned paths'
          : 'Planned files';
        console.log(`  ${label}: ${formatDeliveryPaths(row.paths)}`);
      }
      if (row.observed) {
        console.log(
          `  ${row.observed.branch ?? 'detached HEAD'} · planned changes: ${formatDeliveryPaths(row.observed.plannedChanges)} · other edits: ${formatDeliveryPaths(row.observed.otherChanges)}`,
        );
        console.log('  HEAD: ' + (row.observed.head ?? 'unborn'));
        const committed = row.observed.committed;
        if (committed)
          console.log(
            `  Since ${row.baseCommit}: ${committed.plannedChanges.length} planned, ${committed.otherChanges.length} other, ${committed.missingPaths.length} missing`,
          );
        else if (row.role === 'implementation')
          console.log(
            row.baseCommit
              ? '  Cannot compare this checkout with its baseCommit.'
              : '  Record the pre-build HEAD as baseCommit to compare committed changes.',
          );
      }
      for (const check of row.checks)
        console.log(
          `  ${check.name} · ${check.result} · ${check.evidence ?? 'evidence unavailable'}`,
        );
      if (row.delivery) console.log('  Reported delivery: ' + row.delivery);
      if (row.remaining.length) console.log('  Review: ' + row.remaining.join(', '));
      if (row.remaining.includes('explicit-checkout-required'))
        console.log(
          '  Inspect this checkout explicitly with --repository ' + JSON.stringify(row.path),
        );
    }
  }
}

interface WorkflowResolveOptions {
  json?: boolean;
  activate?: boolean;
  task?: string;
  path?: string;
  phase?: string;
}

export async function workflowResolveCommand(
  targetPath: string,
  options: WorkflowResolveOptions = {},
): Promise<void> {
  const absoluteTarget = path.resolve(targetPath);
  if (options.task?.trim()) {
    try {
      const context = await collectCometPluginContext(absoluteTarget, {
        task: options.task,
        ...(options.path ? { path: options.path } : {}),
        ...(options.phase ? { phase: options.phase } : {}),
      });
      if (context.length > 0) {
        process.stderr.write(
          `Comet context:\n${context.map((entry) => `- ${entry.text}`).join('\n')}\n`,
        );
      }
    } catch {
      // Context injection is best effort; resolution must remain available.
    }
  }
  const resolution = options.activate
    ? {
        schema: COMET_WORKFLOW_RESOLUTION_SCHEMA,
        ...(await resolveOrActivateCometEntry(absoluteTarget, {
          onNotice: (message) => process.stderr.write(`${message}\n`),
        })),
      }
    : await resolveCometWorkflowResolution(absoluteTarget);
  if (options.json) {
    console.log(JSON.stringify(resolution, null, 2));
    return;
  }
  console.log(formatCometWorkflowResolution(resolution));
}
