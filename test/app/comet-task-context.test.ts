import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { collectExplicitTaskContext } from '../../app/commands/comet-task-context.js';
import {
  ExternalCommandError,
  runExternalCommandAsync,
} from '../../platform/process/external-command.js';
import { resolveProjectWorktreeRootAsync } from '../../platform/paths/project-worktree-root.js';

vi.mock('../../platform/process/external-command.js', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  runExternalCommandAsync: vi.fn(),
}));
vi.mock('../../platform/paths/project-worktree-root.js', () => ({
  resolveProjectWorktreeRootAsync: vi.fn(),
}));

const request = { task: 'Check the shipping rules' };
const context = [
  {
    pluginId: 'comet.context-director',
    text: 'Keep the shipping label attached.',
    episodeId: 'shipping',
    manifest: [],
    applications: [],
  },
];
const runWorker = vi.mocked(runExternalCommandAsync);
let project: string;

beforeEach(async () => {
  project = await mkdtemp(path.join(os.tmpdir(), 'comet-task-context-options-'));
  vi.mocked(resolveProjectWorktreeRootAsync).mockResolvedValue(project);
  vi.spyOn(Date, 'now').mockReturnValue(10_000);
  vi.spyOn(process.stderr, 'write').mockReturnValue(true);
});

afterEach(async () => {
  vi.restoreAllMocks();
  runWorker.mockReset();
  await rm(project, { recursive: true, force: true });
});

async function writeProjectTimeout(value: string) {
  await mkdir(path.join(project, '.comet'));
  await writeFile(
    path.join(project, '.comet/config.yaml'),
    `schema: comet.project.v1\ndefault_workflow: native\nnative:\n  artifact_root: docs\ntask_context:\n  timeout_ms: ${value}\n`,
  );
}

it.each([undefined, 16_000])('applies the effective project deadline (%s)', async (configured) => {
  if (configured !== undefined) await writeProjectTimeout(String(configured));
  runWorker.mockImplementationOnce(async (_command, _args, options) => {
    options?.onStderr?.(Buffer.from('Project knowledge settled independently.\n'));
    return JSON.stringify(context);
  });
  const trace = { workflow: 'native', change: 'shipping' } as const;

  await expect(collectExplicitTaskContext(project, request, trace)).resolves.toEqual({
    status: 'available',
    context,
  });
  const timeoutMs = configured ?? 30_000;
  const [command, args, options] = runWorker.mock.calls[0]!;
  expect(command).toBe(process.execPath);
  expect(args[0]).toMatch(/comet-task-context-worker\.js$/u);
  expect(options?.timeoutMs).toBe(timeoutMs);
  expect(process.stderr.write).toHaveBeenCalledWith(
    Buffer.from('Project knowledge settled independently.\n'),
  );
  expect(JSON.parse(options!.input!)).toEqual({
    projectRoot: project,
    request,
    trace,
    candidateDeadline: 10_000 + timeoutMs - 750,
  });
});

it.each(['timeout', 'invalid'])(
  'rejects unavailable or malformed worker output (%s)',
  async (mode) => {
    if (mode === 'timeout') {
      runWorker.mockImplementationOnce(async (command, args) => {
        throw new ExternalCommandError(command, args, '', { timedOut: true });
      });
    } else {
      runWorker.mockResolvedValueOnce(JSON.stringify({ context, incompleteSources: [42] }));
    }

    await expect(collectExplicitTaskContext(project, request)).resolves.toEqual({
      status: 'unavailable',
      context: [],
      diagnostic: { status: 'unavailable', timeoutMs: 30_000 },
    });
    expect(process.stderr.write).toHaveBeenCalledWith(
      expect.stringContaining(
        mode === 'timeout' ? 'retrieval exceeded 30 seconds' : 'retrieval is unavailable',
      ),
    );
  },
);

it('reports an invalid project timeout without starting the worker', async () => {
  await writeProjectTimeout('never');

  await expect(collectExplicitTaskContext(project, request)).resolves.toEqual({
    context: [],
    diagnostic: { status: 'unavailable' },
  });
  expect(runWorker).not.toHaveBeenCalled();
  expect(process.stderr.write).toHaveBeenCalledWith(
    expect.stringContaining('Task context configuration is unavailable'),
  );
});

it.each([true, false])(
  'returns useful context with an incomplete source (timed out: %s)',
  async (timedOut) => {
    runWorker.mockResolvedValueOnce(
      JSON.stringify({ context, incompleteSources: ['project knowledge'], timedOut }),
    );

    await expect(collectExplicitTaskContext(project, request)).resolves.toEqual({
      status: 'available',
      context,
      diagnostic: { status: 'incomplete', timeoutMs: 30_000, sources: ['project knowledge'] },
    });
    expect(process.stderr.write).toHaveBeenCalledWith(
      expect.stringContaining(
        timedOut ? 'canceled within the 30-second deadline' : 'incomplete for project knowledge',
      ),
    );
  },
);

it.each([true, false])(
  'only recovers a complete selection after the worker is interrupted (%s)',
  async (flushed) => {
    const payload = JSON.stringify(context);
    runWorker.mockImplementationOnce(async (command, args, options) => {
      options?.onStdout?.(Buffer.from(payload.slice(0, 12)));
      if (flushed) options?.onStdout?.(Buffer.from(payload.slice(12)));
      throw new ExternalCommandError(command, args, '', { timedOut: true });
    });

    const result = await collectExplicitTaskContext(project, request);
    if (flushed) {
      expect(result).toEqual({ status: 'available', context });
      expect(process.stderr.write).toHaveBeenCalledWith(
        expect.stringContaining('delivery recording was interrupted'),
      );
    } else {
      expect(result).toEqual({
        status: 'unavailable',
        context: [],
        diagnostic: { status: 'unavailable', timeoutMs: 30_000 },
      });
      expect(process.stderr.write).toHaveBeenCalledWith(
        expect.stringContaining('retrieval exceeded 30 seconds'),
      );
    }
  },
);
