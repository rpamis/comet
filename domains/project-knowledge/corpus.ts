import { resolveClassicStateFile } from '../workflow-contract/classic-state-file.js';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { parse } from 'yaml';

import { DEFAULT_WORKFLOW_KNOWLEDGE_LOCAL_CONFIG } from '../workflow-contract/project-config.js';
import { readWorkflowProjectConfig } from '../workflow-contract/project-config-reader.js';
import {
  inspectProtectedProjectPath,
  protectedProjectFileExists,
  readProtectedProjectFile,
} from '../workflow-contract/protected-project-path.js';
import type { WorkflowProjectConfig } from '../workflow-contract/types.js';
import type {
  ProjectKnowledgeCorpusOptions,
  ProjectKnowledgeDiagnosticReporter,
  ProjectKnowledgeDocument,
} from './types.js';

const STAT_BATCH_SIZE = 16;
const MAX_REFERENCE_BYTES = 64 * 1024;
const MAX_CORPUS_DISCOVERY_MS = 2_000;
const BYTES_PER_MB = 1024 * 1024;
const SUPERPOWER_ROOTS = new Set([
  'docs/superpowers/specs',
  'docs/superpowers/plans',
  'docs/superpowers/reports',
]);

interface DiscoveryBudget {
  readonly deadline: number;
  timedOut: boolean;
  complete: boolean;
}

export interface ProjectKnowledgeCorpusSnapshot {
  readonly documents: readonly ProjectKnowledgeDocument[];
  readonly complete: boolean;
}

type MarkdownMatcher = (source: string) => boolean;

function budgetExpired(budget: DiscoveryBudget): boolean {
  if (Date.now() <= budget.deadline) return false;
  budget.timedOut = true;
  budget.complete = false;
  return true;
}

function report(
  reporter: ProjectKnowledgeDiagnosticReporter | undefined,
  code: string,
  message: string,
): void {
  reporter?.({ code, message });
}

function relativeSource(projectRoot: string, file: string): string {
  return path.relative(projectRoot, file).replaceAll(path.sep, '/');
}

