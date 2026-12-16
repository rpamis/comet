import { parseDocument } from 'yaml';
import {
  PORTABLE_RUN_CHECKPOINT_KEY,
  readPortableRunCheckpointProjection,
} from '../engine/runtime.js';
import { hasClassicManagedRunMarker } from './classic-state.js';
import { classicSupervisorPlan, classicSupervisorSummary } from './classic-supervisor-model.js';

/** Portable read only. In particular, opening an archived Change must never install its owner. */
export function readClassicSupervisorCheckpoint(
  source: string,
  change: string,
  changeDir: string,
  archived: boolean,
  detailChild?: string,
) {
  if (!hasClassicManagedRunMarker(source)) return null;
  const document = parseDocument(source);
  if (document.errors.length) throw document.errors[0];
  const data = document.toJS();
  if (data.application_checkpoint) return null;
  const run = readPortableRunCheckpointProjection(data[PORTABLE_RUN_CHECKPOINT_KEY], change);
  if (!run || run.workflow.id !== 'comet-classic-full' || !classicSupervisorPlan(run)) return null;
  const input = run.input as { change: string; changeDir: string };
  const state = run.state as { archived: boolean; phase: string };
  if (
    input.change !== change ||
    input.changeDir !== changeDir ||
    state.archived !== archived ||
    state.phase !== data.phase
  )
    throw new Error('Classic Supervisor checkpoint does not belong to this change');
  return classicSupervisorSummary(run, detailChild);
}
