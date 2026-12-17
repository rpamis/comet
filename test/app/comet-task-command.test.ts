import { beforeEach, describe, expect, it, vi } from 'vitest';

const collectCometPluginContext = vi.fn();
const expandCometPluginContext = vi.fn();
const recordCometWorkflowResult = vi.fn();
const readTaskSources = vi.fn();

vi.mock('../../domains/comet-plugin/comet.js', () => ({ readTaskSources }));

vi.mock('../../domains/comet-entry/plugin-context.js', () => ({
  collectCometPluginContext,
  expandCometPluginContext,
  recordCometWorkflowResult,
}));
vi.mock('../../app/commands/comet-task-context.js', () => ({
  recordCometTaskWorkflowResult: recordCometWorkflowResult,
  collectExplicitTaskContext: async (...args: unknown[]) => ({
    context: await collectCometPluginContext(...args),
  }),
}));

describe('ordinary Comet task host', () => {
  it('lists sources without retrieving context or recording a completion', async () => {
    const { cometTaskCommand } = await import('../../app/commands/comet-task.js');
    const sources = { personal: { disabled: true }, knowledge: { include: ['docs/**'] } };
    readTaskSources.mockResolvedValue(sources);
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      await expect(cometTaskCommand('.', { sources: true, complete: true })).rejects.toThrow(
        '--sources accepts only a project directory and --json',
      );
      expect(readTaskSources).not.toHaveBeenCalled();
      const result = await cometTaskCommand('.', { sources: true, json: true });
      expect(readTaskSources).toHaveBeenCalledWith(process.cwd());
      expect(result).toEqual({ context: [], sources });
      expect(JSON.parse(log.mock.calls[0][0])).toEqual(result);
      await cometTaskCommand('.', { sources: true });
      expect(JSON.parse(log.mock.calls[1][0])).toEqual(sources);
      expect(collectCometPluginContext).not.toHaveBeenCalled();
      expect(recordCometWorkflowResult).not.toHaveBeenCalled();
    } finally {
      log.mockRestore();
    }
  });

  it('forwards snapshot delivery with the receiving session and current phase', async () => {
    collectCometPluginContext.mockResolvedValueOnce([]);
    const { cometTaskCommand } = await import('../../app/commands/comet-task.js');
    await cometTaskCommand('D:/repo', {
      task: 'Verify the feature',
      phase: 'verify',
      session: 'independent-verifier',
      contextMode: 'snapshot',
      json: true,
    });
    expect(collectCometPluginContext).toHaveBeenLastCalledWith(expect.any(String), {
      task: 'Verify the feature',
      phase: 'verify',
      sessionId: 'independent-verifier',
      contextMode: 'snapshot',
    });
  });

  beforeEach(() => {
    vi.clearAllMocks();
    collectCometPluginContext.mockReset();
  });

  it('shares identity during the task request and refreshes it on the next invocation', async () => {
    const { resolveProjectName, resolveStableProjectId } =
      await import('../../platform/paths/project-identity.js');
    const { cometTaskCommand } = await import('../../app/commands/comet-task.js');
    let remote = 'https://example.com/first.git';
    const runGit = vi.fn(() => remote);
    const identities: string[] = [];
    collectCometPluginContext.mockImplementation(async (root: string) => {
      identities.push(resolveStableProjectId(root, { runGit }));
      await Promise.resolve();
      expect(resolveProjectName(root, { runGit })).toBe(
        remote.includes('first') ? 'first' : 'second',
      );
      return [];
    });
    await cometTaskCommand('D:/repo', { task: 'Inspect the project' });
    remote = 'https://example.com/second.git';
    await cometTaskCommand('D:/repo', { task: 'Inspect the project' });
    expect(identities[0]).not.toBe(identities[1]);
    expect(runGit).toHaveBeenCalledTimes(2);
  });

  it('records a completion checkpoint without selecting fresh context', async () => {
    collectCometPluginContext.mockResolvedValue([
      { pluginId: 'comet.personal-memory', text: '使用中文' },
    ]);
    const { cometTaskCommand } = await import('../../app/commands/comet-task.js');

    const result = await cometTaskCommand('D:/repo', {
      path: 'src/api.ts',
      complete: true,
      workflow: 'native',
      change: 'change-1',
      json: true,
    });

    expect(collectCometPluginContext).not.toHaveBeenCalled();
    expect(recordCometWorkflowResult).toHaveBeenCalledWith(
      expect.objectContaining({
        projectRoot: expect.stringMatching(/D:[\\/]repo/u),
        workflow: 'native',
        changeId: 'change-1',
        command: 'task',
      }),
    );
    expect(recordCometWorkflowResult.mock.calls[0]?.[0]).not.toHaveProperty('summary');
    expect(recordCometWorkflowResult.mock.calls[0]?.[0]).not.toHaveProperty('userEvidence');
    expect(result.context).toEqual([]);
  });

  it('prints both optional memory reminders without recording a learning check', async () => {
    const { cometTaskCommand } = await import('../../app/commands/comet-task.js');
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const result = await cometTaskCommand('D:/repo', {
        complete: true,
        workflow: 'native',
        change: 'completion-reminders',
        json: true,
      });
      expect(error).toHaveBeenCalledWith(expect.stringContaining('Project memory:'));
      expect(error).toHaveBeenCalledWith(expect.stringContaining('comet memory remember'));
      expect(result).not.toHaveProperty('learningCheck');
      expect(result).not.toHaveProperty('projectLearning');
    } finally {
      error.mockRestore();
    }
  });

  it('uses the shared progressive expansion interface', async () => {
    expandCometPluginContext.mockResolvedValue({
      id: 'knowledge-1',
      title: '验证约束',
      content: '运行 pnpm lint',
      whyApplied: '当前操作匹配',
      sources: [],
      verification: [{ command: 'pnpm lint' }],
    });
    const { cometTaskCommand } = await import('../../app/commands/comet-task.js');

    const expansion = await cometTaskCommand('D:/repo', {
      task: '验证变更',
      phase: 'verify',
      operation: 'lint',
      session: 'session-1',
      contextBudget: '1200',
      expandContext: 'knowledge-1',
      json: true,
    });
    expect(expandCometPluginContext).toHaveBeenCalledWith(
      expect.stringMatching(/D:[\\/]repo/u),
      'knowledge-1',
      {
        task: '验证变更',
        phase: 'verify',
        operation: 'lint',
        sessionId: 'session-1',
        charBudget: 1200,
      },
    );
    expect(expansion.expansion).toMatchObject({ id: 'knowledge-1' });
    expect(collectCometPluginContext).not.toHaveBeenCalled();
  });

  it('reports an unavailable explicit context expansion', async () => {
    expandCometPluginContext.mockResolvedValue(null);
    const { cometTaskCommand } = await import('../../app/commands/comet-task.js');
    await expect(
      cometTaskCommand('D:/repo', {
        task: '展开上下文',
        expandContext: 'missing-context',
      }),
    ).rejects.toThrow('Unknown or unavailable context: missing-context');
  });

  it('prints expanded context details in the ordinary text output', async () => {
    expandCometPluginContext.mockResolvedValue({
      id: 'knowledge-1',
      title: '验证约束',
      content: '运行 pnpm lint',
      whyApplied: '当前操作匹配',
      sources: [{ type: 'repository', source: 'AGENTS.md' }],
      verification: [{ command: 'pnpm lint', expected: 'pass' }],
    });
    const output = vi.spyOn(console, 'log').mockImplementation(() => {});
    const { cometTaskCommand } = await import('../../app/commands/comet-task.js');

    await cometTaskCommand('D:/repo', {
      task: '展开上下文',
      expandContext: 'knowledge-1',
    });

    expect(output).toHaveBeenCalledWith(expect.stringContaining('验证约束'));
    expect(output).toHaveBeenCalledWith(expect.stringContaining('运行 pnpm lint'));
    expect(output).toHaveBeenCalledWith(expect.stringContaining('AGENTS.md'));
    expect(output).toHaveBeenCalledWith(expect.stringContaining('pnpm lint'));
    output.mockRestore();
  });
});
