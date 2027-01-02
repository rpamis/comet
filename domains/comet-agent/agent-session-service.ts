import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import type {
  AgentAnswer,
  AgentAttachment,
  AgentConnection,
  AgentInteraction,
  AgentSessionBinding,
  AgentTransport,
  AgentTransportContext,
  AgentTransportEvent,
} from '../../platform/agent/transport.js';
import { AgentStore } from './agent-store.js';
import {
  AgentSessionError,
  type AgentAnswerStatus,
  type AgentEvent,
  type AgentEventData,
  type AgentOperation,
  type AgentPluginOptions,
  type AgentSendInput,
  type AgentSendReceipt,
  type AgentSession,
  type AgentSessionSnapshot,
  type AgentSettings,
  type AgentTurn,
  type AgentWorkspace,
} from './types.js';

export interface AgentSessionService {
  getSettings(): AgentSettings;
  setEnabled(enabled: boolean): AgentSettings;
  setDefaultConnection(connection: AgentConnection | null): AgentSettings;
  listSessions(filter?: { projectRoot?: string; worktreeRoot?: string }): AgentSessionSnapshot[];
  getSession(sessionId: string): AgentSessionSnapshot;
  updateSession(sessionId: string, change: { title: string } | { pinned: boolean }): void;
  steer(sessionId: string, turnId: string, text: string): Promise<void>;
  setSessionArchived(sessionId: string, archived: boolean): void;
  deleteSession(sessionId: string): void;
  readEvents(sessionId: string, afterCursor?: number): AgentEvent[];
  readHistory(
    sessionId: string,
    before?: number,
  ): {
    events: AgentEvent[];
    hasMore: boolean;
    commands?: Extract<AgentEventData, { type: 'commands' }>['commands'];
  };
  sessionStorage(sessionId: string): { events: number; eventBytes: number; indexBytes: number };
  readTranscript(
    sessionId: string,
    search?: { query: string; before: number; limit: number },
  ): { cursor: number; text: string; type: 'message' | 'user-message'; steering?: boolean }[];
  subscribe(
    sessionId: string,
    afterCursor: number,
    listener: (event: AgentEvent) => void,
  ): () => void;
  send(input: AgentSendInput): Promise<AgentSendReceipt>;
  reply(sessionId: string, turnId: string, requestId: string, answer: AgentAnswer): Promise<void>;
  stop(sessionId: string, turnId: string): Promise<void>;
  reconcile(sessionId: string, turnId: string): Promise<AgentSessionSnapshot>;
  activeTurnCount(): number;
  stopActiveTurns(): Promise<void>;
  close(): void;
}

interface Execution {
  readonly connectionId: number;
  readonly mode: 'send' | 'observe';
  readonly controller: AbortController;
  readonly transport: AgentTransport;
  readonly replies: Map<string, Promise<void>>;
  stopping?: Promise<void>;
}

function publicConnection({ id, platformId, adapterId }: AgentConnection): AgentConnection {
  return { id, platformId, adapterId };
}

async function canonicalDirectory(directory: string): Promise<string> {
  if (path.isAbsolute(directory)) {
    try {
      const canonical = await realpath(directory);
      if ((await stat(canonical)).isDirectory()) return canonical;
    } catch (error) {
      throw new AgentSessionError(
        'invalid-workspace',
        'Agent directory cannot be opened: ' + directory,
        { cause: error },
      );
    }
  }
  throw new AgentSessionError(
    'invalid-workspace',
    'Agent directory must be absolute and exist: ' + directory,
  );
}

async function bindWorkspace(
  workspace: AgentWorkspace,
  connection: AgentConnection,
): Promise<AgentSessionBinding> {
  const worktreeRoot = workspace.worktreeRoot ?? workspace.projectRoot;
  const [projectRoot, worktree, cwd] = await Promise.all([
    canonicalDirectory(workspace.projectRoot),
    canonicalDirectory(worktreeRoot),
    canonicalDirectory(workspace.cwd ?? worktreeRoot),
  ]);
  const relative = path.relative(worktree, cwd);
  if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) {
    throw new AgentSessionError(
      'invalid-workspace',
      'Agent working directory is outside the selected worktree.',
    );
  }
  return {
    projectRoot,
    worktreeRoot: worktree,
    cwd,
    connection,
    executionScope: workspace.executionScope,
  };
}

