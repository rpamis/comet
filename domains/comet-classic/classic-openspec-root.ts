import path from 'path';

import { parseDocument } from 'yaml';

import {
  inspectProtectedProjectPath,
  readProtectedProjectFile,
} from '../workflow-contract/protected-project-path.js';
import { normalizeWorkflowRelativePath } from '../workflow-contract/project-config.js';
import { assertOpenSpecChangeName } from './classic-paths.js';
import {
  assertClassicLayoutReadable,
  classicProjectRelative,
  type ClassicLayoutPaths,
} from './classic-layout.js';

export interface ClassicOpenSpecRootHealth {
  layout: ClassicLayoutPaths;
  configPath: string;
  schema: string;
}

/** Check the planning target only. OpenSpec cannot grant access to an implementation checkout. */
export async function classicOpenSpecPlanningWorkspace(
  layout: ClassicLayoutPaths,
  change: string,
  response: Record<string, unknown>,
  artifactId?: string,
) {
  assertOpenSpecChangeName(change);
  const { projectRoot, openSpecRoot, openSpecBase, changesDir } = layout;
  const changeDir = path.join(changesDir, change);
  const assertTarget = (field: string, value: unknown, expected: string) => {
    if (value === undefined) return;
    if (
      typeof value !== 'string' ||
      !path.isAbsolute(value) ||
      path.relative(expected, value) !== ''
    )
      throw new Error(`OpenSpec ${field} does not match the selected Classic path: ${expected}`);
  };
  if (response.changeName !== undefined && response.changeName !== change)
    throw new Error('OpenSpec returned a different change');
  if (artifactId && response.artifactId !== undefined && response.artifactId !== artifactId)
    throw new Error('OpenSpec returned instructions for a different artifact');
  assertTarget('changeRoot', response.changeRoot, changeDir);
  assertTarget('changeDir', response.changeDir, changeDir);
  const home = response.planningHome;
  if (home !== undefined) {
    if (!home || typeof home !== 'object' || Array.isArray(home))
      throw new Error('Invalid OpenSpec planningHome');
    if ('root' in home) assertTarget('planningHome.root', home.root, openSpecBase);
    if ('changesDir' in home) assertTarget('planningHome.changesDir', home.changesDir, changesDir);
  }
  const context = response.actionContext;
  if (context && typeof context === 'object' && 'allowedEditRoots' in context) {
    const roots = context.allowedEditRoots;
    if (
      !Array.isArray(roots) ||
      !roots.some((root) => {
        if (typeof root !== 'string' || !path.isAbsolute(root)) return false;
        const relative = path.relative(root, changeDir);
        return (
          !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep)
        );
      })
    )
      throw new Error('OpenSpec allowedEditRoots excludes the selected Classic change');
  }
  if (Array.isArray(response.artifacts)) {
    for (const artifact of response.artifacts) {
      if (!artifact || typeof artifact !== 'object') throw new Error('Invalid OpenSpec artifact');
      if ('outputPath' in artifact)
        normalizeWorkflowRelativePath(artifact.outputPath, 'OpenSpec artifact output', true);
    }
  }
  let target = changeDir;
  let expected: 'directory' | 'file' = 'directory';
  if (response.outputPath !== undefined || response.resolvedOutputPath !== undefined) {
    const output = normalizeWorkflowRelativePath(
      response.outputPath,
      'OpenSpec artifact output',
      true,
    );
    assertTarget('resolvedOutputPath', response.resolvedOutputPath, path.join(changeDir, output));
    // A specs pattern names a directory that may itself be a link to another checkout.
    const parts = output.split('/');
    const wildcard = parts.findIndex((part) => /[*?]/u.test(part));
    expected = wildcard === -1 ? 'file' : 'directory';
    target = path.join(changeDir, ...(wildcard === -1 ? parts : parts.slice(0, wildcard)));
  }
  await inspectProtectedProjectPath(projectRoot, classicProjectRelative(projectRoot, target), {
    label: 'Classic planning output',
    expected,
  });
  return { projectRoot, openSpecRoot, changeDir };
}

/**
 * Prove that the configured OpenSpec root is an initialized, readable project
 * root rather than a directory tree that only happens to contain Comet's
 * working folders.
 */
export async function assertClassicOpenSpecRootHealthy(
  projectRoot: string,
  layout?: ClassicLayoutPaths,
): Promise<ClassicOpenSpecRootHealth> {
  const resolvedLayout = layout ?? (await assertClassicLayoutReadable(projectRoot));
  const configPath = path.join(resolvedLayout.openSpecRoot, 'config.yaml');
  const relativeConfig = classicProjectRelative(resolvedLayout.projectRoot, configPath);
  let source: string;
  try {
    const result = await readProtectedProjectFile(
      resolvedLayout.projectRoot,
      relativeConfig,
      Number.MAX_SAFE_INTEGER,
      {
        label: 'Classic OpenSpec project config',
        bigint: true,
      },
    );
    source = result.bytes.toString('utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new Error(
        `Classic OpenSpec root is unhealthy: ${relativeConfig} is missing; rerun OpenSpec initialization for the configured Classic layout`,
        { cause: error },
      );
    }
    throw new Error(
      `Classic OpenSpec root is unhealthy: ${
        error instanceof Error ? error.message : String(error)
      }`,
      { cause: error },
    );
  }

  const document = parseDocument(source, { uniqueKeys: true });
  if (document.errors.length > 0) {
    throw new Error(
      `Classic OpenSpec root is unhealthy: ${relativeConfig} is invalid YAML (${document.errors[0].message})`,
    );
  }
  const value = document.toJS() as unknown;
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`Classic OpenSpec root is unhealthy: ${relativeConfig} must contain a mapping`);
  }
  const schema = (value as Record<string, unknown>).schema;
  if (typeof schema !== 'string' || schema.trim() === '') {
    throw new Error(
      `Classic OpenSpec root is unhealthy: ${relativeConfig} must declare a non-empty schema`,
    );
  }

  return {
    layout: resolvedLayout,
    configPath: relativeConfig,
    schema,
  };
}
