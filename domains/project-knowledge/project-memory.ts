import { createHash } from 'node:crypto';
import { mkdir, open, readdir, rename, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { readFileRaceSafe } from '../../platform/fs/race-safe-read.js';

import { resolveProjectKnowledgeStorageLocation } from '../../platform/paths/project-knowledge-storage.js';
import type { AgentContextVerification } from '../agent-learning/index.js';
import { parseProjectKnowledgePath } from './records.js';

export const PROJECT_MEMORY_TYPES = [
  'fact',
  'decision',
  'pattern',
  'procedure',
  'constraint',
  'failure-resolution',
] as const;

export type ProjectMemoryType = (typeof PROJECT_MEMORY_TYPES)[number];

export const PROJECT_MEMORY_INDEX_FILE = 'MEMORY.md';
export const PROJECT_MEMORY_EXPANSION_PREFIX = 'project-memory:';
/** Context candidate id of the always-injected MEMORY.md index. */
export const PROJECT_MEMORY_INDEX_CANDIDATE_ID = 'project-memory-index';

const MEMORY_SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/u;
const MAX_TITLE_CHARS = 120;
const MAX_DESCRIPTION_CHARS = 200;
const MAX_BODY_BYTES = 16 * 1024;
const MAX_MEMORY_FILE_BYTES = MAX_BODY_BYTES + 16 * 1024;
const MAX_MEMORIES = 200;
const MAX_PATHS = 8;
const MAX_CONTEXT_ENTRIES = 120;
const MAX_CONTEXT_CHARS = 3000;
const LOCK_STALE_MS = 10_000;
const LOCK_TIMEOUT_MS = 4_000;
const LOCK_POLL_MS = 50;

interface ProjectMemoryScope {
  readonly operations?: readonly string[];
  readonly phases?: readonly string[];
  readonly verification?: readonly AgentContextVerification[];
}

export interface ProjectMemoryEntry extends ProjectMemoryScope {
  readonly slug: string;
  readonly title: string;
  readonly description: string;
  readonly type: ProjectMemoryType;
  readonly created: string;
  readonly updated: string;
  readonly paths: readonly string[];
  readonly source?: string;
  readonly workflow?: string;
  readonly change?: string;
  readonly evidence?: readonly string[];
  readonly body: string;
}

export interface ProjectMemoryIndexEntry {
  readonly slug: string;
  readonly title: string;
  readonly description: string;
}

export interface WriteProjectMemoryInput extends ProjectMemoryScope {
  readonly title: string;
  readonly text: string;
  readonly type?: ProjectMemoryType;
  readonly description?: string;
  readonly slug?: string;
  readonly paths?: readonly string[];
  readonly source?: string;
  readonly workflow?: string;
  readonly change?: string;
  readonly evidence?: readonly string[];
}

export interface WriteProjectMemoryResult {
  readonly action: 'created' | 'updated';
  readonly slug: string;
  readonly file: string;
  readonly entry: ProjectMemoryEntry;
  readonly total: number;
}

export interface ProjectMemoryStoreOptions {
  readonly cacheRoot?: string;
  readonly now?: () => Date;
}

export function isProjectMemoryType(value: unknown): value is ProjectMemoryType {
  return typeof value === 'string' && (PROJECT_MEMORY_TYPES as readonly string[]).includes(value);
}

/** Read the bounded file layer for task search without depending on the configured provider. */
export async function readProjectMemorySearchEntries(
  projectRoot: string,
  cacheRoot?: string,
): Promise<readonly ProjectMemoryEntry[]> {
  return scanProjectMemoryEntries(resolveProjectMemoryDirectory(projectRoot, cacheRoot));
}

export function resolveProjectMemoryDirectory(projectRoot: string, cacheRoot?: string): string {
  const location = resolveProjectKnowledgeStorageLocation(projectRoot, cacheRoot);
  return path.join(path.dirname(location.databasePath), 'memory');
}

function singleLine(value: string, maxChars: number): string {
  return value
    .replace(/[\r\n\t]+/gu, ' ')
    .trim()
    .slice(0, maxChars);
}

function byteLength(value: string): number {
  return Buffer.byteLength(value, 'utf8');
}

function isValidSlug(value: string): boolean {
  return MEMORY_SLUG_PATTERN.test(value);
}

function deriveMemorySlug(title: string): string {
  const words = title
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9\s-]+/gu, ' ')
    .split(/\s+/u)
    .filter(Boolean)
    .slice(0, 6)
    .join('-')
    .replace(/-+/gu, '-')
    .replace(/^-+|-+$/u, '');
  if (words.includes('-') && words.replace(/-/gu, '').length >= 3 && isValidSlug(words)) {
    return words;
  }
  return `memo-${createHash('sha256').update(title).digest('hex').slice(0, 8)}`;
}

