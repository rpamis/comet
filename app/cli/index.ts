import { Command, Option } from 'commander';
import { getCurrentVersion } from '../../platform/version/version.js';
import { COMET_TAGLINE } from './comet-banner.js';
import { registerRuntimeCommand, reportRuntimeCliFailure } from './runtime-command.js';
import { commandUsageForError, configureCommandUsageErrors } from './command-usage.js';
import { registerWorkflowRecords } from '../commands/workflow-records.js';
import { registerWorkflowGitDelivery } from '../commands/workflow-git-delivery.js';

// Command handlers are imported lazily inside each `.action()` so that running
// `comet status` does not load the dashboard/eval/creator/bundle modules (and
// their transitive dependencies such as @inquirer/prompts). This keeps CLI
// startup proportional to the command actually being run.

// The public Classic facade commands are stable names inlined here to avoid
// importing the Classic CLI graph at module load time.
const PUBLIC_CLASSIC_COMMANDS = ['state', 'guard', 'handoff', 'archive', 'check'] as const;
type PublicClassicCommand = (typeof PUBLIC_CLASSIC_COMMANDS)[number];

const program = new Command();
const runtimeCommandRequested =
  process.argv.slice(process.argv[2] === '--' ? 3 : 2)[0] === 'runtime';
// Subcommands inherit the exit handler when they are created.
if (process.argv.includes('--json') || runtimeCommandRequested) program.exitOverride();
const collect = (value: string, previous: string[]): string[] => [...previous, value];
// 顶层描述保留给帮助和命令建议；只有 argv 提到的命令组需要构造完整子树。
// 保留所有位置的匹配，让 `help <group>`、前置选项和 `--` 仍由 Commander 解析。
const requestedArgs = process.argv.slice(2);
const ambientResumeOption = () =>
  new Option(
    '--ambient-resume <mode>',
    'Project only. Let agents check for unfinished work with the read-only resume probe. On writes managed instructions to AGENTS.md and, for Claude Code, CLAUDE.md. Committing them can affect teammates. Off removes only those blocks. Defaults to the saved setting or off.',
  ).choices(['on', 'off']);
const claudeInstructionsOption = () =>
  new Option(
    '--claude-instructions <file>',
    'Project only. Where Ambient Resume instructions go for Claude Code. claude_md also writes CLAUDE.md. agents_md writes only AGENTS.md, which Claude Code v2.1.277+ reads directly, and never creates CLAUDE.md. Defaults to the saved setting or claude_md.',
  ).choices(['claude_md', 'agents_md']);

program
  .name('comet')
  .description(COMET_TAGLINE)
  .version(getCurrentVersion(), '-v, --version', 'Output the current version')
  .helpOption('-h, --help', 'Display command help')
  .addHelpCommand('help [command]', 'Display help for a command');

program
  .command('init [path]')
  .description('Initialize Comet workflows and Agent integrations in a project')
  .option('--yes', 'Auto-install missing components, skip existing')
  .option('--skip-existing', 'Never overwrite existing components')
  .option('--overwrite', 'Overwrite manifest-managed files')
  .option('--json', 'Output as JSON')
  .option('--platform <platform>', 'Platform target to initialize')
  .addOption(ambientResumeOption())
  .addOption(claudeInstructionsOption())
  .option('--custom-platform', 'Allow a project-scoped custom Claude-compatible platform target')
  .addOption(
    new Option('--codegraph <action>', 'Project CodeGraph index action').choices(['init', 'skip']),
  )
  .addOption(new Option('--scope <scope>', 'Install scope').choices(['global', 'project']))
  .addOption(new Option('--language <lang>', 'Language for skills').choices(['en', 'zh']))
  .addOption(
    new Option('--workflow <workflow>', 'Workflows to initialize').choices([
      'native',
      'classic',
      'both',
    ]),
  )
  .option('--root <artifact-root>', 'Native artifact root relative to the project')
  .action(async (targetPath = '.', options) => {
    const { initCommand } = await import('../commands/init.js');
    const { exitCodeForCommandResult } = await import('../commands/command-result.js');
    const result = await initCommand(targetPath, { ...options, artifactRoot: options.root });
    process.exitCode = exitCodeForCommandResult(result);
  });

program
  .command('status [path]')
  .description('Show active changes and workflow status for a project')
  .option(
    '--include-history',
    'Include closed Native history in the existing project discovery scope',
  )
  .option('--json', 'Output as JSON')
  .action(async (targetPath = '.', options) => {
    const { statusCommand } = await import('../commands/status.js');
    await statusCommand(targetPath, options);
  });

program
  .command('walkthrough <workflow> <change>')
  .description('Generate an HTML change walkthrough unless change_walkthrough is false')
  .requiredOption('--file <path>', '当前 Agent 整理的临时 JSON 内容文件')
  .option('--project-root <path>', '当前项目工作区')
  .option('--verification-only', '保留已有讲解，仅替换验证结果')
  .action(async (workflow, change, options) => {
    const { walkthroughCommand } = await import('../commands/walkthrough.js');
    await walkthroughCommand(workflow, change, options);
  });

program
  .command('edit-review <operation> <workflow> <change>')
  .description(
    'Report the removal of Native/Classic content-proof commands; continue through the original workflow',
  )
  .option('--project-root <path>', '当前工作区路径')
  .option('--file <path>', '完整编辑请求、record 判断结果或 refresh-checks 检查输入 JSON')
  .option('--confirmed', '旧 Compat 受保护编辑流程的具体复核结果已获用户确认')
  .option('--session <reference>', '当前 Agent 或旧独立复核会话的稳定执行引用')
  .option('--proposal-hash <hash>', '有多个复核提案时选择具体提案')
  .option('--json', '输出 JSON')
  .action(async (operation, workflow, name, options) => {
    const { editReviewCommand } = await import('../commands/edit-review.js');
    await editReviewCommand(operation, workflow, name, options);
  });

program
  .command('task [path]')
  .description('Select context for a Comet task or record its completion')
  .option('--sources', '列出当前项目可用的资料位置和读取方式，不执行任务检索')
  .option('--task <text>', '用于检索上下文的用户原始请求')
  .option('--path <path>', '当前任务目标路径')
  .option('--phase <phase>', '当前工作阶段，例如 build 或 verify')
  .option('--operation <operation>', '当前操作，例如 edit、review 或 verify')
  .option('--session <id>', '当前 Agent 会话标识，用于避免重复注入')
  .option('--context-budget <characters>', '本次注入的字符预算')
  .addOption(
    new Option('--context-mode <mode>', '连续会话使用增量；交接或恢复时读取完整适用上下文').choices(
      ['incremental', 'snapshot'],
    ),
  )
  .option('--expand-context <id>', '按 Context Manifest 标识渐进加载完整内容')
  .option('--complete', '记录成功任务')
  .option('--workflow <workflow>', '工作流类型')
  .option('--change <id>', '当前 change ID')
  .option('--json', 'Output as JSON')
  .action(async (targetPath = '.', options) => {
    const { cometTaskCommand } = await import('../commands/comet-task.js');
    await cometTaskCommand(targetPath, options);
  });

