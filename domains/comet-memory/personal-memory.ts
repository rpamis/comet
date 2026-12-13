import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

import type { AgentExperienceEvidence } from '../agent-learning/index.js';
import {
  contextPathMatches,
  contextSelectorsMatch,
  contextTaskMatches,
  contextValueMatches,
} from '../agent-learning/index.js';

import type {
  MemoryClass,
  MemoryCorrection,
  MemoryFileProjection,
  MemoryInput,
  MemoryLanguage,
  MemoryManagementRecord,
  MemoryManagementView,
  MemoryProviderMutation,
  MemoryProviderQuery,
  MemoryQuery,
  MemoryRecord,
  MemoryRepository,
  MemoryRetrieval,
  MemoryRuntimeState,
  MemoryScope,
  MemorySettings,
  MemorySource,
  MemoryTombstone,
  PersonalEpisodeDetails,
  PersonalMemoryOptions,
  PersonalMemoryProvider,
  PersonalMemoryServiceLike,
  PersonalMemoryStatus,
} from './types.js';
import { hashMemoryText, memoryFilePath } from './repository.js';
import { validateCorrection, validateInput } from './memory-input.js';
const DEFAULT_MAX_ENTRIES = 12;
const DEFAULT_MAX_BYTES = 8 * 1024;
const DEFAULT_PROFILE_MAX_CHARS = 2000;
const DEFAULT_TASK_MAX_CHARS = 6000;
const DEFAULT_MANAGEMENT_MAX_ENTRIES = 100;
const DEFAULT_MANAGEMENT_MAX_BYTES = 32 * 1024;
const MAX_SOURCES = 8;

interface MarkdownBullet {
  readonly category: string;
  readonly text: string;
  readonly line: number;
}

interface StoredRecord extends MemoryRecord {
  readonly identity: string;
}

export class PersonalMemoryService implements PersonalMemoryServiceLike, PersonalMemoryProvider {
  private readonly repository: MemoryRepository;
  private readonly now: () => Date;
  private readonly maxEntries: number;
  private readonly maxBytes: number;
  private readonly profileMaxChars: number;
  private readonly taskMaxChars: number;
  private readonly language: MemoryLanguage;
  private readonly loadedStates = new WeakMap<MutableMemoryState, string>();

  public constructor(options: PersonalMemoryOptions) {
    this.repository = options.repository;
    this.now = options.now ?? (() => new Date());
    this.maxEntries = options.maxEntries ?? DEFAULT_MAX_ENTRIES;
    this.maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
    this.profileMaxChars = options.profileMaxChars ?? DEFAULT_PROFILE_MAX_CHARS;
    this.taskMaxChars = options.taskMaxChars ?? DEFAULT_TASK_MAX_CHARS;
    this.language = options.language ?? 'zh-CN';
  }

  public async get(id: string): Promise<MemoryRecord | null> {
    return this.repository.withLock(async () => {
      const state = await this.loadAndReconcileRecord(id);
      await this.persist(state);
      const record = state.records.find((entry) => entry.id === id);
      return record === undefined ? null : cloneRecord(record);
    });
  }

  public async remember(input: MemoryInput): Promise<MemoryRecord> {
    validateInput(input);
    const source = input.source ?? { kind: 'user' };
    return this.repository.withLock(async () => {
      const state = await this.loadAndReconcile(input.scope, input.projectKey);
      const normalizedInput: MemoryInput = {
        ...input,
        memoryType: input.memoryType ?? inferPersonalMemoryType(input),
      };
      const identity = memoryIdentity(normalizedInput);
      const normalized = normalizeText(input.text);
      const existing = state.records.find(
        (entry) =>
          entry.state !== 'superseded' &&
          entry.identity === identity &&
          normalizeText(entry.text) === normalized,
      ) as StoredRecord | undefined;
      if (existing !== undefined) {
        const refreshed = {
          ...addSource(existing, source, this.timestamp()),
          kind: 'explicit' as const,
          authority: 'explicit' as const,
          memoryType: normalizedInput.memoryType!,
          ...(normalizedInput.memoryType === 'personal-episode'
            ? { episode: normalizePersonalEpisode(normalizedInput.episode, normalizedInput) }
            : { episode: undefined }),
          state: 'proven' as const,
          source,
        };
        state.records = replaceRecord(state.records, refreshed);
        clearTombstone(state, identity, input.text);
        await this.persist(state);
        return cloneRecord(refreshed);
      }

      const record = createRecord(normalizedInput, source, this.timestamp(), identity);
      clearTombstone(state, identity, input.text);
      state.records = replaceRecord(state.records, record);
      await this.writeRecordMarkdown(state, record);
      return cloneRecord(record);
    });
  }

  public async correct(id: string, correction: MemoryCorrection): Promise<MemoryRecord> {
    validateCorrection(correction);
    return this.repository.withLock(async () => {
      const state = await this.loadAndReconcileRecord(id);
      const current = state.records.find((entry) => entry.id === id) as StoredRecord | undefined;
      const userRemoved =
        current !== undefined &&
        state.tombstones.some(
          (entry) => entry.identity === current.identity && entry.reason === 'user-remove',
        );
      if (current === undefined || (current.state === 'superseded' && !userRemoved)) {
        throw new Error(`Memory is not available: ${id}`);
      }
      if (memoryCorrectionIsUnchanged(current, correction)) {
        return cloneRecord(current);
      }
      pushHistory(state, current);
      const next = this.updateRecordValue(current, {
        ...current,
        ...correction,
        source: { kind: 'user' },
      });
      state.records = replaceRecord(state.records, next);
      clearTombstone(state, current.identity, current.text);
      await this.writeRecordMarkdown(state, next, current.text, current.category);
      return cloneRecord(next);
    });
  }

  public async remove(
    id: string,
    options: {
      readonly permanent?: boolean;
    } = {},
  ): Promise<void> {
    await this.repository.withLock(async () => {
      const state = await this.loadAndReconcileRecord(id);
      const current = state.records.find((entry) => entry.id === id) as StoredRecord | undefined;
      if (current === undefined) throw new Error(`Unknown memory: ${id}`);
      let removalProjection:
        { readonly file: string; readonly projection: MemoryFileProjection } | undefined;
      if (current.state !== 'superseded') {
        const path = this.resolveMemoryFilePath(state, current.scope, current.projectKey);
        const content = await this.readStableFile(state, path, current.scope, current.projectKey);
        const refreshed = state.records.find((entry) => entry.id === id) as
          StoredRecord | undefined;
        if (refreshed !== undefined && refreshed.state !== 'superseded') {
          pushHistory(state, refreshed);
          if (content !== null) {
            const nextContent = removeMarkdownBullet(content, current.text, current.category);
            if (nextContent !== content) {
              const confirmed = await this.readStableFile(
                state,
                path,
                refreshed.scope,
                refreshed.projectKey,
              );
              if (confirmed !== content) {
                throw new Error(`Memory file changed during update: ${path}`);
              }
            }
            removalProjection = {
              file: path,
              projection: {
                content: nextContent,
                baseHash: memoryFileHash(content),
                scope: refreshed.scope,
                ...(refreshed.projectKey === undefined ? {} : { projectKey: refreshed.projectKey }),
                queuedAt: this.timestamp(),
              },
            };
          }
        }
      }
      if (options.permanent) {
        const removedIds = state.records
          .filter(
            (entry) =>
              entry.identity === current.identity &&
              normalizedMemoryTextHash(entry.text) === normalizedMemoryTextHash(current.text),
          )
          .map((entry) => entry.id);
        state.records = state.records.filter((entry) => !removedIds.includes(entry.id));
        for (const removedId of removedIds) {
          delete state.history[removedId];
        }
      } else {
        state.records = replaceRecord(state.records, {
          ...current,
          state: 'superseded',
          updatedAt: this.timestamp(),
        });
      }
      state.tombstones = upsertTombstone(state.tombstones, {
        identity: current.identity,
        scope: current.scope,
        ...(current.projectKey === undefined ? {} : { projectKey: current.projectKey }),
        recordId: current.id,
        textHash: normalizedMemoryTextHash(current.text),
        reason: 'user-remove',
        ...(options.permanent === true ? { permanent: true } : {}),
        removedAt: this.timestamp(),
      });
      if (removalProjection === undefined) {
        await this.persist(state);
      } else {
        await this.persistWithFileProjection(
          state,
          removalProjection.file,
          removalProjection.projection,
        );
      }
    });
  }

