import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { runNativeCli } from '../../domains/comet-native/native-cli.js';
import { inspectNativeSdkRun } from '../../domains/comet-native/native-runtime-ownership.js';
import { advanceNativeSdkChange } from '../../domains/comet-native/native-sdk-next.js';

export async function prepareDashboardAgentNativeWait(project: string) {
  const runId = 'dashboard-native-review';
  const created = await runNativeCli([
    'new',
    runId,
    '--runtime',
    'sdk',
    '--project-root',
    project,
    '--json',
  ]);
  if (created.exitCode !== 0) throw new Error(created.stdout);
  const change = path.join(project, 'docs', 'comet', 'changes', runId);
  const spec = path.join(change, 'specs', 'workflow');
  await mkdir(spec, { recursive: true });
  await writeFile(
    path.join(change, 'brief.md'),
    '# Outcome\nApprove a test workflow.\n# Scope\nKeep the original project.\n# Acceptance examples\n- The original Run receives the decision.\n',
  );
  await writeFile(
    path.join(spec, 'spec.md'),
    '# Workflow\nThe original Run receives the decision.\n',
  );
  await advanceNativeSdkChange(project, runId);
  const { run } = await inspectNativeSdkRun(project, runId, { readOnly: true });
  const wait = run.waits.find(({ stepId }) => stepId === 'shape.confirm');
  if (!wait) throw new Error('Native did not create its Shape decision.');
  return { runId, run, wait };
}