function isInside(root: string, target: string): boolean {
  const relative = path.relative(path.resolve(root), path.resolve(target));
  return (
    relative === '' ||
    (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`))
  );
}

async function safeDirectory(
  root: string,
  projectRoot: string,
  budget?: DiscoveryBudget,
  reporter?: ProjectKnowledgeDiagnosticReporter,
): Promise<boolean> {
  if (budget && budgetExpired(budget)) return false;
  if (!isInside(projectRoot, root)) return false;
  try {
    const stat = await fs.lstat(root);
    if (!stat.isDirectory() || stat.isSymbolicLink()) return false;
    const [realRoot, realProjectRoot] = await Promise.all([
      fs.realpath(root),
      fs.realpath(projectRoot),
    ]);
    return isInside(realProjectRoot, realRoot);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      if (budget) budget.complete = false;
      report(
        reporter,
        'corpus-root',
        `未进入检索：无法读取目录 ${relativeSource(projectRoot, root)}。`,
      );
    }
    return false;
  }
}

async function walkMarkdown(
  root: string,
  projectRoot: string,
  kind: ProjectKnowledgeDocument['kind'],
  archivedAt: string | undefined,
  reporter?: ProjectKnowledgeDiagnosticReporter,
  budget?: DiscoveryBudget,
  matcher?: MarkdownMatcher,
): Promise<ProjectKnowledgeDocument[]> {
  if (!(await safeDirectory(root, projectRoot, budget, reporter))) return [];
  const result: ProjectKnowledgeDocument[] = [];
  const visit = async (directory: string): Promise<void> => {
    if (budget && budgetExpired(budget)) return;
    let entries;
    try {
      entries = await fs.readdir(directory, { withFileTypes: true });
    } catch {
      if (budget) budget.complete = false;
      report(
        reporter,
        'corpus-read',
        `未进入检索：无法读取目录 ${relativeSource(projectRoot, directory)}`,
      );
      return;
    }
    for (const entry of entries) {
      if (budget && budgetExpired(budget)) return;
      if (entry.name.startsWith('.') && entry.name !== '.comet.yaml') continue;
      const target = path.join(directory, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        await visit(target);
        continue;
      }
      if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.md')) continue;
      if (!isInside(projectRoot, target)) continue;
      const source = relativeSource(projectRoot, target);
      if (matcher && !matcher(source)) continue;
      result.push({
        absolutePath: target,
        source,
        kind,
        ...((archivedAt ?? archiveDateFromPath(target))
          ? { archivedAt: archivedAt ?? archiveDateFromPath(target) }
          : {}),
      });
    }
  };
  await visit(root);
  return result;
}

function globRegExp(pattern: string): RegExp {
  let source = '^';
  for (let index = 0; index < pattern.length; index += 1) {
    const character = pattern[index];
    if (character === '*') {
      if (pattern[index + 1] === '*') {
        if (pattern[index + 2] === '/') {
          source += '(?:[^/]+/)*';
          index += 2;
        } else {
          source += '.*';
          index += 1;
        }
      } else {
        source += '[^/]*';
      }
    } else if (character === '?') {
      source += '[^/]';
    } else {
      source += character.replace(/[\\^$+?.()|[\]{}]/gu, '\\$&');
    }
  }
  return new RegExp(`${source}$`, 'iu');
}

function customCorpusRoot(projectRoot: string, pattern: string): string {
  const segments = pattern.split('/');
  const wildcardIndex = segments.findIndex((segment) => /[*?]/u.test(segment));
  const literalSegments =
    wildcardIndex === -1 ? segments.slice(0, -1) : segments.slice(0, wildcardIndex);
  return path.join(projectRoot, ...literalSegments);
}

async function discoverCustomMarkdown(
  projectRoot: string,
  patterns: readonly string[],
  reporter?: ProjectKnowledgeDiagnosticReporter,
  budget?: DiscoveryBudget,
): Promise<ProjectKnowledgeDocument[]> {
  const documents: ProjectKnowledgeDocument[] = [];
  const matchers = patterns.map((pattern) => globRegExp(pattern));
  const roots = new Map<string, MarkdownMatcher>();
  for (const [index, pattern] of patterns.entries()) {
    const root = customCorpusRoot(projectRoot, pattern);
    const matcher = matchers[index];
    const previous = roots.get(root);
    roots.set(
      root,
      previous
        ? (source) => previous(source) || matcher.test(source)
        : (source) => matcher.test(source),
    );
  }
  for (const [root, matcher] of roots) {
    documents.push(
      ...(await walkMarkdown(root, projectRoot, 'custom', undefined, reporter, budget, matcher)),
    );
    if (budget && budgetExpired(budget)) break;
  }
  return documents;
}

/** Both the file-reading guide and corpus discovery use the configured workflow layout. */
export function projectKnowledgeSources(config: WorkflowProjectConfig | null) {
  const workflows = config?.workflows ?? [config?.default_workflow];
  const roots: { workflow: 'native' | 'classic'; specs: string; archive: string }[] = [];
  if (config?.native && workflows.includes('native')) {
    const base = path.posix.join(config.native.artifact_root, 'comet');
    roots.push({ workflow: 'native', specs: base + '/specs', archive: base + '/archive' });
  }
  if (config?.classic && workflows.includes('classic')) {
    const base = config.classic.artifact_layout === 'docs' ? 'docs/openspec' : 'openspec';
    roots.push({ workflow: 'classic', specs: base + '/specs', archive: base + '/changes/archive' });
  }
  const include =
    config?.knowledge?.provider === 'local' ? (config.knowledge.local?.include ?? []) : [];
  return { roots, include };
}

/** Check literal files or the fixed prefix of a glob without traversing the project. */
export async function readableKnowledgeIncludes(projectRoot: string, patterns: readonly string[]) {
  const readable = await Promise.all(
    patterns.map(async (pattern) => {
      const glob = /[*?]/u.test(pattern);
      const relative = glob
        ? relativeSource(projectRoot, customCorpusRoot(projectRoot, pattern))
        : pattern;
      if (!relative) return true;
      const result = await inspectProtectedProjectPath(projectRoot, relative, {
        label: relative,
        expected: glob ? 'directory' : 'file',
      }).catch(() => null);
      return result?.exists;
    }),
  );
  return patterns.filter((_, index) => readable[index]);
}

function archiveDateFromPath(file: string): string | undefined {
  return /(?:^|[\\/])(\d{4}-\d{2}-\d{2})-/u.exec(file)?.[1];
}

function referenceValues(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value))
    return value.filter((entry): entry is string => typeof entry === 'string');
  return [];
}

function relativeReference(projectRoot: string, value: string): string | null {
  const normalized = value.replaceAll('\\', '/').replace(/^\.\//u, '');
  if (path.posix.isAbsolute(normalized) || normalized.split('/').includes('..')) return null;
  const target = path.resolve(projectRoot, ...normalized.split('/'));
  if (!isInside(projectRoot, target)) return null;
  const relative = relativeSource(projectRoot, target);
  return SUPERPOWER_ROOTS.has(relative.slice(0, relative.lastIndexOf('/')))
    ? relative
    : [...SUPERPOWER_ROOTS].some((root) => relative === root || relative.startsWith(`${root}/`))
      ? relative
      : null;
}

async function discoverSuperpowers(
  projectRoot: string,
  archiveRoot: string,
  reporter?: ProjectKnowledgeDiagnosticReporter,
  budget?: DiscoveryBudget,
): Promise<ProjectKnowledgeDocument[]> {
  const changes = await walkDirectories(archiveRoot, projectRoot, budget, reporter);
  const references = new Set<string>();
  for (const change of changes) {
    if (budget && budgetExpired(budget)) break;
    try {
      const state = await resolveClassicStateFile(change);
      const source = relativeSource(projectRoot, state);
      const bytes = await readProtectedProjectFile(projectRoot, source, MAX_REFERENCE_BYTES, {
        label: `${relativeSource(projectRoot, state)} state`,
      });
      const parsed = parse(bytes.bytes.toString('utf8')) as Record<string, unknown>;
      for (const key of ['design_doc', 'plan', 'verification_report']) {
        for (const value of referenceValues(parsed?.[key])) {
          const relative = relativeReference(projectRoot, value);
          if (relative) references.add(relative);
        }
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        if (budget) budget.complete = false;
        report(
          reporter,
          'superpowers-state',
          `未进入检索：无法读取 Classic 归档状态 ${relativeSource(projectRoot, change)}，其引用文档当前不会参与召回。`,
        );
      }
    }
  }
  const documents: ProjectKnowledgeDocument[] = [];
  for (const relative of [...references].sort()) {
    if (budget && budgetExpired(budget)) break;
    const absolutePath = path.join(projectRoot, ...relative.split('/'));
    try {
      if (!(await protectedProjectFileExists(projectRoot, relative, { label: relative }))) continue;
      documents.push({ absolutePath, source: relative, kind: 'superpowers' });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        if (budget) budget.complete = false;
        report(reporter, 'superpowers-file', `未进入检索：无法读取归档引用的文档 ${relative}。`);
      }
    }
  }
  return documents;
}

async function walkDirectories(
  root: string,
  projectRoot: string,
  budget?: DiscoveryBudget,
  reporter?: ProjectKnowledgeDiagnosticReporter,
): Promise<string[]> {
  if (!(await safeDirectory(root, projectRoot, budget, reporter))) return [];
  const result: string[] = [];
  const visit = async (directory: string): Promise<void> => {
    if (budget && budgetExpired(budget)) return;
    let entries;
    try {
      entries = await fs.readdir(directory, { withFileTypes: true });
    } catch {
      if (budget) budget.complete = false;
      return;
    }
    for (const entry of entries) {
      if (budget && budgetExpired(budget)) return;
      if (entry.isSymbolicLink() || !entry.isDirectory()) continue;
      const target = path.join(directory, entry.name);
      if (!isInside(projectRoot, target)) continue;
      try {
        const statePath = await resolveClassicStateFile(target);
        const state = await fs.lstat(statePath);
        if (state.isFile() && !state.isSymbolicLink()) result.push(target);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
          if (budget) budget.complete = false;
          report(
            reporter,
            'corpus-read',
            `未进入检索：无法读取 Classic 归档状态 ${relativeSource(projectRoot, target)}。`,
          );
        }
      }
      await visit(target);
    }
  };
  await visit(root);
  return result.sort();
}

export async function discoverProjectKnowledgeCorpusSnapshot(
  options: ProjectKnowledgeCorpusOptions,
): Promise<ProjectKnowledgeCorpusSnapshot> {
  const projectRoot = path.resolve(options.projectRoot);
  const selectionDeadline = options.fullDiscovery ? Infinity : Date.now() + MAX_CORPUS_DISCOVERY_MS;
  const budget: DiscoveryBudget = {
    // Leave time to inspect discovered sources even when historical traversal is incomplete.
    deadline: selectionDeadline - 500,
    timedOut: false,
    complete: true,
  };
  let config: WorkflowProjectConfig | null;
  try {
    config = await readWorkflowProjectConfig(projectRoot);
  } catch (error) {
    report(
      options.reportDiagnostic,
      'config',
      `Project knowledge configuration is invalid: ${(error as Error).message}`,
    );
    return { documents: [], complete: false };
  }
  if (!config) return { documents: [], complete: true };
  if (budgetExpired(budget)) return { documents: [], complete: false };
  const localLimits = {
    maxFileMb:
      config.knowledge?.local?.max_file_mb ?? DEFAULT_WORKFLOW_KNOWLEDGE_LOCAL_CONFIG.max_file_mb,
    maxTotalMb:
      config.knowledge?.local?.max_total_mb ?? DEFAULT_WORKFLOW_KNOWLEDGE_LOCAL_CONFIG.max_total_mb,
  };
  const maxFileBytes = localLimits.maxFileMb * BYTES_PER_MB;
  const maxTotalBytes = localLimits.maxTotalMb * BYTES_PER_MB;
  const { roots, include } = projectKnowledgeSources(config);
  const documents: ProjectKnowledgeDocument[] = [];
  const historicalRoots: Array<() => Promise<ProjectKnowledgeDocument[]>> = [];
  for (const { workflow, specs, archive } of roots) {
    const archiveRoot = path.join(projectRoot, archive);
    documents.push(
      ...(await walkMarkdown(
        path.join(projectRoot, specs),
        projectRoot,
        `${workflow}-spec`,
        undefined,
        options.reportDiagnostic,
        budget,
      )),
    );
    historicalRoots.push(() =>
      walkMarkdown(
        archiveRoot,
        projectRoot,
        `${workflow}-archive`,
        undefined,
        options.reportDiagnostic,
        budget,
      ),
    );
    if (workflow === 'classic')
      historicalRoots.push(() =>
        discoverSuperpowers(projectRoot, archiveRoot, options.reportDiagnostic, budget),
      );
  }
  if (include.length) {
    documents.push(
      ...(await discoverCustomMarkdown(projectRoot, include, options.reportDiagnostic, budget)),
    );
  }
  for (const discover of historicalRoots) {
    if (budgetExpired(budget)) break;
    documents.push(...(await discover()));
  }
  budgetExpired(budget);
  const unique = new Map<string, ProjectKnowledgeDocument>();
  for (const document of documents) {
    const existing = unique.get(document.source);
    if (
      existing === undefined ||
      knowledgeDocumentKindRank(document.kind) < knowledgeDocumentKindRank(existing.kind)
    ) {
      unique.set(document.source, document);
    }
  }
  const bounded: ProjectKnowledgeDocument[] = [];
  let totalBytes = 0;
  const ordered = [...unique.values()].sort(
    (left, right) =>
      Number(
        left.kind === 'native-archive' ||
          left.kind === 'classic-archive' ||
          left.kind === 'superpowers',
      ) -
        Number(
          right.kind === 'native-archive' ||
            right.kind === 'classic-archive' ||
            right.kind === 'superpowers',
        ) ||
      knowledgeDocumentKindRank(left.kind) - knowledgeDocumentKindRank(right.kind) ||
      left.source.localeCompare(right.source),
  );
  let sizes: PromiseSettledResult<number>[] = [];
  for (const [index, document] of ordered.entries()) {
    if (Date.now() > selectionDeadline) {
      budget.complete = false;
      budget.timedOut = true;
      break;
    }
    if (index % STAT_BATCH_SIZE === 0) {
      sizes = await Promise.allSettled(
        ordered
          .slice(index, index + STAT_BATCH_SIZE)
          .map(async (entry) => (await fs.stat(entry.absolutePath)).size),
      );
    }
    const result = sizes[index % STAT_BATCH_SIZE];
    if (result.status === 'fulfilled') {
      const size = result.value;
      if (size > maxFileBytes) {
        report(
          options.reportDiagnostic,
          'corpus-bytes',
          `未进入检索：${document.source} 为 ${size} 字节，超过单文件上限 ${localLimits.maxFileMb} MB。可在 .comet/config.yaml 调整 knowledge.local.max_file_mb。`,
        );
        continue;
      }
      if (totalBytes + size > maxTotalBytes) {
        report(
          options.reportDiagnostic,
          'corpus-bytes',
          `未进入检索：加入 ${document.source} 后将超过语料总预算 ${localLimits.maxTotalMb} MB。可在 .comet/config.yaml 调整 knowledge.local.max_total_mb。`,
        );
        continue;
      }
      totalBytes += size;
      bounded.push(document);
    } else {
      budget.complete = false;
      report(
        options.reportDiagnostic,
        'corpus-read',
        `未进入检索：无法读取 ${document.source}，该文件当前不会参与召回。`,
      );
    }
  }
  if (budget.timedOut) {
    report(
      options.reportDiagnostic,
      'corpus-timeout',
      '未进入检索：语料发现超过时间预算，尚未发现的文件当前不会参与召回。',
    );
  }
  return {
    documents: bounded.sort((left, right) => left.source.localeCompare(right.source)),
    complete: budget.complete,
  };
}

export async function discoverProjectKnowledgeCorpus(
  options: ProjectKnowledgeCorpusOptions,
): Promise<readonly ProjectKnowledgeDocument[]> {
  return (await discoverProjectKnowledgeCorpusSnapshot(options)).documents;
}

export function knowledgeDocumentKindRank(kind: ProjectKnowledgeDocument['kind']): number {
  return kind === 'native-spec' || kind === 'classic-spec'
    ? 0
    : kind === 'native-archive' || kind === 'classic-archive'
      ? 1
      : kind === 'custom'
        ? 2
        : 3;
}
