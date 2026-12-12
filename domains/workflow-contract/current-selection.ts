import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';

import { memoizedHookRead } from '../../platform/process/hook-read-cache.js';
import { readFileRaceSafe } from '../../platform/fs/race-safe-read.js';
import type { CometProjectWorkflow } from './types.js';

export const COMET_CURRENT_SELECTION_SCHEMA = 'comet.selection.v2' as const;
export const COMET_CURRENT_SELECTION_MAX_BYTES = Number.MAX_SAFE_INTEGER;

export type CometWorkflow = CometProjectWorkflow;

export interface CometCurrentSelection {
  schema: typeof COMET_CURRENT_SELECTION_SCHEMA;
  workflow: CometWorkflow | 'application';
  change: string;
  branch: string | null;
  applicationId?: string;
  changeId?: string;
}

export type CometCurrentSelectionRead =
  | { status: 'missing' | 'none' }
  | { status: 'selected'; selection: CometCurrentSelection; legacy: boolean };

export interface CometNoSelection {
  schema: typeof COMET_CURRENT_SELECTION_SCHEMA;
  workflow: 'none';
  change: null;
  branch: null;
}

export function cometCurrentSelectionFile(projectRoot: string): string {
  return path.join(projectRoot, '.comet', 'current-change.json');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function validBranch(value: unknown): value is string | null {
  return value === null || typeof value === 'string';
}

function parseSelection(source: string): {
  selection: CometCurrentSelection | CometNoSelection;
  legacy: boolean;
} {
  let value: unknown;
  try {
    value = JSON.parse(source) as unknown;
  } catch (error) {
    throw new Error(
      `current change selection contains invalid JSON: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
  if (!isRecord(value)) {
    throw new Error('current change selection must be a JSON object');
  }

  if (value.version === 1) {
    if (typeof value.change !== 'string') {
      throw new Error('legacy current change selection change must be a string');
    }
    if (value.branch !== undefined && !validBranch(value.branch)) {
      throw new Error('legacy current change selection branch must be a string or null');
    }
    return {
      selection: {
        schema: COMET_CURRENT_SELECTION_SCHEMA,
        workflow: 'classic',
        change: value.change,
        branch: (value.branch as string | null | undefined) ?? null,
      },
      legacy: true,
    };
  }

  if (value.schema !== COMET_CURRENT_SELECTION_SCHEMA) {
    throw new Error(`current change selection schema must be ${COMET_CURRENT_SELECTION_SCHEMA}`);
  }
  if (
    value.changeId !== undefined &&
    (value.workflow !== 'classic' || typeof value.changeId !== 'string' || !value.changeId.trim())
  ) {
    throw new Error('Only Classic current change selection supports a nonempty changeId');
  }
  if (value.workflow === 'none') {
    if (value.change !== null || value.branch !== null || value.applicationId !== undefined)
      throw new Error('No current selection requires null change and branch without applicationId');
    return { selection: value as unknown as CometNoSelection, legacy: false };
  }
  if (
    value.workflow !== 'native' &&
    value.workflow !== 'classic' &&
    value.workflow !== 'application'
  ) {
    throw new Error('current change selection workflow must be native, classic or application');
  }
  if (
    value.workflow === 'application' &&
    (typeof value.applicationId !== 'string' ||
      !value.applicationId.trim() ||
      value.branch !== null)
  )
    throw new Error('application selection requires applicationId and a null branch');
  if (value.workflow !== 'application' && value.applicationId !== undefined)
    throw new Error('built-in selection cannot retain another application identity');
  if (typeof value.change !== 'string') {
    throw new Error('current change selection change must be a string');
  }
  if (!validBranch(value.branch)) {
    throw new Error('current change selection branch must be a string or null');
  }
  if (value.workflow === 'native' && value.branch !== null) {
    throw new Error('Native current change selection branch must be null');
  }
  return { selection: value as unknown as CometCurrentSelection, legacy: false };
}

export async function readCometCurrentSelection(
  projectRoot: string,
): Promise<CometCurrentSelectionRead> {
  let source: string;
  try {
    const file = cometCurrentSelectionFile(projectRoot);
    const { bytes } = await readFileRaceSafe(file, COMET_CURRENT_SELECTION_MAX_BYTES, {
      label: 'current change selection',
    });
    source = bytes.toString('utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { status: 'missing' };
    throw new Error(
      `cannot read current change selection: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
  const parsed = parseSelection(source);
  if (parsed.selection.workflow === 'none') return { status: 'none' };
  return { status: 'selected', selection: parsed.selection, legacy: parsed.legacy };
}

/** 同一次 Hook 使用一个安全读取结果；Runtime 修改仍直接读取当前选择。 */
export const readHookCurrentSelection = memoizedHookRead(
  'readCometCurrentSelection',
  (projectRoot: string) => readCometCurrentSelection(projectRoot),
);

export async function writeCometCurrentSelection(
  projectRoot: string,
  selection: CometCurrentSelection | CometNoSelection,
  options: { beforeCommit?: () => void | Promise<void> } = {},
): Promise<void> {
  const parsed = parseSelection(JSON.stringify(selection));
  if (parsed.legacy) throw new Error('cannot write a legacy current change selection');

  const file = cometCurrentSelectionFile(projectRoot);
  const temporary = `${file}.${randomUUID()}.tmp`;
  await fs.mkdir(path.dirname(file), { recursive: true });
  try {
    await fs.writeFile(temporary, `${JSON.stringify(parsed.selection, null, 2)}\n`, 'utf8');
    if (options.beforeCommit) await options.beforeCommit();
    await fs.rename(temporary, file);
  } catch (error) {
    await fs.rm(temporary, { force: true });
    throw error;
  }
}

export async function migrateLegacyClassicSelection(projectRoot: string): Promise<boolean> {
  const current = await readCometCurrentSelection(projectRoot);
  if (current.status !== 'selected' || !current.legacy) return false;
  await writeCometCurrentSelection(projectRoot, current.selection);
  return true;
}

export async function clearCometCurrentSelection(projectRoot: string): Promise<void> {
  await fs.rm(cometCurrentSelectionFile(projectRoot), { force: true });
}

export async function clearCometCurrentSelectionIf(
  projectRoot: string,
  workflow: CometCurrentSelection['workflow'],
  change: string,
): Promise<boolean> {
  const current = await readCometCurrentSelection(projectRoot);
  if (
    current.status !== 'selected' ||
    current.selection.workflow !== workflow ||
    current.selection.change !== change
  ) {
    return false;
  }
  await clearCometCurrentSelection(projectRoot);
  return true;
}
