export type CommandCompletionStatus = 'complete' | 'incomplete';

export interface CommandExecutionResult {
  status: CommandCompletionStatus;
}

export function exitCodeForCommandResult(result: CommandExecutionResult): number {
  return result.status === 'complete' ? 0 : 1;
}

export function throwPlatformPreflightError(
  error: unknown,
  platformName: string,
  retryHint: string | undefined,
  rejectedPath?: string,
): never {
  if (!retryHint) throw error;
  const reason = error instanceof Error ? error.message : String(error);
  const target = rejectedPath ? ` for ${rejectedPath}` : '';
  throw new Error(
    `${platformName} preflight rejected the platform batch${target}: ${reason}\n${retryHint}`,
    {
      cause: error,
    },
  );
}