  public async rollback(id: string): Promise<MemoryRecord> {
    return this.repository.withLock(async () => {
      const state = await this.loadAndReconcileRecord(id);
      const current = state.records.find((entry) => entry.id === id) as StoredRecord | undefined;
      const history = state.history[id] ?? [];
      const previous = history.at(-1) as StoredRecord | undefined;
      if (current === undefined || previous === undefined)
        throw new Error(`No rollback available: ${id}`);
      state.history[id] = history.slice(0, -1);
      const next = {
        ...previous,
        id,
        state: 'proven',
        updatedAt: this.timestamp(),
      } as StoredRecord;
      state.records = replaceRecord(state.records, next);
      clearTombstone(state, next.identity, next.text);
      await this.writeRecordMarkdown(
        state,
        next,
        current.state !== 'superseded' ? current.text : undefined,
        current.state !== 'superseded' ? current.category : undefined,
      );
      return cloneRecord(next);
    });
  }

  public async query(
    request: MemoryProviderQuery,
  ): Promise<import('./types.js').MemoryProviderQueryResult> {
    if (request.view === 'manage') return this.manage(request.query);
    if (request.view === 'expand') {
      if (!request.query.id) throw new Error('Memory expand requires an id');
      const record = await this.get(request.query.id);
      const available =
        record !== null &&
        (record.scope === 'global' ||
          (request.query.projectKey !== undefined &&
            record.projectKey === request.query.projectKey));
      return { kind: 'expand', record: available ? record : null };
    }
    if (request.view === 'manifest') {
      const retrieval = await this.retrieve({ ...request.query, view: 'task' });
      return {
        kind: 'manifest',
        truncated: retrieval.truncated,
        items: retrieval.records.map((record) => ({
          id: record.id,
          memoryType: record.memoryType,
          state: record.state,
          authority: record.authority,
          title: record.title ?? record.category,
          summary: record.text,
          scope: record.scope,
          ...(record.projectKey === undefined ? {} : { projectKey: record.projectKey }),
          pathPatterns: [...record.pathPatterns],
          taskTypes: [...record.taskTypes],
          operations: [...record.operations],
          phases: [...record.phases],
          evidence: record.evidence.map(cloneExperienceEvidence),
        })),
      };
    }
    return this.retrieve({ ...request.query, view: request.view });
  }

  public async apply(mutation: MemoryProviderMutation): Promise<unknown> {
    switch (mutation.operation) {
      case 'remember':
        return this.remember(mutation.input as MemoryInput);
      case 'correct': {
        const input = mutation.input as {
          readonly id: string;
          readonly correction: MemoryCorrection;
        };
        return this.correct(input.id, input.correction);
      }
      case 'forget': {
        const input = mutation.input as { readonly id: string; readonly permanent?: boolean };
        return this.remove(input.id, { permanent: input.permanent });
      }
      case 'rollback':
        return this.rollback((mutation.input as { readonly id: string }).id);
    }
  }

  public async retrieve(query: MemoryQuery): Promise<MemoryRetrieval> {
    return this.repository.withLock(async () => {
      const state = await this.loadAndReconcile(
        query.scope === 'global' ? 'global' : query.scope === 'project' ? 'project' : undefined,
        query.projectKey,
      );
      await this.persist(state);
      if (
        !state.settings.retrievalEnabled ||
        isProjectRetrievalPaused(state.settings, query.projectKey)
      ) {
        return { records: [], text: '', truncated: false, disabled: true };
      }
      if (query.view === 'combined' || query.view === 'profile' || query.view === 'task') {
        return buildContextRetrieval(
          state,
          query,
          query.profileMaxChars ?? this.profileMaxChars,
          query.taskMaxChars ?? query.maxChars ?? this.taskMaxChars,
        );
      }
      const maxEntries = boundedPositive(query.maxEntries ?? this.maxEntries, this.maxEntries);
      const maxBytes = boundedPositive(query.maxBytes ?? this.maxBytes, this.maxBytes);
      const candidates = state.records
        .filter((entry) => entry.state !== 'superseded')

        .filter((entry) => scopeMatches(entry, query))
        .filter((entry) => attributesMatch(entry, query))
        .map((entry, index) => ({ record: entry, score: scoreRecord(entry, query), index }))
        .filter(({ score }) => score > 0 || query.query === undefined)
        .sort(
          (left, right) =>
            right.score - left.score ||
            right.record.updatedAt.localeCompare(left.record.updatedAt) ||
            left.index - right.index ||
            left.record.id.localeCompare(right.record.id),
        );
      const records: MemoryRecord[] = [];
      let text = '';
      let truncated = false;
      for (const candidate of candidates) {
        if (records.length >= maxEntries) {
          truncated = true;
          break;
        }
        const nextRecord = [...records, candidate.record];
        const nextText = renderRetrieval(nextRecord);
        if (Buffer.byteLength(nextText, 'utf8') > maxBytes) {
          truncated = true;
          break;
        }
        records.push(candidate.record);
        text = nextText;
      }
      return { records: records.map(cloneRecord), text, truncated, disabled: false };
    });
  }

  public async manage(query: MemoryQuery = {}): Promise<MemoryManagementView> {
    return this.repository.withLock(async () => {
      const state = await this.loadAndReconcile(
        query.scope === 'global' ? 'global' : query.scope === 'project' ? 'project' : undefined,
        query.projectKey,
      );
      await this.persist(state);

      const matchingRecords = state.records
        .filter((entry) => scopeMatches(entry, query))
        .filter((entry) => attributesMatch(entry, query, true));
      const counts = {
        all: matchingRecords.length,
        profile: 0,
        policy: 0,
        episode: 0,
        history: 0,
        superseded: 0,
      };
      for (const entry of matchingRecords) {
        if (!isVisibleMemoryRecord(state, entry)) {
          counts.history += 1;
          if (managementStatus(state, entry) === 'superseded') counts.superseded += 1;
        } else if (entry.memoryType === 'core-profile') counts.profile += 1;
        else if (entry.memoryType === 'collaboration-policy') counts.policy += 1;
        else counts.episode += 1;
      }
      const candidates = matchingRecords
        .filter((entry) => {
          if (!query.managementFilter || query.managementFilter === 'all') return true;
          const active = isVisibleMemoryRecord(state, entry);
          if (query.managementFilter === 'current') return active;
          if (query.managementFilter === 'superseded')
            return managementStatus(state, entry) === 'superseded';
          if (query.managementFilter === 'history') return !active;
          const type = {
            profile: 'core-profile',
            policy: 'collaboration-policy',
            episode: 'personal-episode',
          }[query.managementFilter];
          return active && entry.memoryType === type;
        })
        .sort(
          (left, right) =>
            right.updatedAt.localeCompare(left.updatedAt) || left.id.localeCompare(right.id),
        );
      const maxEntries = boundedPositive(
        query.maxEntries ?? DEFAULT_MANAGEMENT_MAX_ENTRIES,
        DEFAULT_MANAGEMENT_MAX_ENTRIES,
      );
      const maxBytes = boundedPositive(
        query.maxBytes ?? DEFAULT_MANAGEMENT_MAX_BYTES,
        DEFAULT_MANAGEMENT_MAX_BYTES,
      );
      const total = candidates.length;
      const offset =
        Number.isSafeInteger(query.offset) && query.offset! >= 0
          ? Math.min(query.offset!, total)
          : 0;
      const records: MemoryManagementRecord[] = [];
      let bytes = 0;
      let nextOffset = offset;
      let requiredBytes: number | undefined;
      while (nextOffset < total && records.length < maxEntries) {
        const next = projectManagementRecord(state, candidates[nextOffset]!);
        const nextBytes = Buffer.byteLength(JSON.stringify(next), 'utf8');
        if (bytes + nextBytes > maxBytes) {
          if (nextOffset === offset) requiredBytes = nextBytes;
          break;
        }
        records.push(next);
        bytes += nextBytes;
        nextOffset += 1;
      }
      return {
        records,
        total,
        counts,
        offset,
        truncated: nextOffset < total,
        ...(nextOffset < total ? { nextOffset } : {}),
        ...(requiredBytes === undefined ? {} : { requiredBytes }),
      };
    });
  }