const plugin = program
  .command('plugin')
  .description('Manage migration between desktop plugins and file-based installations');
if (requestedArgs.includes('plugin')) {
  for (const action of ['migrate', 'restore'] as const) {
    plugin
      .command(action + ' [path]')
      .description(
        action === 'migrate'
          ? 'Back up and remove file-based Claude Routers before enabling the plugin'
          : 'Restore migration-owned skills, rules and hooks after disabling the plugin',
      )
      .addOption(
        new Option('--platform <platform>', 'Agent platform')
          .choices(action === 'migrate' ? ['claude'] : ['codex', 'dsh', 'claude'])
          .makeOptionMandatory(),
      )
      .option('--json', 'Output as JSON')
      .action(async (projectPath = '.', options) => {
        const { pluginCommand } = await import('../commands/plugin.js');
        await pluginCommand(action, projectPath, options);
      });
  }
}

const workflow = program
  .command('workflow')
  .description('Resolve whether /comet should use the configured Native or Classic workflow');

if (requestedArgs.includes('workflow')) {
  registerWorkflowRecords(workflow);
  registerWorkflowGitDelivery(workflow);
  workflow
    .command('workspace [path]')
    .description(
      'Inspect the Comet project and its Git checkouts without activating or selecting a change',
    )
    .option(
      '--repository <dir>',
      'Inspect only this checkout root, relative to the project. Repeat for multiple roots.',
      collect,
      [],
    )
    .option(
      '--delivery [workflow/change]',
      'Review a repository plan and outstanding delivery work for the selected or named change',
    )
    .option('--json', 'Output as JSON')
    .action(async (targetPath = '.', options) => {
      const { workflowWorkspaceCommand } = await import('../commands/workflow.js');
      await workflowWorkspaceCommand(targetPath, options);
    });
  workflow
    .command('resolve [path]')
    .description('Resolve /comet to its permanent Native or Classic entry')
    .option(
      '--activate',
      'Create missing project configuration or repair existing managed project Hooks',
    )
    .option('--task <text>', '当前任务，用于自动选择个人记忆上下文')
    .option('--path <path>', '当前任务目标路径')
    .option('--phase <phase>', '当前工作阶段，例如 build 或 verify')
    .option('--json', 'Output as JSON')
    .action(async (targetPath = '.', options) => {
      const { workflowResolveCommand } = await import('../commands/workflow.js');
      await workflowResolveCommand(targetPath, options);
    });
}

const memory = program
  .command('memory')
  .description('Inspect and maintain personal memory across sessions');

if (requestedArgs.includes('memory')) {
  memory
    .command('list [path]')
    .description('查看可管理的个人记忆及其状态')
    .option('--query <text>', '关键词')
    .addOption(new Option('--scope <scope>', '记忆范围').choices(['global', 'project']))
    .option('--category <category>', '记忆类别')
    .option('--json', 'Output as JSON')
    .action(async (targetPath = '.', options) => {
      const { personalMemoryManageCommand } = await import('../commands/personal-memory.js');
      await personalMemoryManageCommand(targetPath, options);
    });

  memory
    .command('status [path]')
    .description('查看个人记忆状态和同步状态')
    .option('--json', 'Output as JSON')
    .action(async (targetPath = '.', options) => {
      const { personalMemoryStatusCommand } = await import('../commands/personal-memory.js');
      await personalMemoryStatusCommand(targetPath, options);
    });

  memory
    .command('retrieve [path]')
    .description('按当前任务检索相关个人记忆')
    .addOption(new Option('--scope <scope>', '记忆范围').choices(['global', 'project']))
    .option('--project <key>', '项目记忆 key')
    .option('--task <text>', '任务描述')
    .option('--path <path>', '当前文件或目录')
    .option('--operation <operation>', '当前操作')
    .option('--phase <phase>', '当前工作阶段')
    .option('--category <category>', '记忆类别')
    .option('--tag <tag>', '记忆标签', collect, [])
    .option('--query <text>', '关键词')
    .option('--max-entries <count>', '最多返回条目数')
    .option('--max-bytes <bytes>', '最多返回字节数')
    .option('--json', 'Output as JSON')
    .action(async (targetPath = '.', options) => {
      const { personalMemoryRetrieveCommand } = await import('../commands/personal-memory.js');
      await personalMemoryRetrieveCommand(targetPath, { ...options, tags: options.tag });
    });

  memory
    .command('remember [path]')
    .description('手动记录一条个人记忆')
    .requiredOption('--text <text>', '记忆内容')
    .option('--phase <phase>', '适用阶段；可重复，不指定则沿用通用适用范围', collect, [])
    .option('--category <category>', '记忆类别')
    .addOption(
      new Option('--scope <scope>', '记忆范围').choices(['global', 'project']).default('project'),
    )
    .option('--json', 'Output as JSON')
    .action(async (targetPath = '.', options) => {
      const { personalMemoryRememberCommand } = await import('../commands/personal-memory.js');
      const { phase, ...memoryOptions } = options;
      await personalMemoryRememberCommand(targetPath, {
        ...memoryOptions,
        phases: phase.length ? phase : undefined,
      });
    });

  memory
    .command('correct [path]')
    .description('纠正一条个人记忆')
    .requiredOption('--id <id>', '记忆标识')
    .option('--phase <phase>', '新的适用阶段；可重复', collect, [])
    .option('--text <text>', '新的记忆内容')
    .option('--category <category>', '新的记忆类别')
    .option('--json', 'Output as JSON')
    .action(async (targetPath = '.', options) => {
      const { personalMemoryCorrectCommand } = await import('../commands/personal-memory.js');
      const { phase, ...memoryOptions } = options;
      await personalMemoryCorrectCommand(targetPath, {
        ...memoryOptions,
        phases: phase.length ? phase : undefined,
      });
    });

  memory
    .command('forget [path]')
    .description('忘记一条个人记忆（默认保留回滚能力）')
    .requiredOption('--id <id>', '记忆标识')
    .option('--permanent', '永久删除且不可回滚')
    .option('--json', 'Output as JSON')
    .action(async (targetPath = '.', options) => {
      const { personalMemoryForgetCommand } = await import('../commands/personal-memory.js');
      await personalMemoryForgetCommand(targetPath, options);
    });

  memory
    .command('rollback [path]')
    .description('回滚一条个人记忆')
    .requiredOption('--id <id>', '记忆标识')
    .option('--json', 'Output as JSON')
    .action(async (targetPath = '.', options) => {
      const { personalMemoryRollbackCommand } = await import('../commands/personal-memory.js');
      await personalMemoryRollbackCommand(targetPath, options);
    });

  memory
    .command('context [path]')
    .description('为当前任务选择应注入的个人记忆')
    .requiredOption('--task <text>', '任务描述')
    .option('--path <path>', '当前文件或目录')
    .option('--phase <phase>', '验证阶段，例如 build 或 verify')
    .option('--operation <operation>', '当前操作，例如 edit、review 或 verify')
    .option('--json', 'Output as JSON')
    .action(async (targetPath = '.', options) => {
      const { personalMemoryContextCommand } = await import('../commands/personal-memory.js');
      await personalMemoryContextCommand(targetPath, options);
    });

  memory
    .command('sync [path]')
    .description('同步个人记忆仓库')
    .option('--timeout-ms <milliseconds>', '本次同步总预算，默认 30000 毫秒')
    .option('--json', 'Output as JSON')
    .action(async (targetPath = '.', options) => {
      const { personalMemorySyncCommand } = await import('../commands/personal-memory.js');
      await personalMemorySyncCommand(targetPath, options);
    });

  memory
    .command('remote [path]')
    .description('查看或配置专用记忆仓库的 Git remote')
    .option('--set <url>', '设置 origin remote')
    .option('--json', 'Output as JSON')
    .action(async (targetPath = '.', options) => {
      const { personalMemoryRemoteCommand } = await import('../commands/personal-memory.js');
      await personalMemoryRemoteCommand(targetPath, options);
    });

  memory
    .command('pause [path]')
    .description('暂停或恢复指定项目的个人记忆检索')
    .option('--project <key>', '项目记忆 key')
    .addOption(
      new Option('--retrieval [action]', '暂停检索或用 resume 恢复').choices(['pause', 'resume']),
    )
    .option('--json', 'Output as JSON')
    .action(async (targetPath = '.', options) => {
      const { personalMemoryPauseCommand } = await import('../commands/personal-memory.js');
      await personalMemoryPauseCommand(targetPath, options);
    });
}