function memoryFileName(slug: string): string {
  return `${slug}.md`;
}

function serializeMemoryDocument(entry: ProjectMemoryEntry): string {
  const frontmatter = [
    `name: ${entry.slug}`,
    `title: ${singleLine(entry.title, MAX_TITLE_CHARS)}`,
    `description: ${singleLine(entry.description, MAX_DESCRIPTION_CHARS)}`,
    `type: ${entry.type}`,
    `created: ${entry.created}`,
    `updated: ${entry.updated}`,
    `paths: ${JSON.stringify(entry.paths.map((value) => singleLine(value, 200)))}`,
    ...(['operations', 'phases', 'verification'] as const).flatMap((field) =>
      entry[field] === undefined ? [] : [field + ': ' + JSON.stringify(entry[field])],
    ),
    ...(entry.source === undefined ? [] : [`source: ${singleLine(entry.source, 200)}`]),
    ...(entry.workflow === undefined
      ? []
      : [`workflow: ${entry.workflow}`, `change: ${entry.change}`]),
    ...(entry.evidence === undefined ? [] : [`evidence: ${JSON.stringify(entry.evidence)}`]),
  ];
  return `---\n${frontmatter.join('\n')}\n---\n\n${entry.body.replace(/\r\n/gu, '\n').trim()}\n`;
}

function parseMemoryEvidence(fields: ReadonlyMap<string, string>): readonly string[] | undefined {
  const evidence = fields.get('evidence');
  const raw = evidence ?? fields.get('sourceVersions');
  if (raw === undefined) return undefined;
  try {
    const entries: unknown = JSON.parse(raw);
    if (!Array.isArray(entries) || entries.length > MAX_PATHS) return undefined;
    return [
      ...new Set(
        entries.map((entry) =>
          parseProjectKnowledgePath(evidence === undefined ? entry?.source : entry, 'evidence'),
        ),
      ),
    ];
  } catch {
    return undefined;
  }
}

function validateProjectMemoryScope(input: {
  readonly [Field in keyof ProjectMemoryScope]?: unknown;
}): ProjectMemoryScope {
  function entries(field: keyof ProjectMemoryScope): unknown[] | undefined {
    const value = input[field];
    if (value === undefined) return undefined;
    if (!Array.isArray(value) || value.length > MAX_PATHS)
      throw new Error(field + ' must contain at most ' + MAX_PATHS + ' entries');
    return value;
  }
  function text(value: unknown, field: string): string {
    if (typeof value !== 'string' || !value.trim())
      throw new Error(field + ' must contain non-empty text');
    return value.trim();
  }
  const operations = entries('operations')?.map((value) => text(value, 'operations'));
  const phases = entries('phases')?.map((value) => text(value, 'phases'));
  const verification = entries('verification')?.map((value) => {
    if (value === null || typeof value !== 'object' || !('command' in value))
      throw new Error('verification requires a command');
    const command = text(value.command, 'verification command');
    return 'expected' in value && value.expected !== undefined
      ? { command, expected: text(value.expected, 'verification expected result') }
      : { command };
  });
  return { operations, phases, verification };
}

