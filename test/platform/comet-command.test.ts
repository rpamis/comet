import { beforeEach, expect, it, vi } from 'vitest';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { spawnCometCommand, spawnCometEntryCommand } from '../../platform/process/comet-command.js';
import { spawnCommand } from '../../platform/process/spawn-command.js';
import { redactCommandOutput } from '../../platform/process/redact-command-output.js';

vi.mock('../../platform/process/spawn-command.js', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../platform/process/spawn-command.js')>();
  return {
    ...original,
    spawnCommand: vi.fn(),
    resolveWindowsCommand: vi.fn((command: string) => command),
  };
});
vi.mock('node:fs', async (importOriginal) => {
  const original = await importOriginal<typeof import('node:fs')>();
  return { ...original, existsSync: vi.fn(original.existsSync) };
});
beforeEach(() => vi.clearAllMocks());
it('uses the current package CLI and Node executable with a fixed argument array', () => {
  const args = ['update', '--all-projects', '--yes', '--target-version', '0.5.1'];
  spawnCometCommand(args, '/temporary-project');
  expect(spawnCommand).toHaveBeenCalledWith(
    process.execPath,
    [path.resolve('bin/comet.js'), ...args],
    expect.objectContaining({
      cwd: '/temporary-project',
      env: expect.objectContaining({ NO_COLOR: '1' }),
    }),
  );
});
it('falls back to the installed comet command when no relative CLI entry exists', () => {
  // Both candidate paths checked via .find() return false; mock restores after each call.
  vi.mocked(existsSync)
    .mockImplementationOnce(() => false)
    .mockImplementationOnce(() => false);
  const args = ['update', '--all-projects', '--yes', '--target-version', '0.5.1'];
  spawnCometCommand(args, '/plugin-project');
  expect(spawnCommand).toHaveBeenCalledWith(
    'comet',
    args,
    expect.objectContaining({
      cwd: '/plugin-project',
      env: expect.objectContaining({ NO_COLOR: '1' }),
    }),
  );
});
it('uses the absolute entry path and Node executable without a PATH lookup', () => {
  const args = ['update', '--all-projects', '--yes', '--target-version', '0.5.1'];
  const entry = '/usr/local/lib/node_modules/@rpamis/comet/bin/comet.js';
  spawnCometEntryCommand(entry, args, '/plugin-project');
  expect(spawnCommand).toHaveBeenCalledWith(
    process.execPath,
    [entry, ...args],
    expect.objectContaining({
      cwd: '/plugin-project',
      env: expect.objectContaining({ NO_COLOR: '1' }),
    }),
  );
});
it('removes terminal control sequences and masks tokens, credentials in URLs, and environment secrets', () => {
  const text =
    '\u001b[31mBearer fixture-token\u001b[0m\n_authToken=fixture-npm-secret https://user:fixture-password@example.com arbitrary fixture-private';
  const safe = redactCommandOutput(text, { CUSTOM_SECRET: 'fixture-private' });
  expect(safe).not.toMatch(/fixture-token|fixture-npm-secret|fixture-password|fixture-private/u);
  expect(safe).toContain('[redacted]');
  expect(safe).not.toContain('\u001b');
});