  public async status(): Promise<PersonalMemoryStatus> {
    const status = await this.repository.withLock(async () => {
      const state = await this.loadAndReconcile();
      await this.persist(state);
      const projectKey = this.repository.projectFileBinding?.()?.projectKey;
      const scopedRecords =
        projectKey === undefined
          ? state.records
          : state.records.filter((record) => scopeMatches(record, { projectKey }));
      const scopedTombstones =
        projectKey === undefined
          ? state.tombstones
          : state.tombstones.filter(
              (entry) => entry.scope === 'global' || entry.projectKey === projectKey,
            );
      return {
        retrievalEnabled: state.settings.retrievalEnabled,
        pausedProjects: [...state.settings.pausedRetrievalProjects],
        pausedRetrievalProjects: [...state.settings.pausedRetrievalProjects],
        files: Object.keys(state.files)
          .filter((file) => state.files[file]?.hash !== '')
          .sort(),
        provider: { provider: 'local' as const, configured: true },
        profile: { usedChars: profileUsedChars(state), maxChars: this.profileMaxChars },
        counts: {
          active: scopedRecords.filter((record) => isVisibleMemoryRecord(state, record)).length,
          proven: scopedRecords.filter((record) => isVisibleMemoryRecord(state, record)).length,
          history: scopedRecords.filter((record) => !isVisibleMemoryRecord(state, record)).length,
          tombstones: scopedTombstones.length,
        },
      };
    });
    return {
      ...status,
      remote: redactRemote((await this.repository.remote?.()) ?? null),
      sync: null,
    };
  }

  public async sync() {
    return this.repository.sync();
  }

  public async testProvider(): Promise<{ readonly ok: boolean; readonly message: string }> {
    return { ok: true, message: 'Local Provider is ready.' };
  }

  public async remote(): Promise<string | null> {
    return redactRemote((await this.repository.remote?.()) ?? null);
  }

  public async configureRemote(url: string): Promise<void> {
    if (this.repository.configureRemote === undefined)
      throw new Error('Memory Git sync is unavailable');
    await this.repository.configureRemote(url);
  }

  public async setRetrievalEnabled(enabled: boolean): Promise<void> {
    await this.updateSettings((settings) => ({ ...settings, retrievalEnabled: enabled }));
  }

