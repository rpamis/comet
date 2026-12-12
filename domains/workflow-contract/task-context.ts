/** 只描述接收方何时获取任务上下文；投影和 Guard 不执行检索。 */
export function taskContextRequest(options: {
  phase: string;
  operation?: 'edit' | 'verify';
  language: 'en' | 'zh-CN';
  projectRoot?: string;
  sessionId?: string;
  instruction?: string;
  workflow?: 'native' | 'classic';
  change?: string;
  task?: string;
}) {
  return {
    phase: options.phase,
    ...(options.operation ? { operation: options.operation } : {}),
    ...(options.task ? { task: options.task } : {}),
    contextMode: 'snapshot' as const,
    commandArgs: [
      'comet',
      'task',
      options.projectRoot ?? '.',
      '--task',
      options.task ?? '<original-task>',
      '--phase',
      options.phase,
      ...(options.operation ? ['--operation', options.operation] : []),
      '--session',
      options.sessionId ?? '<receiving-session-id>',
      '--context-mode',
      'snapshot',
      ...(options.workflow && options.change
        ? ['--workflow', options.workflow, '--change', options.change]
        : []),
      '--json',
    ],
    instruction: [
      options.language === 'zh-CN'
        ? '先核对适用偏好和项目规则。已知路径直接读，位置或服务不明时用 comet task . --sources --json 定位，远程按需用 CLI。交接或恢复只补缺失资料。本命令仅供显式检索，无需每阶段执行。保留强制检查和授权要求。'
        : 'Check applicable preferences and project rules. Read known files directly. Use comet task . --sources --json to locate unknown sources and query remote services on demand. On handoff or recovery, read only missing material. This request is optional. Preserve required checks and approvals.',
      options.instruction,
      options.operation &&
        (options.language === 'zh-CN'
          ? '显式检索时可附 --path <项目相对路径>。'
          : 'For explicit retrieval add --path <project-relative-path> when known.'),
    ]
      .filter(Boolean)
      .join(' '),
  };
}
