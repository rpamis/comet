import type { AgentTransport } from './transport.js';

type PreparingTransport = Omit<AgentTransport, 'send'> & {
  send(...args: [...Parameters<AgentTransport['send']>, submit: () => void]): Promise<void>;
};

/** Cancel locally until the first prompt write. After that only the platform can confirm a stop. */
export function withPromptCancellation(transport: PreparingTransport): AgentTransport {
  const pending = new Map<string, () => void>();
  return {
    ...transport,
    async send(context, text, emit) {
      const { turnId } = context;
      const cancel = new AbortController();
      const signal = AbortSignal.any([context.signal, cancel.signal]);
      pending.set(turnId, () => {
        pending.delete(turnId);
        cancel.abort();
        emit({ type: 'terminal', status: 'stopped' });
      });
      try {
        await transport.send(
          { ...context, signal },
          text,
          (event) => {
            if (!cancel.signal.aborted) emit(event);
          },
          () => {
            signal.throwIfAborted();
            pending.delete(turnId);
          },
        );
      } catch (error) {
        if (cancel.signal.aborted) return;
        // Before submit the adapter has not sent a prompt. Afterwards delivery may be uncertain.
        if (pending.has(turnId) && !signal.aborted) {
          emit({
            type: 'terminal',
            status: 'failed',
            message: 'Could not prepare the Agent turn.',
          });
        }
        throw error;
      } finally {
        pending.delete(turnId);
      }
    },
    stop:
      transport.stop &&
      (async (context) => {
        const cancel = pending.get(context.turnId);
        if (cancel) return cancel();
        await transport.stop!(context);
      }),
  };
}