  public async pauseProjectRetrieval(projectKey: string, paused: boolean): Promise<void> {
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/u.test(projectKey))
      throw new Error('Project key is invalid');
    await this.updateSettings((settings) => {
      const projects = new Set(settings.pausedRetrievalProjects);
      if (paused) projects.add(projectKey);
      else projects.delete(projectKey);
      return {
        ...settings,
        pausedRetrievalProjects: [...projects].sort(),
        pausedProjects: mergePausedProjects(new Set(settings.pausedLearningProjects), projects),
      };
    });
  }

  private async updateSettings(
    update: (settings: MemorySettings) => MemorySettings,
  ): Promise<void> {
    await this.repository.withLock(async () => {
      const state = mutableState(await this.repository.readState());
      state.settings = update(state.settings);
      await this.persist(state);
    });
  }

  private async loadAndReconcile(
    scope?: 'global' | 'project',
    projectKey?: string,
    recordId?: string,
  ): Promise<MutableMemoryState> {
    const raw = await this.repository.readState();
    const state = mutableState(raw);
    if (isDeepStrictEqual(raw, state)) this.loadedStates.set(state, JSON.stringify(state));
    if (recordId !== undefined) {
      const record = state.records.find((entry) => entry.id === recordId);
      if (!record) return state;
      scope = record.scope;
      projectKey = record.projectKey;
    }
    await this.flushPendingFileProjections(state, scope, projectKey);
    await this.prepareProjectFileBinding(state);
    const knownProjectKeys = new Set<string>();
    for (const knownProjectKey of Object.keys(state.projectFiles)) {
      knownProjectKeys.add(knownProjectKey);
    }
    const binding = this.repository.projectFileBinding?.();
    if (binding !== undefined) knownProjectKeys.add(binding.projectKey);
    for (const record of state.records) {
      if (record.scope === 'project' && record.projectKey !== undefined)
        knownProjectKeys.add(record.projectKey);
    }
    for (const file of Object.keys(state.files)) {
      const match = /^projects\/([A-Za-z0-9][A-Za-z0-9._-]*)\.md$/u.exec(file);
      if (match?.[1] !== undefined && !Object.values(state.projectFiles).includes(file)) {
        knownProjectKeys.add(match[1]);
      }
    }
    const targets =
      scope === undefined
        ? [
            { scope: 'global' as const },
            ...(projectKey === undefined ? [...knownProjectKeys] : [projectKey]).map(
              (knownProjectKey) => ({
                scope: 'project' as const,
                projectKey: knownProjectKey,
              }),
            ),
          ]
        : [{ scope, ...(scope === 'project' ? { projectKey } : {}) }];
    for (const target of targets) {
      if (target.scope === 'project' && target.projectKey === undefined) continue;
      const file = this.resolveMemoryFilePath(state, target.scope, target.projectKey);
      const content = await this.repository.readText(file);
      reconcileMarkdown(state, file, target.scope, target.projectKey, content, this.timestamp());
      if (content !== null) {
        const canonical = removeTombstonedMarkdownBullets(
          content,
          state,
          target.scope,
          target.projectKey,
        );
        if (canonical !== content) {
          await this.persistWithFileProjection(state, file, {
            content: canonical,
            baseHash: memoryFileHash(content),
            scope: target.scope,
            ...(target.projectKey === undefined ? {} : { projectKey: target.projectKey }),
            queuedAt: this.timestamp(),
          });
        }
      }
    }
    return state;
  }

  private loadAndReconcileRecord(id: string): Promise<MutableMemoryState> {
    return this.loadAndReconcile(undefined, undefined, id);
  }

  private async persist(state: MutableMemoryState): Promise<void> {
    // 空仓库仍需初始化；迁移、Markdown 编辑和使用记录变化仍会落盘。
    if (
      state.records.length > 0 &&
      this.repository.needsStateWrite?.() !== true &&
      this.loadedStates.get(state) === JSON.stringify(state)
    )
      return;
    await this.repository.writeState(state as MemoryRuntimeState);
    this.loadedStates.set(state, JSON.stringify(state));
  }

  private resolveMemoryFilePath(
    state: MutableMemoryState,
    scope: 'global' | 'project',
    projectKey: string | undefined,
  ): string {
    if (scope === 'global') return memoryFilePath(scope);
    if (projectKey === undefined) throw new Error('Project memory requires a project key');
    const binding = this.repository.projectFileBinding?.();
    return (
      state.projectFiles[projectKey] ??
      (binding?.projectKey === projectKey ? binding.path : undefined) ??
      memoryFilePath(scope, projectKey)
    );
  }

  private async prepareProjectFileBinding(state: MutableMemoryState): Promise<void> {
    const binding = this.repository.projectFileBinding?.();
    if (binding === undefined) return;
    const occupiedByAnotherProject = Object.entries(state.projectFiles).some(
      ([projectKey, file]) => projectKey !== binding.projectKey && file === binding.path,
    );
    const projectPath = occupiedByAnotherProject
      ? `projects/${binding.projectName}-${binding.projectKey.slice(-8)}.md`
      : binding.path;
    if (state.projectFiles[binding.projectKey] === undefined) {
      state.projectFiles[binding.projectKey] = projectPath;
    }
  }

  private async writeRecordMarkdown(
    state: MutableMemoryState,
    record: StoredRecord,
    previousText?: string,
    previousCategory?: string,
  ): Promise<void> {
    const file = this.resolveMemoryFilePath(state, record.scope, record.projectKey);
    const existing = await this.readStableFile(state, file, record.scope, record.projectKey);
    const next = previousText
      ? replaceMarkdownBullet(
          existing ?? '',
          previousText,
          record.text,
          record.category,
          previousCategory,
          record.scope,
          this.language,
        )
      : appendMarkdownBullet(
          existing ?? '',
          record.category,
          record.text,
          record.scope,
          this.language,
        );
    if (next !== existing) {
      const confirmed = await this.readStableFile(state, file, record.scope, record.projectKey);
      if (confirmed !== existing) throw new Error(`Memory file changed during update: ${file}`);
    }
    await this.persistWithFileProjection(state, file, {
      content: next,
      baseHash: memoryFileHash(existing),
      scope: record.scope,
      ...(record.projectKey === undefined ? {} : { projectKey: record.projectKey }),
      queuedAt: this.timestamp(),
    });
  }

  private async persistWithFileProjection(
    state: MutableMemoryState,
    file: string,
    projection: MemoryFileProjection,
  ): Promise<void> {
    state.pendingFileProjections[file] = projection;
    state.files[file] = fileState(projection.content, projection.queuedAt);
    if (projection.scope === 'project' && projection.projectKey !== undefined) {
      state.projectFiles[projection.projectKey] = file;
    }
    await this.persist(state);
    try {
      await this.flushPendingFileProjections(state, projection.scope, projection.projectKey);
    } catch {
      // The mutation and its idempotency key are already authoritative. The durable
      // projection remains pending on disk and is replayed before the next reconcile.
    }
  }

  private async flushPendingFileProjections(
    state: MutableMemoryState,
    scope?: 'global' | 'project',
    projectKey?: string,
  ): Promise<void> {
    const pending = Object.entries(state.pendingFileProjections).filter(([, projection]) =>
      scope === undefined && projectKey === undefined
        ? true
        : scopeMatches(projection, { scope, projectKey }),
    );
    if (pending.length === 0) return;
    for (const [file, projection] of pending) {
      const current = await this.repository.readText(file);
      const currentHash = memoryFileHash(current);
      const targetHash = hashMemoryText(projection.content);
      if (currentHash !== targetHash && currentHash === projection.baseHash) {
        await this.repository.writeText(file, projection.content);
      }
    }
    for (const [file] of pending) delete state.pendingFileProjections[file];
    await this.persist(state);
  }

  private async readStableFile(
    state: MutableMemoryState,
    file: string,
    scope: 'global' | 'project',
    projectKey: string | undefined,
  ): Promise<string | null> {
    const content = await this.repository.readText(file);
    const expectedHash = state.files[file]?.hash;
    if (expectedHash !== undefined && memoryFileHash(content) !== expectedHash) {
      reconcileMarkdown(state, file, scope, projectKey, content, this.timestamp());
      await this.persist(state);
      throw new Error(`Memory file changed during update: ${file}`);
    }
    return content;
  }

  private updateRecordValue(current: StoredRecord, input: MemoryInput): StoredRecord {
    const source = input.source ?? current.source;
    const nextInput: MemoryInput = {
      scope: input.scope,
      projectKey: input.projectKey,
      memoryClass: input.memoryClass ?? current.memoryClass,
      title: input.title ?? current.title,
      reason: input.reason ?? current.reason,
      category: input.category ?? current.category,
      text: input.text ?? current.text,
      memoryType: input.memoryType ?? current.memoryType,
      tags: input.tags ?? current.tags,
      pathPatterns: input.pathPatterns ?? current.pathPatterns,
      taskTypes: input.taskTypes ?? current.taskTypes,
      operations: input.operations ?? current.operations,
      phases: input.phases ?? current.phases,
      episode: input.episode ?? current.episode,
      candidateKey: input.candidateKey ?? current.candidateKey,
      language: input.language ?? current.language,
      source,
    };
    return {
      ...current,
      identity: memoryIdentity(nextInput),
      memoryClass: nextInput.memoryClass,
      ...(nextInput.title === undefined ? {} : { title: nextInput.title }),
      ...(nextInput.reason === undefined ? {} : { reason: nextInput.reason }),
      category: nextInput.category,
      text: nextInput.text,
      tags: normalizeArray(nextInput.tags),
      pathPatterns: normalizeArray(nextInput.pathPatterns),
      taskTypes: normalizeArray(nextInput.taskTypes),
      operations: normalizeArray(nextInput.operations),
      phases: normalizeArray(nextInput.phases),
      kind: 'explicit',
      authority: 'explicit',
      state: 'proven',
      source,
      sources: mergeSources(current.sources, [source]),
      evidence: mergeMemoryEvidence(
        current.evidence,
        normalizeMemoryEvidence(nextInput.evidence, source, nextInput.text, this.timestamp()),
      ),
      memoryType: nextInput.memoryType ?? current.memoryType,
      ...((nextInput.memoryType ?? current.memoryType) === 'personal-episode'
        ? { episode: normalizePersonalEpisode(nextInput.episode, nextInput) }
        : { episode: undefined }),
      updatedAt: this.timestamp(),
    };
  }

  private timestamp(): string {
    return this.now().toISOString();
  }
}

interface MutableMemoryState extends Omit<
  MemoryRuntimeState,
  | 'records'
  | 'history'
  | 'tombstones'
  | 'settings'
  | 'files'
  | 'projectFiles'
  | 'pendingFileProjections'
> {
  records: StoredRecord[];
  history: Record<string, StoredRecord[]>;
  tombstones: MemoryTombstone[];
  settings: MemorySettings;
  files: Record<string, { hash: string; observedAt: string }>;
  projectFiles: Record<string, string>;
  pendingFileProjections: Record<string, MemoryFileProjection>;
}

function mutableState(raw: MemoryRuntimeState): MutableMemoryState {
  const normalizeRecord = (entry: MemoryRecord): StoredRecord => {
    const memoryType = entry.memoryType ?? inferPersonalMemoryType(entry, entry.kind);
    const normalized = {
      ...entry,
      phases: [...(entry.phases ?? [])],
      authority: entry.authority ?? entry.kind,
      evidence: (entry.evidence ?? []).map(cloneExperienceEvidence),
      memoryType,
      ...(memoryType === 'personal-episode'
        ? { episode: normalizePersonalEpisode(entry.episode, entry) }
        : {}),
    };
    if (entry.scope === 'global' && entry.projectKey !== undefined) {
      const { projectKey, ...withoutProjectKey } = normalized;
      void projectKey;
      return { ...withoutProjectKey, identity: memoryIdentity(withoutProjectKey) };
    }
    return { ...normalized, identity: memoryIdentity(normalized) };
  };
  return {
    version: 3,
    records: raw.records.map(normalizeRecord),
    history: Object.fromEntries(
      Object.entries(raw.history).map(([id, entries]) => [id, entries.map(normalizeRecord)]),
    ),
    tombstones: normalizeTombstones(raw),
    settings: {
      learningEnabled: raw.settings.learningEnabled,
      retrievalEnabled: raw.settings.retrievalEnabled,
      pausedProjects: [...raw.settings.pausedProjects],
      pausedLearningProjects: [
        ...(raw.settings.pausedLearningProjects ?? raw.settings.pausedProjects ?? []),
      ],
      pausedRetrievalProjects: [
        ...(raw.settings.pausedRetrievalProjects ?? raw.settings.pausedProjects ?? []),
      ],
    },
    files: { ...raw.files },
    projectFiles: { ...(raw.projectFiles ?? {}) },
    pendingFileProjections: { ...(raw.pendingFileProjections ?? {}) },
  };
}

function activeMemoryState(record: MemoryRecord): 'proven' | 'superseded' {
  return record.state === 'superseded' ? 'superseded' : 'proven';
}