const knowledge = program
  .command('knowledge')
  .description('Inspect and query Project Knowledge for the current project');
if (requestedArgs.includes('knowledge')) {
  knowledge
    .command('status [path]')
    .description('查看 Local 索引或 Remote Provider 状态')
    .option('--json', 'Output as JSON')
    .action(async (targetPath = '.', options) => {
      const { projectKnowledgeStatusCommand } = await import('../commands/project-knowledge.js');
      await projectKnowledgeStatusCommand(targetPath, options);
    });

  knowledge
    .command('query [path]')
    .description('查询项目知识记录与来源')
    .option('--task <text>', '查询或任务描述')
    .option('--path <path>', '当前文件或目录')
    .option('--phase <phase>', '当前阶段')
    .option('--operation <operation>', '当前操作')
    .option('--json', 'Output as JSON')
    .action(async (targetPath = '.', options) => {
      const { projectKnowledgeQueryCommand } = await import('../commands/project-knowledge.js');
      await projectKnowledgeQueryCommand(targetPath, options);
    });

  knowledge
    .command('rebuild [path]')
    .description('重新核对当前项目知识来源')
    .option('--json', 'Output as JSON')
    .action(async (targetPath = '.', options) => {
      const { projectKnowledgeRebuildCommand } = await import('../commands/project-knowledge.js');
      await projectKnowledgeRebuildCommand(targetPath, options);
    });

  knowledge
    .command('list [path]')
    .description('列出项目知识记录')
    .addOption(
      new Option('--state <state>', '记录状态').choices([
        'trial',
        'proven',
        'enforced',
        'superseded',
        'all',
      ]),
    )
    .option('--json', 'Output as JSON')
    .action(async (targetPath = '.', options) => {
      const { projectKnowledgeListCommand } = await import('../commands/project-knowledge.js');
      await projectKnowledgeListCommand(targetPath, options);
    });

  knowledge
    .command('get [path]')
    .description('查看一条项目知识记录')
    .requiredOption('--id <id>', '记录标识')
    .option('--json', 'Output as JSON')
    .action(async (targetPath = '.', options) => {
      const { projectKnowledgeGetCommand } = await import('../commands/project-knowledge.js');
      await projectKnowledgeGetCommand(targetPath, options);
    });

  knowledge
    .command('record [path]')
    .description('将已核对来源的项目结构、事实或依赖写入本地项目模型，不执行构建命令')
    .requiredOption('--id <id>', '稳定标识，使用 model- 前缀。同一标识更新整条记录')
    .addOption(
      new Option('--type <type>', '记录类型')
        .choices(['topology', 'fact', 'dependency'])
        .makeOptionMandatory(),
    )
    .requiredOption('--title <title>', '模块名或事实标题')
    .requiredOption('--text <text>', '按实际声明描述结论，注明动态声明等未确认范围')
    .requiredOption('--evidence <sources...>', '项目相对文件路径，可带 #L2 或 #L2-L5')
    .option('--paths <paths...>', '记录适用的项目相对路径')
    .option('--depends-on <ids...>', '本模块依赖的已有项目模型记录 ID，dependency 必填')
    .option('--json', 'Output as JSON')
    .action(async (targetPath = '.', options) => {
      const { projectKnowledgeRecordCommand } = await import('../commands/project-knowledge.js');
      await projectKnowledgeRecordCommand(targetPath, options);
    });

  knowledge
    .command('remember [path]')
    .description('记录一条可复用的项目经验（同一标题默认更新同一条记忆）')
    .requiredOption('--title <title>', '经验标题')
    .requiredOption('--text <text>', '经验正文：现象、做法、验证结果')
    .addOption(
      new Option('--type <type>', '经验类型')
        .choices(['fact', 'decision', 'pattern', 'procedure', 'constraint', 'failure-resolution'])
        .default('pattern'),
    )
    .option('--description <text>', '一行摘要；缺省取正文首行')
    .option('--slug <slug>', '固定记忆标识；缺省从标题派生')
    .option('--paths <paths>', '相关路径，逗号分隔')
    .option('--source <source>', '经验来源，例如 change 标识')
    .option('--workflow <workflow>', '写入经验的工作流，与 --change 一起使用')
    .option('--change <id>', '写入经验的 change ID')
    .option('--evidence <paths>', '用于核对项目经验的来源路径，逗号分隔')
    .option('--cache-root <dir>', '项目记忆缓存根目录')
    .option('--json', 'Output as JSON')
    .action(async (targetPath = '.', options) => {
      const { projectKnowledgeRememberCommand } = await import('../commands/project-knowledge.js');
      await projectKnowledgeRememberCommand(targetPath, {
        ...options,
        evidence:
          typeof options.evidence === 'string'
            ? options.evidence
                .split(',')
                .map((entry: string) => entry.trim())
                .filter(Boolean)
            : undefined,
        paths:
          typeof options.paths === 'string'
            ? options.paths
                .split(',')
                .map((entry: string) => entry.trim())
                .filter(Boolean)
            : [],
      });
    });

  knowledge
    .command('correct [path]')
    .description('纠正一条项目知识记录')
    .requiredOption('--id <id>', '记录标识')
    .requiredOption('--text <text>', '新的记录说明')
    .option('--json', 'Output as JSON')
    .action(async (targetPath = '.', options) => {
      const { projectKnowledgeCorrectCommand } = await import('../commands/project-knowledge.js');
      await projectKnowledgeCorrectCommand(targetPath, options);
    });

  knowledge
    .command('forget [path]')
    .description('忘记一条项目知识记录或项目记忆')
    .option('--id <id>', '记录标识')
    .option('--memory <slug>', '项目记忆 slug')
    .option('--cache-root <dir>', '项目记忆缓存根目录')
    .option('--json', 'Output as JSON')
    .action(async (targetPath = '.', options) => {
      const { projectKnowledgeForgetCommand } = await import('../commands/project-knowledge.js');
      await projectKnowledgeForgetCommand(targetPath, options);
    });
}

