import path from 'node:path';
import { samePath } from '../../platform/paths/git-worktree.js';
import {
  PORTABLE_RUN_CHECKPOINT_KEY,
  readPortableRunCheckpoint,
  type WorkflowRun,
} from '../engine/runtime.js';
import type { ApplicationIdentity } from '../workflow-application/index.js';
import { parseNativePortableState } from './native-portable-state.js';
import { nativePortableStateFile } from './native-portable-storage.js';
import type { NativePortableState } from './native-portable-types.js';
import {
  hasNativeManagedRunMarker as hasNativeManagedRunMarkerText,
  parseNativeStateDocument,
  readPortableSource,
} from './native-state-document.js';
import type { NativeProjectPaths } from './native-types.js';

function sameState(left: NativePortableState, right: NativePortableState): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}
export function validateNativeCheckpointState(
  paths: NativeProjectPaths,
  data: Record<string, unknown>,
  saved: WorkflowRun,
  archivedFile: boolean,
): NativePortableState {
  const state = parseNativePortableState(data);
  const input = saved.input as { name?: unknown; artifactRootRef?: unknown } | null;
  if (
    state.name !== saved.runId ||
    !sameState(parseNativePortableState(saved.state), state) ||
    input?.name !== saved.runId ||
    input.artifactRootRef !== paths.artifactRootRef ||
    saved.workflow.id !== 'comet-native' ||
    (archivedFile && !state.archived)
  ) {
    throw new Error(`Native portable Run checkpoint for ${saved.runId} does not match its state`);
  }
  return state;
}

/** Only observe the checkpoint. A copied Run never grants an execution claim. */
export async function inspectNativeManagedCheckpoint(paths: NativeProjectPaths, name: string) {
  const file = nativePortableStateFile(paths, name);
  const source = await readPortableSource(paths.projectRoot, file).catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
      return null;
    },
  );
  if (!source || !hasNativeManagedRunMarkerText(source)) return null;
  const data = parseNativeStateDocument(source, 'Native state file') as Record<string, unknown>;
  const run = readPortableRunCheckpoint(data[PORTABLE_RUN_CHECKPOINT_KEY], name, {
    preserveSourceRevision: true,
  });
  const application = data.application_checkpoint as ApplicationIdentity | undefined;
  if (
    application != null &&
    (application.base !== 'native' ||
      typeof application.projectRoot !== 'string' ||
      !path.isAbsolute(application.projectRoot) ||
      !application.id ||
      !application.packageRoot)
  )
    throw new Error(`Native application checkpoint for ${name} is invalid`);
  const foreignRoot =
    application && !samePath(application.projectRoot, paths.projectRoot)
      ? application.projectRoot
      : null;
  const state = run
    ? validateNativeCheckpointState(paths, data, run, false)
    : parseNativePortableState(data);
  const cancelled =
    run?.status === 'cancelled' &&
    ['1', '2', '3', '4'].includes(run.workflow.version) &&
    !run.lineage.length &&
    !run.children.length &&
    !run.actions.some((action) => ['pending', 'running', 'unknown'].includes(action.status));
  const reason = foreignRoot
    ? `Native SDK Run ${name} belongs to the fixed application in ${foreignRoot}. Run comet native doctor ${name} --json in that workspace with the original package.`
    : `Native SDK Run ${name} needs checkpoint recovery. Run comet native doctor ${name} --json before writing.`;
  return { state, run, cancelled, foreignRoot, reason };
}