function cloneRecord(record: MemoryRecord): MemoryRecord {
  return {
    ...record,
    state: activeMemoryState(record),
    tags: [...record.tags],
    pathPatterns: [...record.pathPatterns],
    taskTypes: [...record.taskTypes],
    operations: [...record.operations],
    phases: [...record.phases],
    evidence: record.evidence.map(cloneExperienceEvidence),
    ...(record.episode === undefined ? {} : { episode: { ...record.episode } }),
    source: { ...record.source },
    sources: record.sources.map((source) => ({ ...source })),
  };
}

function managementStatus(
  state: MutableMemoryState,
  record: StoredRecord,
): MemoryManagementRecord['status'] {
  const tombstoned = state.tombstones.some((entry) => tombstoneMatchesRecord(entry, record));
  return tombstoned ? 'tombstoned' : activeMemoryState(record);
}

function projectManagementRecord(
  state: MutableMemoryState,
  record: StoredRecord,
): MemoryManagementRecord {
  return {
    id: record.id,
    scope: record.scope,
    ...(record.projectKey === undefined ? {} : { projectKey: record.projectKey }),
    memoryClass: record.memoryClass ?? inferMemoryClass(record),
    ...(record.title === undefined ? {} : { title: record.title }),
    ...(record.reason === undefined ? {} : { reason: record.reason }),
    category: record.category,
    text: record.text,
    tags: [...record.tags],
    pathPatterns: [...record.pathPatterns],
    taskTypes: [...record.taskTypes],
    operations: [...record.operations],
    phases: [...record.phases],
    ...(record.language === undefined ? {} : { language: record.language }),
    kind: record.kind,
    authority: record.authority,
    evidence: record.evidence.map(cloneExperienceEvidence),
    ...(record.episode === undefined ? {} : { episode: { ...record.episode } }),
    memoryType: record.memoryType,
    applicationCount: record.applicationCount,
    ...(record.lastAppliedAt === undefined ? {} : { lastAppliedAt: record.lastAppliedAt }),
    status: managementStatus(state, record),
    sourceKind: record.source.kind,
    lastConfirmedAt: record.updatedAt,
    updatedAt: record.updatedAt,
    canRollback: (state.history[record.id]?.length ?? 0) > 0,
  };
}

function isVisibleMemoryRecord(state: MutableMemoryState, record: StoredRecord): boolean {
  if (record.state === 'superseded') return false;
  return !state.tombstones.some((entry) => tombstoneMatchesRecord(entry, record));
}

