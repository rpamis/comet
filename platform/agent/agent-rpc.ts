import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

import { commandInvocation } from '../process/spawn-command.js';
import { terminateProcessTree } from '../process/terminate-process-tree.js';

import type { AgentExecutable } from './adapter.js';

type RpcId = string | number;

export interface RpcMessage {
  readonly id?: RpcId;
  readonly method?: string;
  readonly params?: unknown;
  readonly result?: unknown;
  readonly error?: unknown;
}

export function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function fields(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.map(record) : [];
}

export function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

export function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((fulfill, fail) => {
    resolve = fulfill;
    reject = fail;
  });
  return { promise, resolve, reject };
}

export class AgentRpcError extends Error {
  constructor(
    method: string,
    readonly code: unknown,
  ) {
    super(`Agent rejected ${method}.`);
  }
}

export class AgentRpc {
  readonly #child;
  readonly #lineReader;
  readonly #signal;
  readonly #standard: boolean;
  onFrame?: (frame: Record<string, unknown>) => void;
  missingModel = false;
  authenticationFailed = false;
  readonly #pending = new Map<
    RpcId,
    { resolve(message: RpcMessage): void; reject(error: Error): void }
  >();
  #nextId = 0;
  #closed = false;
  onMessage?: (message: RpcMessage) => void;
  readonly closed = deferred<void>();
  readonly #exited = deferred<void>();

  constructor(
    executable: AgentExecutable,
    args: readonly string[],
    options: { cwd: string; signal: AbortSignal; standard?: boolean; env?: NodeJS.ProcessEnv },
  ) {
    const { cwd, signal, standard, env } = options;
    signal.throwIfAborted();
    const invocation = commandInvocation(
      executable.command,
      [...(executable.args ?? []), ...args],
      { cwd, env },
    );
    this.#child = spawn(invocation.command, invocation.args, {
      cwd,
      env: invocation.env,
      shell: false,
      detached: process.platform !== 'win32',
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.#signal = signal;
    this.#standard = standard === true;
    // Keep only the diagnostic category. CLI stderr may contain account details.
    this.#child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
      if (chunk.includes('Failed to get access token from shared manager'))
        this.authenticationFailed = true;
      if (chunk.includes('No default model selected')) this.missingModel = true;
    });
    this.#child.once('error', this.close);
    this.#child.stdin.on('error', this.close);
    this.#child.stdout.on('error', this.close);
    this.#child.once('close', () => {
      this.#exited.resolve(undefined);
      this.close();
    });
    this.#lineReader = createInterface({ input: this.#child.stdout, crlfDelay: Infinity });
    this.#lineReader.on('line', (line) => {
      try {
        if (!line.trim()) return;
        const frame = record(JSON.parse(line));
        if (this.onFrame) {
          this.onFrame(frame);
          return;
        }
        const message = frame as RpcMessage;
        if (message.method) this.onMessage?.(message);
        else if (message.id !== undefined) this.#pending.get(message.id)?.resolve(message);
      } catch {
        this.close();
      }
    });
    signal.addEventListener('abort', this.close, { once: true });
  }

  close = (): void => {
    if (this.#closed) return;
    this.#closed = true;
    this.#signal.removeEventListener('abort', this.close);
    this.#lineReader.close();

    if (this.#child.exitCode === null && this.#child.signalCode === null) {
      void terminateProcessTree(this.#child).catch(() => this.#child.kill());
    }
    this.#child.stdin.end();
    for (const pending of this.#pending.values())
      pending.reject(new Error('Agent protocol disconnected.'));
    this.closed.resolve(undefined);
  };

  get exitCode() {
    return this.#child.exitCode;
  }

  async dispose(): Promise<void> {
    this.close();
    await this.#exited.promise;
  }

  async writeFrame(message: object): Promise<void> {
    if (this.#closed) throw new Error('Agent protocol disconnected.');
    const line = JSON.stringify(this.#standard ? { jsonrpc: '2.0', ...message } : message) + '\n';
    await new Promise<void>((resolve, reject) => {
      this.#child.stdin.write(line, (error) => (error ? reject(error) : resolve()));
    });
  }

  async request(
    method: string,
    params: object,
    timeoutMs: number | null | 'request-only' = 15_000,
    onResult?: (result: unknown) => void,
  ): Promise<unknown> {
    const id = ++this.#nextId;
    return this.exchange(id, { id, method, params }, method, timeoutMs, onResult);
  }

  receive(response: RpcMessage & { id: RpcId }) {
    this.#pending.get(response.id)?.resolve(response);
  }

  async exchange(
    id: RpcId,
    frame: object,
    method: string,
    timeoutMs: number | null | 'request-only' = 15_000,
    onResult?: (result: unknown) => void,
  ): Promise<unknown> {
    const pending = deferred<RpcMessage>();
    // A single stdout read can contain a reply followed by notifications. Apply
    // ordered state changes before readline dispatches the next frame.
    this.#pending.set(
      id,
      onResult
        ? {
            resolve: (message) => {
              this.#pending.delete(id);
              try {
                if (message.error === undefined) onResult(message.result);
                pending.resolve(message);
              } catch (error) {
                pending.reject(error instanceof Error ? error : new Error(String(error)));
              }
            },
            reject: pending.reject,
          }
        : pending,
    );
    const timer =
      timeoutMs === null
        ? undefined
        : timeoutMs === 'request-only'
          ? setTimeout(
              () => pending.reject(new Error('Agent request timed out: ' + method)),
              15_000,
            )
          : setTimeout(this.close, timeoutMs);
    try {
      const [response] = await Promise.all([pending.promise, this.writeFrame(frame)]);
      if (response.error !== undefined)
        throw new AgentRpcError(method, record(response.error).code);
      return response.result;
    } finally {
      clearTimeout(timer);
      this.#pending.delete(id);
    }
  }

  notify(method: string, params?: object): Promise<void> {
    return this.writeFrame({ method, params });
  }

  respond(id: RpcId, result: object): Promise<void> {
    return this.writeFrame({ id, result });
  }

  refuse(id: RpcId): Promise<void> {
    return this.writeFrame({ id, error: { code: -32601, message: 'Client method unavailable.' } });
  }
}