function parseMemoryDocument(raw: string): ProjectMemoryEntry | null {
  const lines = raw.replace(/\r\n/gu, '\n').split('\n');
  if (lines[0]?.trim() !== '---') return null;
  const closing = lines.findIndex((line, index) => index > 0 && line.trim() === '---');
  if (closing <= 1) return null;
  const fields = new Map<string, string>();
  for (const line of lines.slice(1, closing)) {
    const separator = line.indexOf(':');
    if (separator <= 0) continue;
    fields.set(line.slice(0, separator).trim(), line.slice(separator + 1).trim());
  }
  const slug = fields.get('name') ?? fields.get('slug') ?? '';
  const title = fields.get('title') ?? '';
  const description = fields.get('description') ?? '';
  const type = fields.get('type') ?? '';
  const created = fields.get('created') ?? '';
  const updated = fields.get('updated') ?? created;
  if (!isValidSlug(slug) || !title || !description || !isProjectMemoryType(type)) return null;
  let paths: string[] = [];
  const rawPaths = fields.get('paths');
  if (rawPaths) {
    try {
      const parsed: unknown = JSON.parse(rawPaths);
      if (Array.isArray(parsed)) {
        paths = parsed
          .filter((entry): entry is string => typeof entry === 'string')
          .slice(0, MAX_PATHS);
      }
    } catch {
      paths = [];
    }
  }
  let scope: ProjectMemoryScope;
  try {
    const parse = (field: keyof ProjectMemoryScope): unknown => {
      const value = fields.get(field);
      return value === undefined ? undefined : JSON.parse(value);
    };
    scope = validateProjectMemoryScope({
      operations: parse('operations'),
      phases: parse('phases'),
      verification: parse('verification'),
    });
  } catch {
    return null;
  }
  const source = fields.get('source');
  const workflow = fields.get('workflow');
  const change = fields.get('change');
  if ((workflow === undefined) !== (change === undefined) || workflow === '' || change === '')
    return null;
  const evidence = parseMemoryEvidence(fields);
  return {
    slug,
    title,
    description,
    type,
    created,
    updated,
    paths,
    ...scope,
    ...(source === undefined ? {} : { source }),
    ...(workflow === undefined ? {} : { workflow, change }),
    ...(evidence === undefined ? {} : { evidence }),
    body: lines
      .slice(closing + 1)
      .join('\n')
      .trim(),
  };
}

async function atomicWrite(file: string, content: string): Promise<void> {
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(temp, content, 'utf8');
  await rename(temp, file);
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * The memory directory is shared by short-lived CLI processes and hook
 * invocations. A create-marker lock file bounds concurrent rewrites of the
 * index; a stale lock (crashed writer) is taken over after LOCK_STALE_MS.
 */
async function withProjectMemoryLock<T>(
  directory: string,
  operation: () => Promise<T>,
): Promise<T> {
  await mkdir(directory, { recursive: true });
  const lockPath = path.join(directory, '.lock');
  const deadline = Date.now() + LOCK_TIMEOUT_MS;
  for (;;) {
    try {
      const handle = await open(lockPath, 'wx');
      await handle.write(`${process.pid} ${new Date().toISOString()}`);
      await handle.close();
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      try {
        const info = await stat(lockPath);
        if (Date.now() - info.mtimeMs > LOCK_STALE_MS) {
          await unlink(lockPath).catch(() => undefined);
        }
      } catch {
        // The lock disappeared between the failed create and the stat; retry.
      }
      if (Date.now() > deadline) {
        throw new Error('项目记忆存储正被其他进程写入，请稍后重试', { cause: error });
      }
      await delay(LOCK_POLL_MS);
    }
  }
  try {
    return await operation();
  } finally {
    await unlink(lockPath).catch(() => undefined);
  }
}

async function scanProjectMemoryEntries(directory: string): Promise<readonly ProjectMemoryEntry[]> {
  let names: string[];
  try {
    names = await readdir(directory);
  } catch {
    return [];
  }
  const entries: ProjectMemoryEntry[] = [];
  for (const name of names
    .filter((name) => name.endsWith('.md') && name !== PROJECT_MEMORY_INDEX_FILE)
    .slice(0, MAX_MEMORIES)) {
    let raw: string;
    try {
      raw = (
        await readFileRaceSafe(path.join(directory, name), MAX_MEMORY_FILE_BYTES)
      ).bytes.toString('utf8');
    } catch {
      continue;
    }
    const parsed = parseMemoryDocument(raw);
    if (parsed !== null && `${parsed.slug}.md` === name) entries.push(parsed);
  }
  entries.sort((left, right) => left.slug.localeCompare(right.slug));
  return entries;
}

interface IndexDocumentEntry extends ProjectMemoryIndexEntry {
  readonly updated: string;
}

/**
 * The index is recency-ordered (newest first). Context injection reads it top
 * down under a character budget, so a tight budget drops the oldest lessons
 * instead of arbitrary ones.
 */
function renderIndexDocument(entries: readonly IndexDocumentEntry[]): string {
  const lines = [
    '# Project Memory Index',
    '',
    '<!-- Managed by comet knowledge remember. One line per durable project lesson; the full note lives in the linked file. Newest first. -->',
    '',
  ];
  const ordered = [...entries].sort(
    (left, right) =>
      right.updated.localeCompare(left.updated) || left.slug.localeCompare(right.slug),
  );
  for (const entry of ordered) {
    const title = singleLine(entry.title, MAX_TITLE_CHARS).replace(/[[\]]/gu, '');
    const description = singleLine(entry.description, MAX_DESCRIPTION_CHARS);
    lines.push(`- [${title}](${memoryFileName(entry.slug)}) — ${description}`);
  }
  return `${lines.join('\n')}\n`;
}

const INDEX_LINE_PATTERN = /^-\s+\[([^\]]+)\]\(([a-z0-9][a-z0-9-]*)\.md\)\s+—\s+(.+)$/u;