function createRecord(
  input: MemoryInput,
  source: MemorySource,
  timestamp: string,
  identity: string,
): StoredRecord {
  const memoryType = input.memoryType ?? inferPersonalMemoryType(input);
  return {
    id: createHash('sha256')
      .update(`${identity}\n${normalizeText(input.text)}\n${randomUUID()}`)
      .digest('hex')
      .slice(0, 24),
    identity,
    scope: input.scope,
    ...(input.projectKey === undefined ? {} : { projectKey: input.projectKey }),
    memoryClass: input.memoryClass ?? inferMemoryClass(input),
    ...(input.title === undefined ? {} : { title: input.title.trim() }),
    ...(input.reason === undefined ? {} : { reason: input.reason.trim() }),
    category: input.category.trim(),
    text: input.text.trim(),
    tags: normalizeArray(input.tags),
    pathPatterns: normalizeArray(input.pathPatterns),
    taskTypes: normalizeArray(input.taskTypes),
    operations: normalizeArray(input.operations),
    phases: normalizeArray(input.phases),
    ...(input.candidateKey === undefined ? {} : { candidateKey: input.candidateKey }),
    ...(input.language === undefined ? {} : { language: input.language }),
    kind: 'explicit',
    authority: 'explicit',
    evidence: normalizeMemoryEvidence(input.evidence, source, input.text, timestamp),
    memoryType,
    ...(memoryType === 'personal-episode'
      ? { episode: normalizePersonalEpisode(input.episode, input) }
      : {}),
    state: 'proven',
    applicationCount: 0,
    source,
    sources: [source],
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

function addSource(record: StoredRecord, source: MemorySource, timestamp: string): StoredRecord {
  return {
    ...record,
    source: record.source,
    sources: mergeSources(record.sources, [source]),
    evidence: mergeMemoryEvidence(
      record.evidence,
      normalizeMemoryEvidence(undefined, source, record.text, timestamp),
    ),
    updatedAt: timestamp,
  };
}

function mergeSources(
  current: readonly MemorySource[],
  additions: readonly MemorySource[],
): MemorySource[] {
  const result = [...current];
  for (const source of additions) {
    if (result.some((entry) => JSON.stringify(entry) === JSON.stringify(source))) continue;
    result.push(source);
  }
  return result.slice(-MAX_SOURCES);
}

function normalizeMemoryEvidence(
  values: readonly AgentExperienceEvidence[] | undefined,
  source: MemorySource,
  text: string,
  _timestamp: string,
): AgentExperienceEvidence[] {
  const sourceLabel = source.label ?? source.changeId ?? source.workflow ?? source.projectKey;
  const digest = createHash('sha256')
    .update(JSON.stringify({ source, text: normalizeText(text) }))
    .digest('hex');
  const inferred: AgentExperienceEvidence = {
    id: `memory-evidence:${digest.slice(0, 20)}`,
    kind: source.kind === 'user' ? 'user' : source.kind === 'repository' ? 'source' : 'outcome',
    summary: text.slice(0, 500),
    ...(sourceLabel === undefined ? {} : { source: sourceLabel }),
    digest,
    success: true,
  };
  return mergeMemoryEvidence(values ?? [], [inferred]);
}

function mergeMemoryEvidence(
  current: readonly AgentExperienceEvidence[],
  additions: readonly AgentExperienceEvidence[],
): AgentExperienceEvidence[] {
  const merged = new Map<string, AgentExperienceEvidence>();
  for (const evidence of [...current, ...additions]) {
    const clone = cloneExperienceEvidence(evidence);
    merged.set(clone.digest ?? clone.id, clone);
  }
  return [...merged.values()].slice(-32);
}

function cloneExperienceEvidence(evidence: AgentExperienceEvidence): AgentExperienceEvidence {
  return { ...evidence };
}

function replaceRecord(records: readonly StoredRecord[], next: StoredRecord): StoredRecord[] {
  let found = false;
  const updated = records.map((entry) => {
    if (entry.id !== next.id) return entry;
    found = true;
    return next;
  });
  return found ? updated : [...updated, next];
}

function pushHistory(state: MutableMemoryState, record: StoredRecord): void {
  state.history[record.id] = [...(state.history[record.id] ?? []), { ...record }].slice(-10);
}

function normalizeText(value: string): string {
  return value.normalize('NFC').replace(/\s+/gu, ' ').trim().toLocaleLowerCase();
}

function normalizeArray(values: readonly string[] | undefined): string[] {
  return [...new Set((values ?? []).map((value) => value.trim()).filter(Boolean))].sort();
}

function memoryIdentity(
  input: Pick<
    MemoryInput,
    | 'scope'
    | 'projectKey'
    | 'memoryType'
    | 'memoryClass'
    | 'category'
    | 'tags'
    | 'pathPatterns'
    | 'taskTypes'
    | 'operations'
    | 'phases'
    | 'candidateKey'
  >,
): string {
  const semanticIdentity =
    input.candidateKey === undefined
      ? ['category', normalizeText(input.category)]
      : ['candidate', input.candidateKey];
  return JSON.stringify([
    input.scope,
    input.scope === 'project' ? (input.projectKey ?? '') : '',
    input.memoryType ?? '',
    input.memoryClass ?? inferMemoryClass(input),
    semanticIdentity,
    normalizeArray(input.tags),
    normalizeArray(input.pathPatterns),
    normalizeArray(input.taskTypes),
    normalizeArray(input.operations),
    normalizeArray(input.phases),
  ]);
}

function fileState(content: string, timestamp: string): { hash: string; observedAt: string } {
  return { hash: hashMemoryText(content), observedAt: timestamp };
}

function memoryFileHash(content: string | null): string {
  return content === null ? '' : hashMemoryText(content);
}

function parseMarkdown(content: string): MarkdownBullet[] {
  const lines = content.replace(/\r\n?/gu, '\n').split('\n');
  let category = '其他';
  const bullets: MarkdownBullet[] = [];
  lines.forEach((line, index) => {
    const heading = /^(?:#{2,6})\s+(.+?)\s*#*\s*$/u.exec(line);
    if (heading) category = heading[1].trim();
    const bullet = /^\s*[-*+]\s+(.+?)\s*$/u.exec(line);
    if (bullet && bullet[1].trim().length > 0)
      bullets.push({ category, text: bullet[1].trim(), line: index });
  });
  return bullets;
}

function hasReadingConditions(record: MemoryRecord) {
  return Boolean(
    record.pathPatterns.length ||
    record.taskTypes.length ||
    record.operations.length ||
    record.phases?.length,
  );
}

/** Match editable bullets the same way as reconciliation. Headings and line numbers may change. */
export function memoryReadingConditions(content: string, records: readonly MemoryRecord[]) {
  const byText = new Map<string, MemoryRecord[]>();
  for (const record of records) {
    if (record.state === 'superseded') continue;
    const key = normalizeText(record.text);
    const matches = byText.get(key) ?? [];
    matches.push(record);
    byText.set(key, matches);
  }
  return parseMarkdown(content).flatMap(({ category, text, line }) => {
    const matches = byText.get(normalizeText(text)) ?? [];
    const sameHeading = matches.filter(
      (entry) => normalizeText(entry.category) === normalizeText(category),
    );
    return (sameHeading.length ? sameHeading : matches)
      .filter(hasReadingConditions)
      .map(({ pathPatterns: paths, taskTypes: tasks, operations, phases = [] }) => ({
        line: line + 1,
        paths,
        tasks,
        operations,
        phases,
      }));
  });
}

/** A stale file needs an explicit provider read. Locating sources must not repair it or expose it. */
export async function inspectMemoryForReading(
  memory: MemoryRuntimeState,
  readText: () => Promise<string | null>,
  scope: MemoryScope,
  projectKey?: string,
) {
  const records = memory.records.filter((entry) => scopeMatches(entry, { scope, projectKey }));
  const hasTombstones = memory.tombstones?.some(
    (entry) => entry.scope === scope && entry.projectKey === projectKey,
  );
  const conditional = records.some(hasReadingConditions);
  if (!hasTombstones && !conditional) return [];
  const content = await readText();
  if (content === null) return null;
  if (hasTombstones) {
    const state = mutableState(memory);
    if (removeTombstonedMarkdownBullets(content, state, scope, projectKey) !== content) return null;
  }
  return conditional ? memoryReadingConditions(content, records) : [];
}

function reconcileMarkdown(
  state: MutableMemoryState,
  file: string,
  scope: 'global' | 'project',
  projectKey: string | undefined,
  content: string | null,
  timestamp: string,
): void {
  const hash = content === null ? '' : hashMemoryText(content);
  const previous = state.files[file]?.hash;
  if (previous === hash) return;
  const bullets = content === null ? [] : parseMarkdown(content);
  const known = state.records.filter(
    (entry) => entry.scope === scope && entry.projectKey === projectKey,
  );
  for (const record of known) {
    if (record.state === 'superseded') continue;
    const stillPresent = bullets.some(
      (bullet) => normalizeText(bullet.text) === normalizeText(record.text),
    );
    if (!stillPresent) {
      pushHistory(state, record);
      state.records = replaceRecord(state.records, {
        ...record,
        state: 'superseded',
        updatedAt: timestamp,
      });
      state.tombstones = upsertTombstone(state.tombstones, {
        identity: record.identity,
        scope: record.scope,
        ...(record.projectKey === undefined ? {} : { projectKey: record.projectKey }),
        recordId: record.id,
        textHash: normalizedMemoryTextHash(record.text),
        reason: 'markdown-delete',
        removedAt: timestamp,
      });
    }
  }
  const seen = new Set<string>();
  for (const bullet of bullets) {
    const normalized = normalizeText(bullet.text);
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    if (isTombstonedMarkdownText(state.tombstones, scope, projectKey, bullet.text)) continue;
    const matched = known.find(
      (record) => record.state !== 'superseded' && normalizeText(record.text) === normalized,
    ) as StoredRecord | undefined;
    if (matched !== undefined) {
      if (normalizeText(matched.category) !== normalizeText(bullet.category)) {
        pushHistory(state, matched);
        const input: MemoryInput = {
          scope,
          ...(projectKey ? { projectKey } : {}),
          memoryType: matched.memoryType,
          memoryClass: matched.memoryClass,
          category: bullet.category,
          text: bullet.text,
          tags: matched.tags,
          pathPatterns: matched.pathPatterns,
          taskTypes: matched.taskTypes,
          operations: matched.operations,
          phases: matched.phases,
          source: { kind: 'user' },
        };
        state.records = replaceRecord(state.records, {
          ...matched,
          identity: memoryIdentity(input),
          category: bullet.category,
          kind: 'explicit',
          source: { kind: 'user' },
          sources: mergeSources(matched.sources, [{ kind: 'user' }]),
          updatedAt: timestamp,
        });
        clearTombstone(state, matched.identity, matched.text);
      }
      continue;
    }
    const input: MemoryInput = {
      scope,
      ...(projectKey ? { projectKey } : {}),
      memoryType: inferPersonalMemoryType({ scope, category: bullet.category }, 'explicit'),
      category: bullet.category,
      text: bullet.text,
    };
    const identity = memoryIdentity(input);
    clearTombstone(state, identity, input.text);
    const record = createRecord(input, input.source ?? { kind: 'user' }, timestamp, identity);
    state.records.push(record);
  }
  state.files[file] = { hash, observedAt: timestamp };
}

function removeTombstonedMarkdownBullets(
  content: string,
  state: MutableMemoryState,
  scope: 'global' | 'project',
  projectKey: string | undefined,
): string {
  const removedLines = new Set(
    parseMarkdown(content)
      .filter(
        (bullet) =>
          isTombstonedMarkdownText(state.tombstones, scope, projectKey, bullet.text) &&
          !state.records.some(
            (record) =>
              isVisibleMemoryRecord(state, record) &&
              record.scope === scope &&
              record.projectKey === projectKey &&
              normalizeText(record.category) === normalizeText(bullet.category) &&
              normalizeText(record.text) === normalizeText(bullet.text),
          ),
      )
      .map((bullet) => bullet.line),
  );
  if (removedLines.size === 0) return content;
  return content
    .replace(/\r\n?/gu, '\n')
    .split('\n')
    .filter((_line, index) => !removedLines.has(index))
    .join('\n');
}

function appendMarkdownBullet(
  content: string,
  category: string,
  text: string,
  scope: 'global' | 'project',
  language: MemoryLanguage,
): string {
  const heading = `## ${category.trim()}`;
  if (content.trim().length === 0) {
    const title =
      scope === 'global'
        ? language === 'en'
          ? '# Personal Profile'
          : '# 个人画像'
        : language === 'en'
          ? '# Project Memory'
          : '# 项目记忆';
    return `${title}\n\n${heading}\n\n- ${text.trim()}\n`;
  }
  const lines = content.replace(/\r\n?/gu, '\n').split('\n');
  const headingIndex = lines.findIndex(
    (line) =>
      normalizeText(line.replace(/^#{2,6}\s+/u, '')) === normalizeText(category) &&
      /^#{2,6}\s+/u.test(line),
  );
  if (headingIndex === -1) {
    const prefix = content.endsWith('\n') ? content : `${content}\n`;
    return `${prefix}\n${heading}\n\n- ${text.trim()}\n`;
  }
  let insertAt = lines.length;
  for (let index = headingIndex + 1; index < lines.length; index += 1) {
    if (/^#{1,6}\s+/u.test(lines[index] ?? '')) {
      insertAt = index;
      break;
    }
  }
  lines.splice(insertAt, 0, `- ${text.trim()}`);
  return `${lines.join('\n').replace(/\n*$/u, '')}\n`;
}

function replaceMarkdownBullet(
  content: string,
  previousText: string,
  nextText: string,
  category: string,
  previousCategory: string | undefined,
  scope: 'global' | 'project',
  language: MemoryLanguage,
): string {
  const lines = content.replace(/\r\n?/gu, '\n').split('\n');
  const index = lines.findIndex((line) => {
    const bullet = /^\s*([-*+])\s+(.+?)\s*$/u.exec(line);
    return bullet !== null && normalizeText(bullet[2]) === normalizeText(previousText);
  });
  if (index >= 0) {
    if (
      previousCategory !== undefined &&
      normalizeText(previousCategory) !== normalizeText(category)
    ) {
      lines.splice(index, 1);
      return appendMarkdownBullet(
        `${lines.join('\n').replace(/\n*$/u, '')}\n`,
        category,
        nextText,
        scope,
        language,
      );
    }
    const marker = /^\s*([-*+])\s+/u.exec(lines[index] ?? '')?.[1] ?? '-';
    lines[index] = `${marker} ${nextText.trim()}`;
    return `${lines.join('\n').replace(/\n*$/u, '')}\n`;
  }
  return appendMarkdownBullet(content, category, nextText, scope, language);
}

function removeMarkdownBullet(content: string, text: string, category?: string): string {
  const lines = content.replace(/\r\n?/gu, '\n').split('\n');
  let currentCategory = '其他';
  const index = lines.findIndex((line) => {
    const heading = /^(?:#{2,6})\s+(.+?)\s*#*\s*$/u.exec(line);
    if (heading) {
      currentCategory = heading[1].trim();
      return false;
    }
    const bullet = /^\s*[-*+]\s+(.+?)\s*$/u.exec(line);
    return (
      bullet !== null &&
      normalizeText(bullet[1]) === normalizeText(text) &&
      (category === undefined || normalizeText(currentCategory) === normalizeText(category))
    );
  });
  if (index < 0) return content;
  lines.splice(index, 1);
  return `${lines.join('\n').replace(/\n*$/u, '')}\n`;
}

function buildContextRetrieval(
  state: MutableMemoryState,
  query: MemoryQuery,
  profileMaxChars: number,
  taskMaxChars: number,
): MemoryRetrieval {
  const active = state.records.filter((entry) => entry.state !== 'superseded');
  const profileCandidates = active
    .filter(isUserProfileRecord)
    .sort(
      (left, right) =>
        profilePriority(left) - profilePriority(right) || compareRecords(left, right, query),
    );
  const profileSelection = selectWithinChars(profileCandidates, profileMaxChars);
  const profileIds = new Set(profileSelection.records.map((entry) => entry.id));

  const taskSelection =
    query.view === 'profile'
      ? { records: [] as StoredRecord[], truncated: false }
      : selectWithinChars(
          active
            .filter((entry) => !profileIds.has(entry.id))
            .filter((entry) => scopeMatches(entry, query))
            .filter((entry) => attributesMatch(entry, query))
            .map((entry) => ({ record: entry, score: scoreRecord(entry, query) }))
            .filter(({ score }) => score > 0 || query.query === undefined)
            .sort(
              (left, right) =>
                right.score - left.score || compareRecords(left.record, right.record, query),
            )
            .map(({ record }) => record),
          taskMaxChars,
        );

  const profileText = renderRetrieval(profileSelection.records);
  const taskText = renderRetrieval(taskSelection.records);
  const sections = [
    profileText ? `## User Profile\n${profileText}` : '',
    taskText ? `## Relevant personal memory\n${taskText}` : '',
  ].filter(Boolean);
  return {
    records: [...profileSelection.records, ...taskSelection.records].map(cloneRecord),
    text: sections.join('\n\n'),
    truncated: profileSelection.truncated || taskSelection.truncated,
    disabled: false,
    profileRecords: profileSelection.records.map(cloneRecord),
    profileText,
    taskRecords: taskSelection.records.map(cloneRecord),
    taskText,
    profileTruncated: profileSelection.truncated,
    taskTruncated: taskSelection.truncated,
  };
}

function profileUsedChars(state: MutableMemoryState): number {
  const records = state.records
    .filter((entry) => entry.state !== 'superseded')

    .filter(isUserProfileRecord)
    .sort(
      (left, right) =>
        profilePriority(left) - profilePriority(right) ||
        compareRecords(left, right, { view: 'profile' }),
    );
  return unicodeLength(renderRetrieval(records));
}

function isUserProfileRecord(record: StoredRecord): boolean {
  if (record.scope !== 'global' || record.memoryType !== 'core-profile') return false;
  if (
    record.pathPatterns.length > 0 ||
    record.taskTypes.length > 0 ||
    record.operations.length > 0 ||
    record.phases.length > 0
  )
    return false;
  const memoryClass = record.memoryClass ?? inferMemoryClass(record);
  return (
    memoryClass === 'user-fact' ||
    memoryClass === 'user-preference' ||
    memoryClass === 'collaboration-habit'
  );
}

function profilePriority(record: StoredRecord): number {
  switch (record.memoryClass ?? inferMemoryClass(record)) {
    case 'user-fact':
      return 0;
    case 'user-preference':
      return 1;
    case 'collaboration-habit':
      return 2;
    default:
      return 3;
  }
}

function inferMemoryClass(
  value: Pick<MemoryInput, 'scope' | 'category' | 'memoryClass'>,
): MemoryClass {
  if (value.memoryClass !== undefined) return value.memoryClass;
  if (value.scope === 'project') return 'project-convention';
  if (/(?:用户事实|身份|姓名|角色|时区|user\s*fact|identity|timezone)/iu.test(value.category))
    return 'user-fact';
  if (/(?:协作|习惯|workflow|collaboration|habit)/iu.test(value.category))
    return 'collaboration-habit';
  return 'user-preference';
}

function inferPersonalMemoryType(
  value: Pick<MemoryInput, 'scope' | 'category' | 'memoryClass'>,
  kind: 'explicit' | 'inferred' = 'explicit',
): MemoryRecord['memoryType'] {
  const memoryClass = value.memoryClass ?? inferMemoryClass(value);
  if (kind === 'inferred') {
    return memoryClass === 'collaboration-habit' || memoryClass === 'project-convention'
      ? 'collaboration-policy'
      : 'personal-episode';
  }
  return memoryClass === 'user-fact' || memoryClass === 'user-preference'
    ? 'core-profile'
    : 'collaboration-policy';
}

function selectWithinChars(
  candidates: readonly StoredRecord[],
  maxChars: number,
): { records: StoredRecord[]; truncated: boolean } {
  const records: StoredRecord[] = [];
  let truncated = false;
  for (const candidate of candidates) {
    const next = [...records, candidate];
    if (unicodeLength(renderRetrieval(next)) > boundedPositive(maxChars, DEFAULT_TASK_MAX_CHARS)) {
      truncated = true;
      continue;
    }
    records.push(candidate);
  }
  return { records, truncated };
}

function compareRecords(left: StoredRecord, right: StoredRecord, _query: MemoryQuery): number {
  return right.updatedAt.localeCompare(left.updatedAt) || left.id.localeCompare(right.id);
}

function unicodeLength(value: string): number {
  return Array.from(value).length;
}

function scopeMatches(
  record: Pick<StoredRecord, 'scope' | 'projectKey'>,
  query: MemoryQuery,
): boolean {
  if (query.scope !== undefined && record.scope !== query.scope) return false;
  if (record.scope === 'project' && record.projectKey !== query.projectKey) return false;
  if (record.scope === 'global' && query.scope === 'project') return false;
  return true;
}

function attributesMatch(record: StoredRecord, query: MemoryQuery, management = false): boolean {
  if (
    !contextSelectorsMatch(
      {
        paths: record.pathPatterns,
        tasks: record.taskTypes,
        operations: record.operations,
        phases: record.phases,
      },
      query,
      management,
    )
  )
    return false;
  if (query.category !== undefined && !matchesAny([record.category], query.category)) return false;
  if (query.tags !== undefined && !query.tags.every((tag) => matchesAny(record.tags, tag)))
    return false;
  if (query.query !== undefined) {
    const terms = query.query.split(/\s+/u).map(normalizeText).filter(Boolean);
    if (terms.length > 0) {
      const haystack = normalizeText([record.category, record.text, ...record.tags].join(' '));
      if (!terms.every((term) => haystack.includes(term))) return false;
    }
  }
  return true;
}

function matchesAny(values: readonly string[], value: string): boolean {
  const normalized = normalizeText(value);
  return values.some((entry) => {
    const candidate = normalizeText(entry);
    if (candidate === normalized || candidate.includes(normalized)) return true;
    if (!candidate.includes('*')) return false;
    const pattern = `^${candidate.split('*').map(escapeRegExp).join('.*')}$`;
    return new RegExp(pattern, 'u').test(normalized);
  });
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

function scoreRecord(record: StoredRecord, query: MemoryQuery): number {
  let score = record.kind === 'explicit' ? 100 : 60;
  score += record.state === 'proven' ? 200 : 0;
  if (record.scope === 'project') score += 50;
  if (query.task !== undefined && contextTaskMatches(record.taskTypes, query.task)) score += 25;
  if (query.path !== undefined && contextPathMatches(record.pathPatterns, query.path)) score += 25;
  if (query.operation !== undefined && contextValueMatches(record.operations, query.operation))
    score += 25;
  if (query.phase !== undefined && contextValueMatches(record.phases, query.phase)) score += 25;
  if (query.category !== undefined && matchesAny([record.category], query.category)) score += 20;
  if (query.tags !== undefined) {
    score += query.tags.filter((tag) => matchesAny(record.tags, tag)).length * 15;
  }
  if (query.query !== undefined) {
    const terms = query.query.split(/\s+/u).map(normalizeText).filter(Boolean);
    const haystack = normalizeText([record.category, record.text, ...record.tags].join(' '));
    for (const term of terms) if (haystack.includes(term)) score += 10;
  }
  return score;
}

function normalizePersonalEpisode(
  episode: PersonalEpisodeDetails | undefined,
  record: Pick<MemoryInput, 'title' | 'category' | 'text' | 'reason' | 'language' | 'evidence'>,
): PersonalEpisodeDetails {
  const evidence = record.evidence ?? [];
  const evidenceSummary = evidence
    .map((entry) => entry.summary.trim())
    .filter(Boolean)
    .join('；');
  const successful = evidence.some((entry) => entry.success === true);
  const failed = evidence.some((entry) => entry.success === false);
  const english = record.language === 'en';
  return {
    situation: episode?.situation.trim() || record.title?.trim() || record.category.trim(),
    actionSummary: episode?.actionSummary.trim() || evidenceSummary || record.text.trim(),
    outcome:
      episode?.outcome.trim() ||
      (failed
        ? english
          ? 'Unsuccessful'
          : '未成功'
        : successful
          ? english
            ? 'Successful'
            : '成功'
          : record.reason?.trim() || (english ? 'Observed' : '已记录')),
    lesson: episode?.lesson.trim() || record.text.trim(),
  };
}

function renderRetrieval(records: readonly MemoryRecord[]): string {
  const groups = new Map<string, MemoryRecord[]>();
  for (const record of records)
    groups.set(record.category, [...(groups.get(record.category) ?? []), record]);
  return [...groups.entries()]
    .map(
      ([category, entries]) =>
        `## ${category}\n${entries.map((entry) => `- ${entry.text}`).join('\n')}`,
    )
    .join('\n\n');
}

function isProjectRetrievalPaused(
  settings: MemorySettings,
  projectKey: string | undefined,
): boolean {
  return projectKey !== undefined && settings.pausedRetrievalProjects.includes(projectKey);
}

function mergePausedProjects(
  learning: ReadonlySet<string>,
  retrieval: ReadonlySet<string>,
): string[] {
  return [...new Set([...learning, ...retrieval])].sort();
}

function redactRemote(remote: string | null): string | null {
  if (remote === null) return null;
  try {
    const parsed = new URL(remote);
    if (parsed.username || parsed.password) {
      parsed.username = parsed.username ? '***' : '';
      parsed.password = parsed.password ? '***' : '';
    }
    return parsed.toString().replace(/\/$/u, '');
  } catch {
    return remote.replace(/(\/\/)[^/@]+@/u, '$1***@');
  }
}

function boundedPositive(value: number, fallback: number): number {
  return Number.isSafeInteger(value) && value > 0 ? value : fallback;
}

function upsertTombstone(
  tombstones: readonly MemoryTombstone[],
  next: MemoryTombstone,
): MemoryTombstone[] {
  return [
    ...tombstones.filter(
      (entry) => entry.identity !== next.identity || entry.textHash !== next.textHash,
    ),
    next,
  ];
}

function tombstoneMatchesRecord(entry: MemoryTombstone, record: StoredRecord): boolean {
  return (
    entry.recordId === record.id ||
    (entry.identity === record.identity &&
      (entry.textHash === undefined ||
        entry.textHash === normalizedMemoryTextHash(record.text) ||
        entry.textHash === hashMemoryText(record.text)))
  );
}

function clearTombstone(state: MutableMemoryState, identity: string, text: string): void {
  state.tombstones = state.tombstones.filter(
    (entry) =>
      entry.identity !== identity ||
      (entry.textHash !== undefined &&
        entry.textHash !== normalizedMemoryTextHash(text) &&
        entry.textHash !== hashMemoryText(text)),
  );
}

function isTombstonedMarkdownText(
  tombstones: readonly MemoryTombstone[],
  scope: MemoryScope,
  projectKey: string | undefined,
  text: string,
): boolean {
  const textHash = normalizedMemoryTextHash(text);
  const rawHash = hashMemoryText(text);
  return tombstones.some(
    (entry) =>
      entry.scope === scope &&
      entry.projectKey === projectKey &&
      entry.textHash !== undefined &&
      (entry.textHash === textHash || entry.textHash === rawHash),
  );
}

function normalizedMemoryTextHash(text: string): string {
  return hashMemoryText(normalizeText(text).replace(/\s+/gu, ''));
}

function memoryCorrectionIsUnchanged(record: MemoryRecord, correction: MemoryCorrection): boolean {
  return (
    (correction.title === undefined || correction.title === record.title) &&
    (correction.reason === undefined || correction.reason === record.reason) &&
    (correction.text === undefined || correction.text === record.text) &&
    (correction.category === undefined || correction.category === record.category) &&
    (correction.memoryType === undefined || correction.memoryType === record.memoryType) &&
    (correction.memoryClass === undefined || correction.memoryClass === record.memoryClass) &&
    (correction.tags === undefined || equalStrings(correction.tags, record.tags)) &&
    (correction.pathPatterns === undefined ||
      equalStrings(correction.pathPatterns, record.pathPatterns)) &&
    (correction.taskTypes === undefined || equalStrings(correction.taskTypes, record.taskTypes)) &&
    (correction.operations === undefined ||
      equalStrings(correction.operations, record.operations)) &&
    (correction.phases === undefined || equalStrings(correction.phases, record.phases))
  );
}

function equalStrings(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function normalizeTombstones(raw: MemoryRuntimeState): MemoryTombstone[] {
  const records = [...raw.records, ...Object.values(raw.history).flat()];
  return (raw.tombstones ?? []).map((entry) => {
    if (entry.textHash !== undefined) return { ...entry };
    const record = records.find((candidate) => candidate.id === entry.recordId);
    return record === undefined
      ? { ...entry }
      : {
          ...entry,
          textHash: normalizedMemoryTextHash(record.text),
        };
  });
}