program
  .command('resume-probe [path]')
  .description('Determine whether the current request should resume an active Comet workflow')
  .option('--utterance <text>', 'User request to classify', '')
  .option('--stdin', 'Read the user request from stdin')
  .option('--json', 'Output as JSON')
  .option('--no-workflow-work', 'Treat the request as informational instead of workflow work')
  .option(
    '--already-in-comet-flow',
    'Report out_of_scope when the current turn is already inside Comet',
  )
  .action(async (targetPath = '.', options) => {
    const { resumeProbeCommand } = await import('../commands/resume-probe.js');
    await resumeProbeCommand(targetPath, options);
  });

program
  .command('dashboard [path]')
  .description('Launch the local Comet Dashboard in a browser')
  .option('--port <port>', 'HTTP port to bind (default 4321, auto-bumps if busy)', (value) => {
    if (!/^\d+$/u.test(value)) {
      throw new Error(`Invalid --port value: "${value}". Use an integer between 0 and 65535.`);
    }
    const port = Number.parseInt(value, 10);
    if (port < 0 || port > 65535) {
      throw new Error(`Invalid --port value: "${value}". Use an integer between 0 and 65535.`);
    }
    return port;
  })
  .option('--no-open', "Don't open the dashboard URL in the browser automatically")
  .option('--json', 'Print a single dashboard snapshot to stdout and exit')
  .action(async (targetPath = '.', options) => {
    const { dashboardCommand } = await import('../commands/dashboard.js');
    await dashboardCommand(targetPath, options);
  });

program
  .command('doctor [path]')
  .description('Diagnose Comet installation health and repairable issues')
  .option('--json', 'Output as JSON')
  .option(
    '--repair',
    'Repair managed Hook, Rule, and selection state; back up and replace a corrupt project registry',
  )
  .option('--lock-file <file>', 'Inspect one Runtime lock without loading project integrations')
  .option(
    '--zcode-hook-migration',
    'Check for file-based Hooks before using the ZCode plugin Guard',
  )
  .option('--lock-token <token>', 'Repair only the inspected lock record')
  .option(
    '--import-legacy-runtime',
    'Import business records from this project’s old Runtime layout; preserve source files',
  )
  .option('--confirmed', 'Confirm the original locked operation and its descendants have stopped')
  .option('--yes', 'Authorize repairable project integrations such as CodeGraph indexing')
  .addOption(
    new Option('--strategy <strategy>', 'Classic root move recovery strategy').choices([
      'continue',
      'rollback',
    ]),
  )
  .addOption(
    new Option('--scope <scope>', 'Install scope to diagnose').choices([
      'auto',
      'global',
      'project',
    ]),
  )
  .action(async (targetPath = '.', options) => {
    const { doctorCommand } = await import('../commands/doctor.js');
    process.exitCode = await doctorCommand(targetPath, options);
  });

program
  .command('update [path]')
  .description('Update Comet and its installed Skills, Rules, and Hooks')
  .option(
    '--yes',
    'Confirm indexed project updates, use copy mode, and skip optional new integrations',
  )
  .option('--target-version <version>', 'Update to this exact Comet version without downgrading')
  .option('--json', 'Output as JSON')
  .option('--platform <platform>', 'Platform target to update')
  .addOption(ambientResumeOption())
  .addOption(claudeInstructionsOption())
  .option('--custom-platform', 'Allow a project-scoped custom Claude-compatible platform target')
  .addOption(new Option('--language <lang>', 'Language for skills').choices(['en', 'zh']))
  .addOption(
    new Option('--classic-layout <layout>', 'Classic root to record when both roots exist').choices(
      ['legacy', 'docs'],
    ),
  )
  .addOption(new Option('--scope <scope>', 'Install scope').choices(['global', 'project']))
  .option('--all-projects', 'Update all indexed project-scope Comet installs')
  .option(
    '--current-project',
    'Refresh only this project; the Comet npm package is also updated by default',
  )
  .option(
    '--self-update',
    'Update the Comet npm package and installed Classic dependencies before refreshing project assets',
  )
  .option('--skip-self-update', 'Skip the Comet npm package self-update')
  .addOption(new Option('--skip-npm', 'Deprecated alias for --skip-self-update').hideHelp())
  .action(async (targetPath = '.', options) => {
    const { updateCommand } = await import('../commands/update.js');
    const { exitCodeForCommandResult } = await import('../commands/command-result.js');
    const result = await updateCommand(targetPath, options);
    process.exitCode = exitCodeForCommandResult(result);
  });