function parseIndexDocument(raw: string): readonly ProjectMemoryIndexEntry[] {
  const entries: ProjectMemoryIndexEntry[] = [];
  for (const line of raw.replace(/\r\n/gu, '\n').split('\n')) {
    const match = INDEX_LINE_PATTERN.exec(line.trim());
    if (match === null) continue;
    entries.push({
      slug: match[2],
      title: match[1].trim(),
      description: match[3].trim(),
    });
  }
  return entries;
}

function descriptionFromText(text: string): string {
  const firstLine = text
    .replace(/\r\n/gu, '\n')
    .split('\n')
    .map((line) => line.replace(/^[\s>*-]+/u, '').trim())
    .find((line) => line.length > 0);
  return singleLine(firstLine ?? '', MAX_DESCRIPTION_CHARS);
}

export async function readProjectMemoryIndex(
  projectRoot: string,
  cacheRoot?: string,
): Promise<readonly ProjectMemoryIndexEntry[]> {
  const directory = resolveProjectMemoryDirectory(projectRoot, cacheRoot);
  let raw: string;
  try {
    raw = (
      await readFileRaceSafe(path.join(directory, PROJECT_MEMORY_INDEX_FILE), 128 * 1024)
    ).bytes.toString('utf8');
  } catch {
    return [];
  }
  return parseIndexDocument(raw);
}

export async function readProjectMemory(
  projectRoot: string,
  slug: string,
  cacheRoot?: string,
): Promise<ProjectMemoryEntry | null> {
  if (!isValidSlug(slug)) return null;
  const directory = resolveProjectMemoryDirectory(projectRoot, cacheRoot);
  let raw: string;
  try {
    raw = (
      await readFileRaceSafe(path.join(directory, memoryFileName(slug)), MAX_MEMORY_FILE_BYTES)
    ).bytes.toString('utf8');
  } catch {
    return null;
  }
  const parsed = parseMemoryDocument(raw);
  return parsed?.slug === slug ? parsed : null;
}

export interface ProjectMemoryEntrySummary extends ProjectMemoryScope {
  readonly slug: string;
  readonly title: string;
  readonly description: string;
  readonly type: ProjectMemoryType;
  readonly created: string;
  readonly updated: string;
  readonly paths: readonly string[];
  readonly source?: string;
  readonly evidence?: readonly string[];
  readonly workflow?: string;
  readonly change?: string;
}

const MAX_SUMMARY_ENTRIES = 200;

export async function readProjectMemoryEntries(
  projectRoot: string,
  cacheRoot?: string,
): Promise<readonly ProjectMemoryEntrySummary[]> {
  const directory = resolveProjectMemoryDirectory(projectRoot, cacheRoot);
  const entries = await scanProjectMemoryEntries(directory);
  return [...entries]
    .sort((left, right) => right.updated.localeCompare(left.updated))
    .slice(0, MAX_SUMMARY_ENTRIES)
    .map(summarizeProjectMemory);
}

export function summarizeProjectMemory({
  body: _body,
  ...summary
}: ProjectMemoryEntry): ProjectMemoryEntrySummary {
  return summary;
}

