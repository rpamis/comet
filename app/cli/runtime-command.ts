import { Command } from 'commander';
import { randomUUID } from 'node:crypto';
import { getCurrentVersion } from '../../platform/version/version.js';
import { commandUsageForError, configureCommandUsageErrors } from './command-usage.js';

/** 公共 CLI 与轻量入口共用参数和错误协议，执行逻辑仍由 Runtime command 承担。 */
export function registerRuntimeCommand(program: Command, quietErrors = false): Command {
  const runtime = program
    .command('runtime')
    .description('Run portable Skill workflows through the Runtime SDK');

  runtime
    .command('inspect <run-id>')
    .description('Explain recorded work, decisions and recovery without advancing the Run')
    .option(
      '--application <id>',
      'native, classic-full, classic-hotfix, classic-tweak or a fixed application ID',
    )
    .option('--creator', 'Read a Creator Run')
    .option('--root-dir <dir>', 'Read a portable SDK Run from its file store')
    .option('--project-root <dir>', 'Project containing the application or Creator Run', '.')
    .option('--json', 'Output as JSON')
    .action(async (runId, options) => {
      const { runtimeInspectCommand } = await import('../commands/runtime-inspect.js');
      await runtimeInspectCommand(runId, options);
    });

  runtime
    .command('dispatch')
    .description('Submit a JSON Runtime request and return its result as JSON')
    .requiredOption('--request <file>', 'JSON request containing operation and command fields')
    .option(
      '--workflow <file>',
      'JSON workflow definition; repeat to register multiple workflows',
      (value: string, previous: string[]) => [...previous, value],
      [],
    )
    .option('--application <id>', '内置应用或当前项目已启动的 SDK 应用身份')
    .option('--application-file <file>', '完整 SDK 应用包的 application.json 入口')
    .option(
      '--root-dir <dir>',
      'Directory for persistent Runtime state; fixed for built-in applications',
    )
    .option('--project-root <dir>', 'Project context passed to this request', '.')
    .option(
      '--path <path>',
      'Known project-relative target for context on a Native or built-in Classic claim',
    )
    .option('--with-context', '显式请求在领取时检索任务上下文')
    .option('--json', 'Output as JSON (default)')
    .option(
      '--details',
      'Return the complete persisted Run and history (inspect is complete by default)',
    )
    .addHelpText(
      'after',
      `
Application requests:
  comet runtime dispatch --application native --request request.json --project-root .
  comet runtime dispatch --application-file ./application.json --request request.json --project-root .
Portable workflow requests:
  comet runtime dispatch --workflow workflow.json --root-dir .comet/runs --request request.json

Cancel stops scheduling and preserves work. A claimed host must stop its execution and child tasks,
then acknowledge using acknowledge-stopped.stoppedActions (also supported by cancel.stoppedActions) with the original actionId, attempt, inputHash,
claimToken and nonempty evidence. Native status shows cancelling until executions are stopped and current selection cleanup completes.

Queries do not load application execution modules. Use operation query with view current, summary,
history (limit 1–100, default 25; cursor binds storage, Run, revision and filter), action or artifact.
Artifact queries return only bound references; they never read a requested resource path.
Fixed applications support inspect-storage-index, audit-storage-index and rebuild-storage-index.
Audit/rebuild require the expectedEpoch from inspection; storage operations reject application-file and root-dir.

The request file is a JSON object, for example {"operation":"inspect","runId":"change-name"}.
Store request files outside the project checkout, for example in the operating system temporary directory. Read-only inspect/query does not register new in-project transport files; an unregistered or tracked request remains a candidate input.
Built-in applications: native, classic-full, classic-hotfix, classic-tweak.
Use --application <id> to resume an application already selected in this project.
Choose one application selector, or use --workflow with --root-dir for a portable workflow.
Mutations must use the current Run revision, Action or Wait identity required by the operation.`,
    )
    .action(async (options) => {
      const { runtimeDispatchCommand } = await import('../commands/runtime.js');
      const result = await runtimeDispatchCommand(options, {
        output: 'compact',
        completeNativeReport: true,
      });
      console.log(JSON.stringify(result.cliResponse ?? result.response, null, 2));
      process.exitCode = result.exitCode;
    });

  if (quietErrors) runtime.configureOutput({ writeErr: () => undefined });
  configureCommandUsageErrors(runtime);
  return runtime;
}

export async function reportRuntimeCliFailure(error: unknown): Promise<void> {
  const message = error instanceof Error ? error.message : String(error);
  const usage = commandUsageForError(error);
  // 参数解析尚未执行请求，不加载 Runtime、应用、依赖审查或存储模块。
  console.log(
    JSON.stringify(
      {
        protocolVersion: 1,
        requestId: randomUUID(),
        status: 'failed',
        error: { code: 'INVALID_REQUEST', message: `Runtime 命令参数无效：${message}` },
        ...(usage ? { usage } : {}),
      },
      null,
      2,
    ),
  );
  process.exitCode = 64;
}

export async function runRuntimeCli(argv: readonly string[]): Promise<void> {
  const program = new Command()
    .name('comet')
    .version(getCurrentVersion(), '-v, --version', 'Output the current version')
    .helpOption('-h, --help', 'Display command help')
    .addHelpCommand('help [command]', 'Display help for a command')
    .exitOverride();
  registerRuntimeCommand(program, true);
  configureCommandUsageErrors(program);
  try {
    await program.parseAsync([...argv], { from: 'user' });
  } catch (error) {
    if (error instanceof Error && 'exitCode' in error && error.exitCode === 0) return;
    await reportRuntimeCliFailure(error);
  }
}
