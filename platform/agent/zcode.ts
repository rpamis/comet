import { runExternalCommandAsync } from '../process/external-command.js';
import type { LocalAgentAdapter } from './adapter.js';
import { AgentRpc } from './agent-rpc.js';

// ZCode's structured plan command has one final result and no resume contract.
export const zcode: LocalAgentAdapter = {
  protocol: 'zcode-stream-json',
  executionScopes: ['platform'],
  async inspect(executable, cwd) {
    const help = await runExternalCommandAsync(
      executable.command,
      [...(executable.args ?? []), '--help'],
      { cwd, timeoutMs: 10000 },
    );
    if (!['--prompt', '--cwd', '--mode', 'stream-json'].every((flag) => help.includes(flag)))
      throw new Error('Unsupported ZCode CLI.');
    return {
      authentication: { status: 'unknown' },
      model: { source: 'cli-default' },
      capabilities: {
        streaming: 'unsupported',
        multiTurn: 'unsupported',
        tools: 'unsupported',
        questions: 'unsupported',
        stop: 'unsupported',
        recover: 'unsupported',
      },
    };
  },
  transport(executable) {
    return {
      executionScopes: ['platform'],
      async send(context, text, emit) {
        if (context.binding.executionScope !== 'platform')
          throw new Error('ZCode requires platform permissions.');
        const { cwd } = context.binding;
        const rpc = new AgentRpc(
          executable,
          ['--prompt', text, '--cwd', cwd, '--mode', 'plan', '--output-format', 'stream-json'],
          { cwd, signal: context.signal },
        );
        try {
          let answer: string | undefined;
          rpc.onFrame = (frame) => {
            if (frame.type === 'result' && typeof frame.response === 'string')
              answer = frame.response;
          };
          await rpc.closed.promise;
          if (rpc.exitCode === 0 && answer !== undefined) {
            emit({ type: 'message', messageId: 'zcode', text: answer });
            emit({ type: 'terminal', status: 'completed' });
          } else if (rpc.exitCode !== null) {
            emit({
              type: 'terminal',
              status: 'failed',
              message: 'ZCode did not return a successful result.',
            });
          }
        } finally {
          await rpc.dispose();
        }
      },
    };
  },
};