export async function writeProjectMemory(
  projectRoot: string,
  input: WriteProjectMemoryInput,
  options: ProjectMemoryStoreOptions = {},
): Promise<WriteProjectMemoryResult> {
  const title = singleLine(input.title, MAX_TITLE_CHARS);
  if (!title) throw new Error('项目记忆标题不能为空');
  const body = input.text.replace(/\r\n/gu, '\n').trim();
  if (!body) throw new Error('项目记忆正文不能为空');
  if (byteLength(body) > MAX_BODY_BYTES) {
    throw new Error(`项目记忆正文不得超过 ${MAX_BODY_BYTES} 字节`);
  }
  const type: ProjectMemoryType = input.type ?? 'pattern';
  if (!isProjectMemoryType(type)) {
    throw new Error(`项目记忆类型必须是 ${PROJECT_MEMORY_TYPES.join(' | ')}`);
  }
  const description = singleLine(
    input.description && input.description.trim() ? input.description : descriptionFromText(body),
    MAX_DESCRIPTION_CHARS,
  );
  if (!description) throw new Error('项目记忆摘要不能为空');
  const paths = (input.paths ?? [])
    .map((value) => singleLine(value, 200))
    .filter(Boolean)
    .slice(0, MAX_PATHS);
  const scope = validateProjectMemoryScope(input);
  const source = input.source === undefined ? undefined : singleLine(input.source, 200);
  const workflow = input.workflow === undefined ? undefined : singleLine(input.workflow, 200);
  const change = input.change === undefined ? undefined : singleLine(input.change, 200);
  if ((workflow === undefined) !== (change === undefined) || workflow === '' || change === '') {
    throw new Error('项目记忆必须同时提供非空 workflow 和 change');
  }
  if (input.evidence && input.evidence.length > MAX_PATHS)
    throw new Error(`项目记忆最多引用 ${MAX_PATHS} 个来源文件`);
  const evidence = input.evidence?.map((file) => parseProjectKnowledgePath(file, 'evidence'));
  const explicitSlug = input.slug?.trim().toLowerCase();
  if (explicitSlug !== undefined && explicitSlug !== '' && !isValidSlug(explicitSlug)) {
    throw new Error('项目记忆 slug 只能包含小写字母、数字和中划线，且不超过 64 个字符');
  }

  const directory = resolveProjectMemoryDirectory(projectRoot, options.cacheRoot);
  return withProjectMemoryLock(directory, async () => {
    const existing = await scanProjectMemoryEntries(directory);
    const now = (options.now ?? (() => new Date()))().toISOString();
    let slug = explicitSlug || deriveMemorySlug(title);
    if (explicitSlug === undefined || explicitSlug === '') {
      const taken = new Set(existing.map((entry) => entry.slug));
      const base = slug.slice(0, 61);
      let candidate = slug;
      let suffix = 2;
      while (taken.has(candidate)) {
        const current = existing.find((entry) => entry.slug === candidate);
        if (current !== undefined && current.title === title) break;
        candidate = `${base}-${suffix}`;
        suffix += 1;
      }
      slug = candidate;
    }
    const previous = existing.find((entry) => entry.slug === slug);
    const references = evidence === undefined ? previous?.evidence : [...new Set(evidence)];
    if (previous === undefined && existing.length >= MAX_MEMORIES) {
      throw new Error(
        `项目记忆已达上限（${MAX_MEMORIES} 条）；请先合并或用 comet knowledge forget --memory <slug> 删除过时记忆`,
      );
    }
    const entry: ProjectMemoryEntry = {
      slug,
      title,
      description,
      type,
      created: previous?.created ?? now,
      updated: now,
      paths: input.paths === undefined ? (previous?.paths ?? paths) : paths,
      ...Object.fromEntries(
        (['operations', 'phases', 'verification'] as const).flatMap((field) => {
          const value = scope[field] ?? previous?.[field];
          return value === undefined ? [] : [[field, value]];
        }),
      ),
      ...(source === undefined && previous?.source === undefined
        ? {}
        : { source: source ?? previous?.source }),
      ...(workflow === undefined && previous?.workflow === undefined
        ? {}
        : { workflow: workflow ?? previous?.workflow, change: change ?? previous?.change }),
      ...(references === undefined ? {} : { evidence: references }),
      body,
    };
    const file = path.join(directory, memoryFileName(slug));
    await atomicWrite(file, serializeMemoryDocument(entry));
    const merged = [...existing.filter((current) => current.slug !== slug), entry];
    await atomicWrite(path.join(directory, PROJECT_MEMORY_INDEX_FILE), renderIndexDocument(merged));
    return {
      action: previous === undefined ? 'created' : 'updated',
      slug,
      file,
      entry,
      total: merged.length,
    };
  });
}