async function assertBoundWorkspace(binding: AgentSessionBinding): Promise<void> {
  const current = await bindWorkspace(binding, binding.connection);
  if (
    current.projectRoot !== binding.projectRoot ||
    current.worktreeRoot !== binding.worktreeRoot ||
    current.cwd !== binding.cwd
  ) {
    throw new AgentSessionError('invalid-workspace', 'The Agent session directories have changed.');
  }
}

function isTerminal(status: AgentTurn['status']): boolean {
  return status === 'completed' || status === 'failed' || status === 'stopped';
}

function isValidAnswer(request: AgentInteraction, answer: AgentAnswer): boolean {
  if (request.input === 'text') return typeof answer === 'string' && answer.trim().length > 0;
  if (request.input === 'single-select') {
    return typeof answer === 'string' && request.options.some((option) => option.id === answer);
  }
  return (
    typeof answer !== 'string' &&
    answer.length > 0 &&
    new Set(answer).size === answer.length &&
    answer.every((value) => request.options.some((option) => option.id === value))
  );
}

function sameAnswer(left: AgentAnswer, right: AgentAnswer): boolean {
  if (typeof left === 'string' || typeof right === 'string') return left === right;
  return left.length === right.length && left.every((value) => right.includes(value));
}

export function createAgentSessionService(options: AgentPluginOptions): AgentSessionService {
  if (!path.isAbsolute(options.dataDir)) {
    throw new AgentSessionError('invalid-workspace', 'Agent dataDir must be absolute.');
  }
  const store = new AgentStore(options.dataDir);
  const active = new Map<string, Execution>();
  const observers = new Map<string, Set<() => void>>();
  let observerTimer: ReturnType<typeof setInterval> | undefined;
  let closed = false;

  function assertOpen(): void {
    if (closed) throw new AgentSessionError('closed', 'Agent session service is closed.');
  }

  function getSettings(): AgentSettings {
    assertOpen();
    return structuredClone(store.settings());
  }

  function assertEnabled(): void {
    if (!getSettings().enabled)
      throw new AgentSessionError('disabled', 'Enable Agent to start or continue a turn.');
  }

  function requireSession(id: string, operation: AgentOperation): AgentSession {
    assertOpen();
    const session = store.session(id);
    if (!session) throw new AgentSessionError('unknown-session', 'Agent session was not found.');
    assertAuthorized(operation, session.binding);
    return session;
  }

  function assertAuthorized(operation: AgentOperation, binding: AgentSessionBinding): void {
    if (!options.authorize(operation, structuredClone(binding))) {
      throw new AgentSessionError(
        'forbidden',
        'Agent operation is outside the caller authorization.',
      );
    }
  }

  function editableSession(id: string, operation: 'archive' | 'restore' | 'delete') {
    const session = requireSession(id, operation);
    if (store.hasConnection(session.latestTurnId))
      throw new AgentSessionError(
        'active-turn',
        'Finish the active turn before changing this session.',
      );
    return session;
  }

  function requireTurn(session: AgentSession, turnId: string): AgentTurn {
    const turn = store.turn(turnId);
    if (!turn || turn.sessionId !== session.id) {
      throw new AgentSessionError('inactive-turn', 'Agent turn does not belong to this session.');
    }
    return turn;
  }

  function transportFor(binding: AgentSessionBinding): AgentTransport {
    const transport = options.resolveTransport(publicConnection(binding.connection), binding.cwd);
    if (!transport)
      throw new AgentSessionError(
        'connection-unavailable',
        'The selected Agent connection is unavailable.',
      );
    if (!transport.executionScopes.includes(binding.executionScope)) {
      throw new AgentSessionError(
        'unsupported',
        'The connection cannot enforce the selected execution scope.',
      );
    }
    return transport;
  }

  function snapshot(session: AgentSession): AgentSessionSnapshot {
    let turn = requireTurn(session, session.latestTurnId);
    if (!active.has(turn.id)) {
      turn = {
        ...turn,
        status: isTerminal(turn.status) ? turn.status : 'unknown',
        interactions: turn.interactions.map((item) =>
          item.response?.status === 'answering'
            ? { ...item, response: { ...item.response, status: 'unknown' } }
            : item,
        ),
      };
    }
    return {
      id: session.id,
      binding: session.binding,
      createdAt: session.createdAt,
      title: session.title,
      lastActivityAt: session.lastActivityAt,
      pinned: session.pinned,
      latestTurnId: session.latestTurnId,
      archived: session.archived,
      platformSessionId: session.platformSessionId,
      turn,
      cursor: store.cursor(session.id),
      attached: store.hasConnection(turn.id),
      canReply: turn.status === 'running' && Boolean(active.get(turn.id)?.transport.reply),
    };
  }

  function notify(sessionId: string): void {
    for (const drain of observers.get(sessionId) ?? []) drain();
  }

  function removeObservers(sessionId: string): void {
    observers.delete(sessionId);
    if (observers.size === 0) {
      clearInterval(observerTimer);
      observerTimer = undefined;
    }
  }

  function record(turn: AgentTurn, data: AgentEventData): void {
    store.transaction(() => {
      store.saveTurn(turn);
      store.append(turn.sessionId, turn.id, data);
    });
  }

  function setStatus(turn: AgentTurn, status: 'running' | 'stopping' | 'unknown'): void {
    if (turn.status === status || isTerminal(turn.status)) return;
    record({ ...turn, status }, { type: 'turn-status', status });
    notify(turn.sessionId);
  }

  function saveAnswer(
    turn: AgentTurn,
    requestId: string,
    answer: AgentAnswer,
    status: AgentAnswerStatus,
  ): void {
    record(
      {
        ...turn,
        interactions: turn.interactions.map((item) =>
          item.request.id === requestId ? { ...item, response: { answer, status } } : item,
        ),
      },
      { type: 'interaction-answer', requestId, answer, status },
    );
    notify(turn.sessionId);
  }

  function context(
    session: AgentSession,
    turn: AgentTurn,
    execution: Execution,
  ): AgentTransportContext {
    return {
      sessionId: session.id,
      turnId: turn.id,
      model: turn.model,
      configValues: turn.configValues,
      reasoningEffort: turn.reasoningEffort,
      binding: structuredClone(session.binding),
      platformSessionId: session.platformSessionId,
      platformTurnId: turn.platformTurnId,
      signal: execution.controller.signal,
    };
  }

  function currentContext(
    sessionId: string,
    turnId: string,
    execution: Execution,
  ): AgentTransportContext {
    if (active.get(turnId) !== execution) {
      throw new AgentSessionError(
        'inactive-turn',
        'The original Agent turn is no longer attached.',
      );
    }
    return context(store.session(sessionId)!, store.turn(turnId)!, execution);
  }

  function release(turnId: string, execution: Execution): void {
    active.delete(turnId);
    store.detach(execution.connectionId);
    execution.controller.abort();
  }

  function onEvent(turnId: string, execution: Execution, event: AgentTransportEvent): void {
    if (active.get(turnId) !== execution) return;
    const turn = store.turn(turnId)!;
    switch (event.type) {
      case 'session-config':
        record({ ...turn, activeConfig: event.values }, event);
        break;
      case 'references': {
        const session = store.session(turn.sessionId)!;
        if (
          (session.platformSessionId &&
            event.platformSessionId &&
            session.platformSessionId !== event.platformSessionId) ||
          (turn.platformTurnId &&
            event.platformTurnId &&
            turn.platformTurnId !== event.platformTurnId)
        ) {
          loseExecution(turnId, execution);
          return;
        }
        store.transaction(() => {
          store.saveSession({
            ...session,
            platformSessionId: event.platformSessionId ?? session.platformSessionId,
          });
          store.saveTurn({ ...turn, platformTurnId: event.platformTurnId ?? turn.platformTurnId });
        });
        return;
      }
      case 'interaction': {
        if (turn.interactions.some((item) => item.request.id === event.request.id)) return;
        record(
          { ...turn, interactions: [...turn.interactions, { request: event.request }] },
          event,
        );
        break;
      }
      case 'interaction-resolved': {
        const item = turn.interactions.find(({ request }) => request.id === event.requestId);
        if (
          !item ||
          item.response?.status === 'answered' ||
          !isValidAnswer(item.request, event.answer)
        )
          return;
        saveAnswer(turn, event.requestId, event.answer, 'answered');
        return;
      }
      case 'terminal':
        record({ ...turn, status: event.status }, event);
        release(turnId, execution);
        break;
      default:
        store.append(turn.sessionId, turnId, event);
    }
    notify(turn.sessionId);
  }

  function beginExecution(
    turnId: string,
    transport: AgentTransport,
    mode: Execution['mode'],
    connectionId: number,
  ): Execution {
    const execution: Execution = {
      connectionId,
      mode,
      controller: new AbortController(),
      replies: new Map(),
      transport,
    };
    active.set(turnId, execution);
    return execution;
  }

  function loseExecution(turnId: string, execution: Execution): void {
    if (active.get(turnId) !== execution) return;
    const current = store.turn(turnId)!;
    release(turnId, execution);
    if (!closed && !isTerminal(current.status) && !store.hasConnection(turnId))
      setStatus(current, 'unknown');
  }

  async function drive(
    session: AgentSession,
    turn: AgentTurn,
    execution: Execution,
    text: string,
    attachments: readonly AgentAttachment[] = [],
  ): Promise<void> {
    const images = attachments.flatMap((file) => ('url' in file ? [file.url] : []));
    const files = attachments.filter((file) => 'text' in file);
    const prompt = files.length
      ? text + '\n\nAttached files (JSON):\n' + JSON.stringify(files)
      : text;
    try {
      await execution.transport.send(
        { ...context(session, turn, execution), ...(images.length ? { images } : {}) },
        prompt,
        (event) => onEvent(turn.id, execution, event),
      );
    } finally {
      loseExecution(turn.id, execution);
    }
  }

  const ownedExecutions = () => [...active].filter(([, execution]) => execution.mode === 'send');

  const service: AgentSessionService = {
    getSettings,
    setEnabled(enabled) {
      assertOpen();
      return store.transaction(() => {
        if (!enabled && store.hasConnection()) {
          throw new AgentSessionError(
            'active-turn',
            'Let active Agent turns finish or stop them before disabling Agent.',
          );
        }
        const settings = { ...store.settings(), enabled };
        store.saveSettings(settings);
        return settings;
      });
    },
    setDefaultConnection(connection) {
      assertEnabled();
      return store.transaction(() => {
        const settings = {
          ...store.settings(),
          defaultConnection: connection && publicConnection(connection),
        };
        store.saveSettings(settings);
        return settings;
      });
    },
    listSessions(filter) {
      assertOpen();
      return store
        .sessions()
        .filter(
          ({ binding }) =>
            (!filter?.projectRoot || filter.projectRoot === binding.projectRoot) &&
            (!filter?.worktreeRoot || filter.worktreeRoot === binding.worktreeRoot) &&
            options.authorize('read', structuredClone(binding)),
        )
        .map(snapshot);
    },
    getSession(sessionId) {
      return snapshot(requireSession(sessionId, 'read'));
    },
    updateSession(sessionId, change) {
      store.transaction(() => {
        const session = requireSession(sessionId, 'title' in change ? 'rename' : 'pin');
        if ('title' in change) {
          const title = change.title.trim();
          if (!title || title.length > 120 || /[\r\n]/u.test(title))
            throw new AgentSessionError('invalid-message', 'Invalid session title.');
          store.saveSession({ ...session, title });
        } else store.saveSession({ ...session, pinned: change.pinned });
      });
    },
    setSessionArchived(sessionId, archived) {
      assertOpen();
      store.transaction(() => {
        const session = editableSession(sessionId, archived ? 'archive' : 'restore');
        store.saveSession({ ...session, archived });
      });
    },
    deleteSession(sessionId) {
      assertOpen();
      store.transaction(() => {
        editableSession(sessionId, 'delete');
        store.deleteSession(sessionId);
      });
      removeObservers(sessionId);
    },
    readHistory(sessionId, before = Number.MAX_SAFE_INTEGER) {
      requireSession(sessionId, 'read');
      if (!Number.isSafeInteger(before) || before < 1)
        throw new AgentSessionError('invalid-message', 'Invalid history cursor.');
      return store.history(sessionId, before);
    },
    sessionStorage(sessionId) {
      requireSession(sessionId, 'read');
      return store.sessionStorage(sessionId);
    },
    readTranscript(sessionId, search) {
      requireSession(sessionId, 'read');
      if (search) {
        if (
          !search.query.trim() ||
          !Number.isSafeInteger(search.before) ||
          search.before < 1 ||
          !Number.isSafeInteger(search.limit) ||
          search.limit < 1
        )
          throw new AgentSessionError('invalid-message', 'Invalid search options.');
        return store.search(sessionId, search.query, search.before, search.limit);
      }
      return store.transcript(sessionId);
    },
    readEvents(sessionId, afterCursor = 0) {
      requireSession(sessionId, 'read');
      return store.readEvents(sessionId, afterCursor);
    },
    subscribe(sessionId, afterCursor, listener) {
      requireSession(sessionId, 'read');
      const subscribers = observers.get(sessionId) ?? new Set<() => void>();
      let cursor = afterCursor;
      let draining = false;
      let disposed = false;
      function unsubscribe() {
        if (disposed) return;
        disposed = true;
        subscribers.delete(drain);
        if (subscribers.size === 0) removeObservers(sessionId);
      }
      function drain() {
        if (draining || disposed || closed) return;
        draining = true;
        try {
          requireSession(sessionId, 'read');
          while (!disposed && !closed) {
            const events = store.readEvents(sessionId, cursor);
            if (events.length === 0) break;
            for (const event of events) {
              if (disposed || closed) break;
              cursor = event.cursor;
              listener(event);
            }
          }
        } catch {
          unsubscribe();
        } finally {
          draining = false;
        }
      }
      subscribers.add(drain);
      observers.set(sessionId, subscribers);
      // Local writes notify immediately. Other Dashboard processes share only the event log.
      if (!observerTimer) {
        observerTimer = setInterval(() => {
          for (const id of observers.keys()) notify(id);
        }, 1000);
        observerTimer.unref();
      }
      drain();
      return unsubscribe;
    },
    async send(input) {
      assertEnabled();
      const text = input.text;
      const configValues = input.configValues?.length
        ? structuredClone(input.configValues)
        : undefined;
      const attachments = input.attachments?.length
        ? structuredClone(input.attachments)
        : undefined;
      if (!text.trim())
        throw new AgentSessionError('invalid-message', 'Enter a message before sending.');
      const existing = 'sessionId' in input ? requireSession(input.sessionId, 'send') : undefined;
      let binding: AgentSessionBinding;
      if ('sessionId' in input) {
        binding = existing!.binding;
        if (input.executionScope !== undefined && input.executionScope !== binding.executionScope) {
          binding = { ...binding, executionScope: input.executionScope };
          assertAuthorized('send', binding);
        }
        await assertBoundWorkspace(binding);
      } else {
        const selected = input.connection ?? store.settings().defaultConnection;
        if (!selected)
          throw new AgentSessionError(
            'connection-required',
            'Select an Agent connection before sending.',
          );
        binding = await bindWorkspace(input, publicConnection(selected));
      }
      assertEnabled();
      if (!existing) assertAuthorized('send', binding);
      const submitted = store.transaction(() => {
        assertEnabled();
        const receipt = input.submissionId && store.sendReceipt(input.submissionId);
        if (receipt) {
          const originalSession = requireSession(receipt.sessionId, 'send');
          const original = originalSession.binding;
          const originalTurn = requireTurn(originalSession, receipt.turnId);
          const sent = store.sentMessage(receipt);
          if (
            (existing && existing.id !== receipt.sessionId) ||
            original.projectRoot !== binding.projectRoot ||
            original.worktreeRoot !== binding.worktreeRoot ||
            original.cwd !== binding.cwd ||
            (originalTurn.executionScope ?? original.executionScope) !== binding.executionScope ||
            original.connection.id !== binding.connection.id ||
            original.connection.platformId !== binding.connection.platformId ||
            original.connection.adapterId !== binding.connection.adapterId ||
            originalTurn.model !== input.model ||
            JSON.stringify(originalTurn.configValues) !== JSON.stringify(configValues) ||
            originalTurn.reasoningEffort !== input.reasoningEffort ||
            sent?.text !== text ||
            JSON.stringify(sent.attachments) !== JSON.stringify(attachments)
          ) {
            throw new AgentSessionError(
              'submission-conflict',
              'This message submission already has different input.',
            );
          }
          return { receipt };
        }
        const transport = transportFor(binding);
        if (configValues && !transport.listConfigOptions)
          throw new AgentSessionError(
            'unsupported',
            'This connection does not support session configuration.',
          );
        if (attachments?.some((file) => 'url' in file) && !transport.supportsImages)
          throw new AgentSessionError('unsupported', 'This connection does not support images.');
        if (input.reasoningEffort !== undefined && (!input.model || !input.reasoningEffort.trim()))
          throw new AgentSessionError(
            'unsupported',
            'Select a model and a supported reasoning effort.',
          );
        if (input.model !== undefined && !transport.listModels)
          throw new AgentSessionError(
            'unsupported',
            'This connection does not support model selection.',
          );
        const turnId = randomUUID();
        const current = existing && requireSession(existing.id, 'send');
        if (input.previousTurnId !== undefined && current?.latestTurnId !== input.previousTurnId)
          throw new AgentSessionError(
            'inactive-turn',
            'The previous turn changed. Review the queue.',
          );
        if (current?.archived)
          throw new AgentSessionError(
            'archived-session',
            'Restore this conversation before sending a message.',
          );
        if (
          current &&
          (store.hasConnection(current.latestTurnId) ||
            !isTerminal(requireTurn(current, current.latestTurnId).status))
        ) {
          throw new AgentSessionError(
            'active-turn',
            'Finish or reconcile the previous Agent turn first.',
          );
        }
        if (current && (!transport.supportsFollowUp || !current.platformSessionId)) {
          throw new AgentSessionError(
            'unsupported',
            'The original connection cannot continue this Agent session.',
          );
        }
        const session: AgentSession = current
          ? { ...current, binding, latestTurnId: turnId, lastActivityAt: new Date().toISOString() }
          : {
              id: randomUUID(),
              binding,
              latestTurnId: turnId,
              createdAt: new Date().toISOString(),
              title: text.trim().split('\n')[0].slice(0, 120),
            };
        const turn: AgentTurn = {
          id: turnId,
          executionScope: binding.executionScope,
          model: input.model,
          configValues,
          reasoningEffort: input.reasoningEffort,
          sessionId: session.id,
          status: 'running',
          interactions: [],
        };
        store.saveSession(session);
        store.saveTurn(turn);
        store.append(session.id, turn.id, {
          type: 'user-message',
          text,
          ...(attachments ? { attachments } : {}),
        });
        const sent = { sessionId: session.id, turnId };
        if (input.submissionId) store.saveSendReceipt(input.submissionId, sent);
        return { receipt: sent, session, turn, transport, connectionId: store.attach(turnId) };
      });
      if (submitted.transport) {
        const { session, turn, transport } = submitted;
        const execution = beginExecution(turn.id, transport, 'send', submitted.connectionId);
        notify(session.id);
        if (active.get(turn.id) === execution)
          void drive(session, turn, execution, text, attachments).catch(() => {});
      }
      return submitted.receipt;
    },
    async steer(sessionId, turnId, text) {
      assertEnabled();
      const session = requireSession(sessionId, 'steer');
      const turn = requireTurn(session, turnId);
      const execution = active.get(turnId);
      if (!text.trim()) throw new AgentSessionError('invalid-message', 'Enter an instruction.');
      if (
        !execution?.transport.steer ||
        execution.mode !== 'send' ||
        turn.status !== 'running' ||
        session.latestTurnId !== turnId
      )
        throw new AgentSessionError('inactive-turn', 'This turn cannot receive instructions.');
      try {
        await execution.transport.steer(currentContext(sessionId, turnId, execution), text);
      } catch {
        throw new AgentSessionError(
          'outcome-unknown',
          'Instruction not confirmed. Check the original turn before retrying.',
        );
      }
      if (store.session(sessionId)) {
        store.append(sessionId, turnId, { type: 'user-message', text, steering: true });
        notify(sessionId);
      }
    },
    async reply(sessionId, turnId, requestId, answer) {
      const session = requireSession(sessionId, 'reply');
      const turn = requireTurn(session, turnId);
      const item = turn.interactions.find(({ request }) => request.id === requestId);
      const execution = active.get(turnId);
      if (!item || !isValidAnswer(item.request, answer)) {
        throw new AgentSessionError(
          'invalid-answer',
          'The answer does not match the original platform request.',
        );
      }
      if (item.response) {
        if (!sameAnswer(item.response.answer, answer)) {
          throw new AgentSessionError(
            'answer-conflict',
            'A different answer was already submitted.',
          );
        }
        if (item.response.status === 'answered') return;
        const pending = execution?.replies.get(requestId);
        if (pending) return pending;
        throw new AgentSessionError(
          'outcome-unknown',
          'Check the original turn before taking further action.',
        );
      }
      assertEnabled();
      if (!execution || turn.status !== 'running') {
        throw new AgentSessionError(
          'inactive-turn',
          'The original Agent turn is no longer attached.',
        );
      }
      const reply = execution.transport.reply?.bind(execution.transport);
      if (!reply)
        throw new AgentSessionError(
          'unsupported',
          'The connection cannot answer platform requests.',
        );
      const submitted = structuredClone(answer);
      const pending = Promise.resolve().then(async () => {
        try {
          await reply(currentContext(session.id, turnId, execution), requestId, submitted);
          const current = closed ? undefined : store.turn(turnId);
          if (
            current &&
            current.interactions.find(({ request }) => request.id === requestId)?.response
              ?.status !== 'answered'
          ) {
            saveAnswer(current, requestId, submitted, 'answered');
          }
        } catch (error) {
          const current = closed ? undefined : store.turn(turnId);
          if (
            current?.interactions.find(({ request }) => request.id === requestId)?.response
              ?.status === 'answered'
          )
            return;
          if (current) saveAnswer(current, requestId, submitted, 'unknown');
          throw new AgentSessionError(
            'outcome-unknown',
            'The platform did not confirm the answer.',
            { cause: error },
          );
        } finally {
          execution.replies.delete(requestId);
        }
      });
      execution.replies.set(requestId, pending);
      saveAnswer(turn, requestId, submitted, 'answering');
      return pending;
    },
    async stop(sessionId, turnId) {
      assertEnabled();
      const session = requireSession(sessionId, 'stop');
      const turn = requireTurn(session, turnId);
      if (isTerminal(turn.status)) return;
      const execution = active.get(turnId);
      if (!execution)
        throw new AgentSessionError(
          'inactive-turn',
          'Check the original turn before requesting a stop.',
        );
      if (turn.stopRequested) {
        if (execution.stopping) return execution.stopping;
        throw new AgentSessionError(
          'outcome-unknown',
          'The original stop request already reached the delivery boundary.',
        );
      }
      const stop = execution.transport.stop?.bind(execution.transport);
      if (!stop)
        throw new AgentSessionError(
          'unsupported',
          'The connection does not support stopping an Agent turn.',
        );
      const pending = Promise.resolve().then(async () => {
        try {
          await stop(currentContext(session.id, turnId, execution));
        } catch (error) {
          if (active.get(turnId) !== execution) return;
          setStatus(store.turn(turnId)!, 'unknown');
          throw new AgentSessionError(
            'outcome-unknown',
            'The platform did not acknowledge the stop request.',
            { cause: error },
          );
        }
      });
      execution.stopping = pending;
      record(
        { ...turn, status: 'stopping', stopRequested: true },
        { type: 'turn-status', status: 'stopping' },
      );
      notify(turn.sessionId);
      return pending;
    },
    async reconcile(sessionId, turnId) {
      assertEnabled();
      const session = requireSession(sessionId, 'reconcile');
      const turn = requireTurn(session, turnId);
      if (session.latestTurnId !== turnId) {
        throw new AgentSessionError(
          'inactive-turn',
          'Only the latest Agent turn can be reconciled.',
        );
      }
      if (
        isTerminal(turn.status) ||
        active.has(turnId) ||
        (!session.platformSessionId && !turn.platformTurnId)
      )
        return snapshot(session);
      const transport = transportFor(session.binding);
      if (!transport.reconcile) return snapshot(session);
      await assertBoundWorkspace(session.binding);
      assertOpen();
      const connectionId = store.transaction(() => {
        assertEnabled();
        const current = requireSession(sessionId, 'reconcile');
        if (
          current.archived ||
          current.latestTurnId !== turnId ||
          active.has(turnId) ||
          isTerminal(store.turn(turnId)!.status)
        )
          return;
        return store.attach(turnId);
      });
      if (connectionId === undefined) return service.getSession(sessionId);
      const execution = beginExecution(turnId, transport, 'observe', connectionId);
      try {
        const observed = await transport.reconcile(context(session, turn, execution), (event) =>
          onEvent(turnId, execution, event),
        );
        if (observed === 'unknown') loseExecution(turnId, execution);
        else if (active.get(turnId) === execution) {
          const current = store.turn(turnId)!;
          setStatus(current, current.stopRequested ? 'stopping' : 'running');
        }
      } catch {
        loseExecution(turnId, execution);
      }
      assertOpen();
      return snapshot(store.session(sessionId)!);
    },
    activeTurnCount: () => ownedExecutions().length,
    async stopActiveTurns() {
      await Promise.all(
        ownedExecutions().map(async ([turnId, execution]) => {
          const turn = store.turn(turnId)!;
          const signal = execution.controller.signal;
          // A stop acknowledgement precedes the terminal event on some transports.
          const deadline = AbortSignal.timeout(10_000);
          try {
            await Promise.all([
              service.stop(turn.sessionId, turnId),
              once(signal, 'abort', { signal: deadline }),
            ]);
            if (!isTerminal(store.turn(turnId)!.status))
              throw new Error('The Agent connection closed before confirming the turn stopped.');
          } catch (error) {
            throw new AgentSessionError(
              'outcome-unknown',
              'Could not confirm that Agent stopped.',
              {
                cause: error,
              },
            );
          }
        }),
      );
    },
    close() {
      if (closed) return;
      closed = true;
      clearInterval(observerTimer);
      observers.clear();
      for (const [turnId, execution] of active) release(turnId, execution);
      store.close();
    },
  };
  return service;
}