program
  .command('uninstall [path]')
  .description('Remove Comet Skills, Rules, and Hooks from project or global scope')
  .option('--json', 'Output as JSON')
  .addOption(new Option('--scope <scope>', 'Uninstall scope').choices(['global', 'project']))
  .option('--all-projects', 'Uninstall all indexed project-scope Comet installs')
  .option('--current-project', 'Uninstall only the current project')
  .option('--force', 'Skip confirmation prompts')
  .action(async (targetPath = '.', options) => {
    const { uninstallCommand } = await import('../commands/uninstall.js');
    try {
      await uninstallCommand(targetPath, options);
    } catch (error) {
      if (error instanceof Error && error.name === 'ExitPromptError') {
        console.log('\n  Cancelled.\n');
        process.exit(0);
      }
      throw error;
    }
  });

program
  .command('eval')
  .description('Evaluate a Skill, SDK application or eval manifest and generate results')
  .argument('[target]', 'Local Skill directory, SKILL.md, comet/eval.yaml, or SDK application.json')
  .option('--project <dir>', 'Repository root that contains eval/')
  .option('--manifest <path>', 'Path to comet/eval.yaml')
  .option('--skill-path <path>', 'Local Skill directory or SKILL.md')
  .option('--skill-name <name>', 'Skill name used with --skill-path')
  .option('--agent <agent>', 'Evaluation agent (built-in or explicitly installed custom adapter)')
  .option('--model <model>', 'Main evaluation model override')
  .option('--base-url <url>', 'Main evaluation API base URL override')
  .option('--judge-agent <agent>', 'Independent Judge agent (built-in or installed custom adapter)')
  .option('--judge-model <model>', 'Independent Judge model (required when enabled)')
  .option('--judge-base-url <url>', 'Independent Judge API base URL override')
  .addOption(
    new Option('--suite <suite>', 'Eval suite')
      .choices(['local', 'langsmith', 'langfuse'])
      .default('local'),
  )
  .option('--profile <name>', 'Eval profile override')
  .option('--task <task>', 'Explicit eval task override')
  .option('--report-config <path>', 'JSON/YAML report output config')
  .option('--html', 'Enable HTML report output')
  .option('--quick', 'Use the default quick smoke task where applicable')
  .option('--collect', 'Collect targets without executing Claude or Docker workloads')
  .option(
    '--workflow-regression [case]',
    'Select a fixed Native/Classic workflow regression case; list with --collect',
  )
  .option('--compare <run>', 'Compare a saved Eval run with a baseline without executing Eval')
  .option('--diagnose <run>', 'Explain failed checks in a saved Eval run without executing Eval')
  .option(
    '--coverage <run>',
    'Inspect saved SDK coverage and suggest scenarios without executing Eval',
  )
  .option('--json', 'Output saved coverage, comparison or diagnosis as JSON')
  .option(
    '--baseline <run>',
    'Baseline run ID for --coverage or --compare (defaults to the saved baseline for --compare)',
  )
  .option(
    '--baseline-context-cost <file>',
    'Attach an exported Classic phase context report to the baseline case',
  )
  .option(
    '--candidate-context-cost <file>',
    'Attach an exported Classic phase context report to the candidate case',
  )
  .option('--list-datasets', '列出内置数据集及固定来源')
  .option('--fetch-dataset', '下载固定版本数据集到 dataset-root，不执行评测')
  .option('--dataset <id>', '使用内置数据集评测 Native 或 Goal')
  .option(
    '--dataset-treatment <mode>',
    '数据集执行方式：native（默认）或 goal（Claude Code 原生 Goal）',
  )
  .option('--dataset-root <dir>', '已获取的数据集根目录，包含 tasks/')
  .option('--count <number>', '每个数据集任务的运行次数，默认为 1')
  .option('--accept-dataset-license', '声明已阅读并接受选中数据集的许可')
  .action(async (target, options) => {
    const { evalCommand: evalFacadeCommand } = await import('../commands/eval.js');
    process.exitCode = await evalFacadeCommand(target, options);
  });

const classicDescriptions: Record<PublicClassicCommand, string> = {
  state: 'Read or update Classic workflow state',
  guard: 'Validate Classic phase requirements; --apply advances after checks pass',
  handoff: 'Create or inspect Classic workflow handoffs',
  archive: 'Archive completed Classic workflow changes',
  check: 'Show Agent platform guidance for Classic build or verification checks',
};

for (const command of PUBLIC_CLASSIC_COMMANDS) {
  program
    .command(`${command} [args...]`)
    .description(classicDescriptions[command])
    .helpOption(false)
    .allowUnknownOption()
    .allowExcessArguments()
    .action(async (args: string[]) => {
      const { runClassicFacade } = await import('../commands/classic.js');
      process.exitCode = await runClassicFacade(command as PublicClassicCommand, args);
    });
}

program
  .command('classic [args...]')
  .description('Manage the Classic workflow and its configured artifact root')
  .allowUnknownOption()
  .allowExcessArguments()
  .helpOption(false)
  .action(async (args: string[]) => {
    const { runClassicGroupFacade } = await import('../commands/classic.js');
    process.exitCode = await runClassicGroupFacade(args);
  });

program
  .command('native [args...]')
  .description('Manage the self-contained Native workflow')
  .allowUnknownOption()
  .allowExcessArguments()
  .helpOption(false)
  .action(async (args: string[]) => {
    const { runNativeFacade } = await import('../commands/native.js');
    process.exitCode = await runNativeFacade(args);
  });

registerRuntimeCommand(program, runtimeCommandRequested);

const skill = program
  .command('skill')
  .description('Install, inspect, and debug local Skill packages');

