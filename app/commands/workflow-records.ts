import path from 'node:path';
import type { Command } from 'commander';

async function projectRoot(directory: string) {
  const { discoverCachedNativeProject } = await import('../../domains/comet-entry/entry-reads.js');
  return discoverCachedNativeProject(path.resolve(directory));
}

async function readInput(file: string) {
  if (file === '-') {
    const { readStdinTextWithTimeoutAsync } = await import('../../platform/process/stdin-read.js');
    const { text } = await readStdinTextWithTimeoutAsync();
    if (!text)
      throw new Error('Provide a complete document on standard input or use --file <path>.');
    return text;
  }
  const { readFileRaceSafe } = await import('../../platform/fs/race-safe-read.js');
  return (
    await readFileRaceSafe(path.resolve(file), Number.MAX_SAFE_INTEGER, { label: 'Workflow input' })
  ).bytes.toString('utf8');
}

function workspace(cmd: Command) {
  return cmd
    .option('--project-root <path>', 'Use this Comet project or worktree', '.')
    .option('--json', 'Output as JSON');
}
function print(data: unknown, json?: boolean) {
  console.log(JSON.stringify(data, null, json ? undefined : 2));
}
export function registerWorkflowRecords(workflow: Command) {
  const plan = workflow
    .command('plan')
    .description('Manage a change’s repository plan without advancing its Run');
  for (const action of ['save', 'show', 'import'] as const) {
    const cmd = workspace(
      plan.command(action + ' <workflow/change>').description(
        {
          save: 'Save a repository plan from YAML or JSON',
          show: 'Read the saved plan without inspecting Git checkouts',
          import: 'Adopt an existing .comet/repository-plans file without removing it',
        }[action],
      ),
    );
    if (action === 'save')
      cmd
        .requiredOption('--file <path>', 'Repository plan or - for standard input')
        .option('--revision <number>', 'Update only this saved revision');
    cmd.action(async (key, options) => {
      const { workflowPlan } = await import('../../domains/comet-entry/workflow-plan.js');
      const project = await projectRoot(options.projectRoot);
      const revision = options.revision === undefined ? undefined : Number(options.revision);
      if (revision !== undefined && (!Number.isSafeInteger(revision) || revision < 0))
        throw new Error('Expected a non-negative revision.');
      print(
        await workflowPlan(
          project,
          action,
          key,
          options.file ? await readInput(options.file) : undefined,
          revision,
        ),
        options.json,
      );
    });
  }
  const batch = workflow
    .command('batch')
    .description('Recover an existing Classic batch of independent changes');
  workspace(batch.command('list').description('List saved and legacy batches')).action(
    async (options) => {
      const { listClassicBatches } = await import('../../domains/comet-classic/classic-batch.js');
      print(await listClassicBatches(await projectRoot(options.projectRoot)), options.json);
    },
  );
  for (const action of ['import', 'show', 'update'] as const) {
    const cmd = workspace(
      batch.command(action + ' <id>' + (action === 'update' ? ' <change>' : '')).description(
        {
          import: 'Adopt a confirmed batch from .comet/batches or reconnect its existing changes',
          show: 'Read a batch in its confirmed order',
          update: 'Record an Open result or a user selection without advancing the changes',
        }[action],
      ),
    );
    if (action === 'update') cmd.requiredOption('--status <status>', 'open-complete or selected');
    cmd.action(async (id, second, third) => {
      const options = action === 'update' ? third : second;
      const { classicBatch } = await import('../../domains/comet-classic/classic-batch.js');
      const project = await projectRoot(options.projectRoot);
      print(
        await classicBatch(
          project,
          action,
          id,
          action === 'update' ? second : undefined,
          options.status,
        ),
        options.json,
      );
    });
  }
}
