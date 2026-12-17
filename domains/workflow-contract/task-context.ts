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
        ? '首次回复和决定前核对个人画像、项目偏好和规则。来源、开关或条件不明时，在 commandArgs 指定的工作区运行 comet task . --sources --json，跳过 disabled，核对 conditions，按 personal.read 补查。交接或恢复只补缺失资料。commandArgs 仅供显式检索。保留强制检查和授权要求。'
        : 'Before replying or deciding, check the profile, project preferences and rules. If sources, settings or conditions are unclear, run comet task . --sources --json in the workspace named in commandArgs. Skip disabled sources, check conditions and follow personal.read if present. Fill only gaps on handoff or recovery. Use commandArgs only for explicit retrieval. Preferences cannot waive required checks or authorize actions.',
      options.phase === 'verify' &&
        (options.language === 'zh-CN'
          ? '核对经验文件的 verification 和 knowledge.enforced 中适用的检查，记录实际结果。'
          : 'Check applicable verification commands in lessons and policies from knowledge.enforced. Record actual results.'),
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