if (requestedArgs.includes('skill')) {
  skill
    .command('add <path>')
    .description('Install a Comet Skill into the project Skill pool')
    .option('--project <dir>', 'Project root', '.')
    .option('--overwrite', 'Replace an existing project Skill')
    .option('--json', 'Output as JSON')
    .action(async (source, options) => {
      const { skillInstallCommand } = await import('../commands/skill.js');
      await skillInstallCommand(source, options);
    });

  skill
    .command('show <skill>')
    .description('Show Skill package identity, validation status, and runtime metadata')
    .option('--project <dir>', 'Project root used for Skill discovery', '.')
    .option('--json', 'Output as JSON')
    .action(async (selector, options) => {
      const { skillShowCommand } = await import('../commands/skill.js');
      await skillShowCommand(selector, options);
    });

  skill
    .command('run <skill>')
    .description('Advanced: start a deterministic Engine Skill Run')
    .option('--change <dir>', 'Change directory that owns the Run')
    .option('--run-id <id>', 'Standalone Run id stored under .comet/runs/<id>')
    .option('--project <dir>', 'Project root used for Skill discovery', '.')
    .option('--confirm <ref>', 'Confirm a guarded reference', collect, [])
    .option('--json', 'Output as JSON')
    .action(async (selector, options) => {
      const { skillRunCommand } = await import('../commands/skill.js');
      await skillRunCommand(selector, options);
    });

  skill
    .command('continue')
    .description('Advanced: resume a deterministic Engine Skill Run or submit its pending action')
    .option('--change <dir>', 'Change directory that owns the Run')
    .option('--run-id <id>', 'Standalone Run id stored under .comet/runs/<id>')
    .option('--project <dir>', 'Project root used for Skill discovery', '.')
    .addOption(
      new Option('--status <status>', 'Pending action outcome').choices(['succeeded', 'failed']),
    )
    .option('--summary <text>', 'Outcome summary')
    .option('--artifact <key=value>', 'Merge an artifact reference', collect, [])
    .option('--state <key=value>', 'Record outcome state evidence', collect, [])
    .option('--confirm <ref>', 'Confirm a guarded reference', collect, [])
    .option('--upgrade <skill>', 'Upgrade the Run to a compatible Skill snapshot')
    .option('--json', 'Output as JSON')
    .action(async (options) => {
      const { skillResumeCommand } = await import('../commands/skill.js');
      await skillResumeCommand(options);
    });

  skill
    .command('check')
    .description('Check deterministic Engine Run runtime checks. Use comet eval for eval reports')
    .option('--change <dir>', 'Change directory that owns the Run')
    .option('--run-id <id>', 'Standalone Run id stored under .comet/runs/<id>')
    .option('--project <dir>', 'Project root used for standalone Run lookup', '.')
    .addOption(
      new Option('--scope <scope>', 'Runtime check scope')
        .choices(['progress', 'step', 'completion'])
        .default('progress'),
    )
    .option('--json', 'Output as JSON')
    .action(async (options) => {
      const { skillCheckCommand } = await import('../commands/skill.js');
      await skillCheckCommand(options);
    });
}

const publish = program
  .command('publish')
  .description('Review, approve, publish, and distribute Skill Creator candidates');

const application = program
  .command('application')
  .description('Install, export, and uninstall local SDK workflow applications');

if (requestedArgs.includes('application')) {
  application
    .command('install <file>')
    .description('预览应用安装；确认当前预览后安装固定版本与所选平台入口')
    .option('--project <dir>', 'Project root', '.')
    .option('--platform <id>', 'Comet 平台，可重复；all 选择全部平台', collect, [])
    .option('--preview', '只预览，不写入安装目录')
    .addOption(
      new Option('--host <host>', 'Install host entry and fixed Skills').choices([
        'codex',
        'claude-code',
      ]),
    )
    .addOption(
      new Option('--scope <scope>', 'Install scope')
        .choices(['project', 'user'])
        .default('project'),
    )
    .option('--user-root <dir>', 'User application root')
    .option('--upgrade', 'Upgrade an installed application')
    .option('--confirmation-hash <hash>', 'Confirmed current install preview hash')
    .option('--json', 'Output as JSON')
    .action(async (file, options) => {
      const { applicationInstallCommand } = await import('../commands/application.js');
      await applicationInstallCommand(file, options);
    });

  application
    .command('distribute <file>')
    .description('将 SDK 应用分发到 Comet 平台；默认返回安装预览')
    .option('--project <dir>', '项目目录', '.')
    .requiredOption('--platform <id>', 'Comet 平台，可重复；all 选择全部平台', collect, [])
    .addOption(
      new Option('--scope <scope>', '安装作用域').choices(['project', 'user']).default('project'),
    )
    .option('--user-root <dir>', '隔离用户目录')
    .option('--upgrade', '升级应用并更新已分发的平台入口，保留活动 Run 使用的旧版本')
    .option('--preview', '只预览，不写入安装目录')
    .option('--confirmation-hash <hash>', '用户已确认的当前安装预览摘要')
    .option('--json', '输出 JSON')
    .action(async (file, options) => {
      const { applicationDistributeCommand } = await import('../commands/application.js');
      await applicationDistributeCommand(file, options);
    });

  application
    .command('export <file> <destination>')
    .description('Export a complete SDK application and its fixed dependencies')
    .option('--project <dir>', 'Project root', '.')
    .option('--json', 'Output as JSON')
    .action(async (file, destination, options) => {
      const { applicationExportCommand } = await import('../commands/application.js');
      await applicationExportCommand(file, destination, options);
    });

  application
    .command('uninstall <id>')
    .description('Preview entry removal or apply a confirmed preview hash; retain versions')
    .option('--project <dir>', 'Project root', '.')
    .option('--platform <id>', '只移除所选平台入口，可重复；省略则卸载全部入口', collect, [])
    .addOption(
      new Option('--scope <scope>', 'Install scope')
        .choices(['project', 'user'])
        .default('project'),
    )
    .option('--user-root <dir>', 'User application root')
    .option('--confirmation-hash <hash>', 'Confirmed current uninstall preview hash')
    .option('--json', 'Output as JSON')
    .action(async (id, options) => {
      const { applicationUninstallCommand } = await import('../commands/application.js');
      await applicationUninstallCommand(id, options);
    });
}

const creator = program
  .command('creator')
  .description('Create or resume Skill Creator candidates for /comet-any');