export async function removeProjectMemory(
  projectRoot: string,
  slug: string,
  cacheRoot?: string,
): Promise<boolean> {
  if (!isValidSlug(slug)) return false;
  const directory = resolveProjectMemoryDirectory(projectRoot, cacheRoot);
  return withProjectMemoryLock(directory, async () => {
    const existing = await scanProjectMemoryEntries(directory);
    const target = existing.find((entry) => entry.slug === slug);
    if (target === undefined) return false;
    await unlink(path.join(directory, memoryFileName(slug))).catch(() => undefined);
    await atomicWrite(
      path.join(directory, PROJECT_MEMORY_INDEX_FILE),
      renderIndexDocument(
        existing
          .filter((entry) => entry.slug !== slug)
          .map((entry) => ({
            slug: entry.slug,
            title: entry.title,
            description: entry.description,
            updated: entry.updated,
          })),
      ),
    );
    return true;
  });
}

export interface ProjectMemoryCompletionStatus {
  readonly count: number;
  readonly lastWriteAt?: string;
  readonly reminder: string;
}

/**
 * Structural task-end nudge surfaced by `comet task --complete`: the tool
 * response itself reminds the agent to record reusable lessons, so writing
 * does not depend on rule compliance alone.
 */
export function renderProjectMemoryCompletionReminder(
  entries: readonly { readonly updated: string }[],
): ProjectMemoryCompletionStatus {
  const lastWriteAt = entries.reduce<string | undefined>(
    (latest, entry) => (latest === undefined || entry.updated > latest ? entry.updated : latest),
    undefined,
  );
  const base =
    entries.length === 0
      ? '当前项目还没有项目记忆。'
      : `当前项目共 ${entries.length} 条项目记忆，最近写入 ${lastWriteAt}。`;
  return {
    count: entries.length,
    ...(lastWriteAt === undefined ? {} : { lastWriteAt }),
    reminder: `${base}本次任务若有验证过、可复用且尚未记录的项目经验，立即运行 comet knowledge remember <project-root> --title "<简明标题>" --text "<现象、做法、验证结果>" --type <类型> --json 写入。使用 Local 时，若本次核实了缺失或变化的模块、依赖或构建入口，按 comet knowledge record --help 引用来源记录事实。跳过猜测，无需额外扫描或运行构建。`,
  };
}

export function renderProjectMemoryIndexContext(
  entries: readonly ProjectMemoryIndexEntry[],
  language: 'zh-CN' | 'en' = 'zh-CN',
  options: { readonly complete?: boolean } = {},
): string | null {
  if (entries.length === 0) return null;
  const heading = language === 'en' ? '## Project memory index' : '## 项目记忆索引';
  const hint =
    language === 'en'
      ? 'Each line locates a recorded project lesson. Add --expand-context "project-memory:<slug>" to the same task command to read it. Check its applicability against current evidence before use.'
      : '以下每行用于定位项目经验。用同一任务参数追加 --expand-context "project-memory:<slug>" 展开，采用前根据当前证据核对适用条件。';
  const lines = [heading, hint];
  for (const entry of entries.slice(0, options.complete ? MAX_MEMORIES : MAX_CONTEXT_ENTRIES)) {
    const line = `- ${singleLine(entry.title, MAX_TITLE_CHARS)} — ${singleLine(
      entry.description,
      MAX_DESCRIPTION_CHARS,
    )} (${entry.slug})`;
    if (!options.complete && lines.join('\n').length + line.length >= MAX_CONTEXT_CHARS) break;
    lines.push(line);
  }
  const remaining = entries.length - (lines.length - 2);
  if (remaining > 0) {
    lines.push(
      language === 'en'
        ? `… ${remaining} more entries in MEMORY.md`
        : `……另有 ${remaining} 条，见 MEMORY.md`,
    );
  }
  return lines.join('\n');
}