if (requestedArgs.includes('creator')) {
  creator
    .command('start <name>')
    .description('从自然语言目标启动可恢复创作')
    .option('--project <dir>', 'Project root', '.')
    .requiredOption('--goal <text>', '自然语言工作流目标')
    .requiredOption('--install-target <directory>', '项目内完整应用包导出目录')
    .option('--eval-config <file>', '可选Eval配置JSON；模型凭据只从执行环境注入')
    .addOption(
      new Option('--host <host>', '执行宿主').choices(['codex', 'claude-code']).default('codex'),
    )
    .option('--json', 'Output as JSON')
    .action(async (name, options) => {
      const { creatorStartCommand } = await import('../commands/creator.js');
      await creatorStartCommand(name, options);
    });

  creator
    .command('dispatch <name>')
    .description('领取创作动作、回传真实结果或提交当前用户决定')
    .option('--project <dir>', 'Project root', '.')
    .requiredOption('--request <path>', '当前SDK动作的JSON请求')
    .option('--json', 'Output as JSON')
    .action(async (name, options) => {
      const { creatorDispatchCommand } = await import('../commands/creator.js');
      await creatorDispatchCommand(name, options);
    });

  creator
    .command('list')
    .description('List Skill Creator candidates that can be resumed')
    .option('--project <dir>', 'Project root', '.')
    .option('--json', 'Output as JSON')
    .action(async (options) => {
      const { creatorListCommand } = await import('../commands/creator.js');
      await creatorListCommand(options);
    });

  creator
    .command('status <name>')
    .description('Read the current Creator Run, pending Actions, Waits, and evidence')
    .option('--project <dir>', 'Project root', '.')
    .option('--json', 'Output as JSON')
    .action(async (name, options) => {
      const { creatorStatusCommand } = await import('../commands/creator.js');
      await creatorStatusCommand(name, options);
    });

  creator
    .command('diff <name>')
    .description('Compare prepared Creator plans without advancing or approving the Run')
    .option('--project <dir>', 'Project root', '.')
    .option('--base <name>', 'Compare with another Creator Run instead of the previous plan')
    .option('--json', 'Output as JSON')
    .action(async (name, options) => {
      const { creatorDiffCommand } = await import('../commands/creator.js');
      await creatorDiffCommand(name, options);
    });

  creator
    .command('suggest <name>')
    .description('Preview test and revision suggestions from a matching saved application Eval')
    .option('--project <dir>', 'Project root', '.')
    .option('--eval-run <id>', 'Use this saved Eval instead of the Creator Run’s recorded result')
    .option('--json', 'Output as JSON')
    .action(async (name, options) => {
      const { creatorSuggestCommand } = await import('../commands/creator.js');
      await creatorSuggestCommand(name, options);
    });
  creator
    .command('next <name>')
    .description('Advance local Creator steps until blocked by a host Action or user decision')
    .option('--project <dir>', 'Project root', '.')
    .option('--json', 'Output as JSON')
    .action(async (name, options) => {
      const { creatorNextCommand } = await import('../commands/creator.js');
      await creatorNextCommand(name, options);
    });

  creator
    .command('guide')
    .description('Summarize /comet-any first-use, preferences, and resumable flows')
    .option('--project <dir>', 'Project root', '.')
    .option('--json', 'Output as JSON')
    .action(async (options) => {
      const { creatorGuideCommand } = await import('../commands/creator.js');
      await creatorGuideCommand(options);
    });

  creator
    .command('candidates')
    .description('Discover Skill candidates for Skill Creator authoring')
    .option('--project <dir>', 'Project root', '.')
    .option('--json', 'Output as JSON')
    .action(async (options) => {
      const { creatorCandidatesCommand } = await import('../commands/creator.js');
      await creatorCandidatesCommand(options);
    });
}

if (requestedArgs.includes('publish')) {
  publish
    .command('review <name>')
    .description('Build a validation summary before approval')
    .option('--project <dir>', 'Project root', '.')
    .requiredOption('--platform <id>', 'Reference platform id')
    .addOption(new Option('--scope <scope>', 'Install scope').choices(['global', 'project']))
    .option('--locale <locale>', 'Locale to compile')
    .option('--json', 'Output as JSON')
    .action(async (name, options) => {
      const { publishReviewCommand } = await import('../commands/publish.js');
      await publishReviewCommand(name, options);
    });

  publish
    .command('approve <name>')
    .description('Approve a Skill Creator candidate after validation')
    .option('--project <dir>', 'Project root', '.')
    .requiredOption('--reviewer <name>', 'Reviewer name')
    .option('--json', 'Output as JSON')
    .action(async (name, options) => {
      const { publishApproveCommand } = await import('../commands/publish.js');
      await publishApproveCommand(name, options);
    });

  publish
    .command('run <name>')
    .description('Generate an install candidate into .comet/bundles')
    .option('--project <dir>', 'Project root', '.')
    .requiredOption('--platform <id>', 'Reference platform id')
    .option('--overwrite', 'Replace an existing published Bundle')
    .option('--json', 'Output as JSON')
    .action(async (name, options) => {
      const { publishRunCommand } = await import('../commands/publish.js');
      await publishRunCommand(name, options);
    });

  publish
    .command('distribute <name>')
    .description('Preview or install a generated Skill Creator candidate')
    .option('--project <dir>', 'Project root', '.')
    .option('--platform <id>', 'Platform id', collect, [])
    .addOption(new Option('--scope <scope>', 'Install scope').choices(['global', 'project']))
    .option('--locale <locale>', 'Locale to distribute')
    .option('--overwrite', 'Overwrite existing target files')
    .option(
      '--skip-capability <capability>',
      'Explicitly skip an unsupported optional capability',
      collect,
      [],
    )
    .option('--confirm-executables', 'Confirm executable hook/script disclosures')
    .option('--preview', 'Preview platform writes without installing files')
    .option('--json', 'Output as JSON')
    .action(async (name, options) => {
      const { publishDistributeCommand } = await import('../commands/publish.js');
      await publishDistributeCommand(name, options);
    });
}

const bundle = program
  .command('bundle')
  .description('Manage advanced /comet-any Bundle state and audits');

if (requestedArgs.includes('bundle')) {
  bundle
    .command('status <name>')
    .description('Inspect an advanced Bundle and its current evidence')
    .option('--project <dir>', 'Project root', '.')
    .option('--json', 'Output as JSON')
    .action(async (name, options) => {
      const { bundleStatusCommand } = await import('../commands/bundle.js');
      await bundleStatusCommand(name, options);
    });

  bundle
    .command('list')
    .description('List advanced Bundles without using the SDK Creator Run list')
    .option('--project <dir>', 'Project root', '.')
    .option('--json', 'Output as JSON')
    .action(async (options) => {
      const { bundleListCommand } = await import('../commands/bundle.js');
      await bundleListCommand(options);
    });

  const draft = bundle.command('draft').description('Manage Bundle drafts');

  draft
    .command('create <name>')
    .description('Create an empty Bundle draft')
    .option('--project <dir>', 'Project root', '.')
    .addOption(new Option('--default-locale <locale>', 'Default locale').default('en'))
    .option('--locale-option <locale>', 'Supported locale', collect, [])
    .option('--engine', 'Enable optional Engine metadata')
    .option('--json', 'Output as JSON')
    .action(async (name, options) => {
      const { bundleDraftCreateCommand } = await import('../commands/bundle.js');
      await bundleDraftCreateCommand(name, options);
    });

  draft
    .command('optimize <bundle>')
    .description('Create an optimization draft from an existing Bundle root')
    .option('--project <dir>', 'Project root', '.')
    .option('--name <name>', 'Override draft name')
    .option('--json', 'Output as JSON')
    .action(async (source, options) => {
      const { bundleDraftOptimizeCommand } = await import('../commands/bundle.js');
      await bundleDraftOptimizeCommand(source, options);
    });

  bundle
    .command('compile <name>')
    .description('Dry-run compile a Bundle for one platform')
    .option('--project <dir>', 'Project root', '.')
    .requiredOption('--platform <id>', 'Platform id')
    .addOption(new Option('--scope <scope>', 'Install scope').choices(['global', 'project']))
    .option('--locale <locale>', 'Locale to compile')
    .option('--json', 'Output as JSON')
    .action(async (name, options) => {
      const { bundleCompileCommand } = await import('../commands/bundle.js');
      await bundleCompileCommand(name, options);
    });

  bundle
    .command('eval-plan <name>')
    .description('Estimate Bundle eval work')
    .option('--project <dir>', 'Project root', '.')
    .addOption(
      new Option('--level <level>', 'Eval level').choices(['quick', 'full']).default('quick'),
    )
    .option('--locale <locale>', 'Locale to compile')
    .option('--json', 'Output as JSON')
    .action(async (name, options) => {
      const { bundleEvalPlanCommand } = await import('../commands/bundle.js');
      await bundleEvalPlanCommand(name, options);
    });

  bundle
    .command('eval-record <name>')
    .description('Record structured Bundle eval evidence')
    .option('--project <dir>', 'Project root', '.')
    .requiredOption('--result <file>', 'Eval result JSON')
    .option('--json', 'Output as JSON')
    .action(async (name, options) => {
      const { bundleEvalRecordCommand } = await import('../commands/bundle.js');
      await bundleEvalRecordCommand(name, options);
    });

  bundle
    .command('review-summary <name>')
    .description('Build a Bundle review summary before approval')
    .option('--project <dir>', 'Project root', '.')
    .requiredOption('--platform <id>', 'Reference platform id')
    .addOption(new Option('--scope <scope>', 'Install scope').choices(['global', 'project']))
    .option('--locale <locale>', 'Locale to compile')
    .option('--json', 'Output as JSON')
    .action(async (name, options) => {
      const { bundleReviewSummaryCommand } = await import('../commands/bundle.js');
      await bundleReviewSummaryCommand(name, options);
    });

  bundle
    .command('review <name>')
    .description('Approve or reject a Bundle for publishing')
    .option('--project <dir>', 'Project root', '.')
    .option('--approve', 'Approve the Bundle')
    .option('--reject', 'Reject the Bundle')
    .requiredOption('--reviewer <name>', 'Reviewer name')
    .option('--json', 'Output as JSON')
    .action(async (name, options) => {
      const { bundleReviewCommand } = await import('../commands/bundle.js');
      await bundleReviewCommand(name, options);
    });

  bundle
    .command('publish <name>')
    .description('Publish an approved Bundle into .comet/bundles')
    .option('--project <dir>', 'Project root', '.')
    .requiredOption('--platform <id>', 'Reference platform id')
    .option('--overwrite', 'Replace an existing published Bundle')
    .option('--json', 'Output as JSON')
    .action(async (name, options) => {
      const { bundlePublishCommand } = await import('../commands/bundle.js');
      await bundlePublishCommand(name, options);
    });

  bundle
    .command('distribute <name>')
    .description('Install a ready Bundle across selected platforms')
    .option('--project <dir>', 'Project root', '.')
    .option('--platform <id>', 'Platform id', collect, [])
    .addOption(new Option('--scope <scope>', 'Install scope').choices(['global', 'project']))
    .option('--locale <locale>', 'Locale to distribute')
    .option('--overwrite', 'Overwrite existing target files')
    .option(
      '--skip-capability <capability>',
      'Explicitly skip an unsupported optional capability',
      collect,
      [],
    )
    .option('--confirm-executables', 'Confirm executable hook/script disclosures')
    .option('--preview', 'Preview platform writes without installing files')
    .option('--json', 'Output as JSON')
    .action(async (name, options) => {
      const { bundleDistributeCommand } = await import('../commands/bundle.js');
      await bundleDistributeCommand(name, options);
    });
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function classicGroupArgs(argv: readonly string[]): string[] | null {
  const args = argv.slice(2);
  const classicIndex = args[0] === '--' ? 1 : 0;
  return args[classicIndex] === 'classic' ? args.slice(classicIndex + 1) : null;
}

async function runCli(): Promise<void> {
  if (process.argv.includes('--json') || runtimeCommandRequested)
    configureCommandUsageErrors(program);
  try {
    // Check owns every argument after --, including flags Commander would consume.
    const raw = process.argv.slice(process.argv[2] === '--' ? 3 : 2);
    if (raw[0] === 'help' && raw.length === 2) {
      const target = raw[1];
      if (target === 'native') {
        const { runNativeFacade } = await import('../commands/native.js');
        process.exitCode = await runNativeFacade(['--help']);
        return;
      }
      if (target === 'classic') {
        const { runClassicGroupFacade } = await import('../commands/classic.js');
        process.exitCode = await runClassicGroupFacade(['--help']);
        return;
      }
      if (PUBLIC_CLASSIC_COMMANDS.includes(target as PublicClassicCommand)) {
        const { runClassicFacade } = await import('../commands/classic.js');
        process.exitCode = await runClassicFacade(target as PublicClassicCommand, ['--help']);
        return;
      }
    }
    if (raw[0] === 'check') {
      const { runClassicFacade } = await import('../commands/classic.js');
      process.exitCode = await runClassicFacade('check', raw.slice(1));
      return;
    }
    const classicArgs = classicGroupArgs(process.argv);
    if (classicArgs) {
      const { runClassicGroupFacade } = await import('../commands/classic.js');
      process.exitCode = await runClassicGroupFacade(classicArgs);
      return;
    }

    // CLI 的入口始终是 Node 参数布局，包括 Electron 以 Node 模式启动的场景。
    await program.parseAsync(process.argv, { from: 'node' });
  } catch (error) {
    if (error instanceof Error && 'exitCode' in error && error.exitCode === 0) return;
    if (runtimeCommandRequested) {
      await reportRuntimeCliFailure(error);
      return;
    }
    const cancelled = error instanceof Error && error.name === 'ExitPromptError';
    const message = cancelled ? 'Command cancelled by user' : errorMessage(error);
    if (process.argv.includes('--json')) {
      const usage = commandUsageForError(error);
      console.log(
        JSON.stringify(
          {
            status: cancelled ? 'cancelled' : 'failed',
            error: message,
            ...(usage ? { usage } : {}),
          },
          null,
          2,
        ),
      );
      console.error(`${cancelled ? 'Cancelled' : 'Error'}: ${message}`);
    } else {
      console.error(`\n  ${cancelled ? 'Cancelled.' : `Error: ${message}`}\n`);
    }
    process.exitCode = cancelled ? 130 : 1;
  }
}

await runCli();
