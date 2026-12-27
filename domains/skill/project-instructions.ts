import type { SkillLanguageId } from './languages.js';
import path from 'path';
import { promises as fs } from 'fs';
import { resolveProtectedProjectInstructionPath } from '../workflow-contract/protected-project-path.js';
import type { WorkflowClaudeInstructions } from '../workflow-contract/types.js';
import { fileExists } from '../../platform/fs/file-system.js';
import {
  mergeManagedMarkdownBlock,
  removeManagedMarkdownBlock,
  removeManagedMarkdownBlockText,
  type ManagedMarkdownBlockResult,
} from './managed-markdown.js';

export const COMET_AMBIENT_RESUME_TAG = 'comet-ambient-resume';
export const PROJECT_INSTRUCTION_FILES = ['AGENTS.md', 'CLAUDE.md'] as const;

export interface ProjectInstructionResult {
  files: Array<{ file: string; result: ManagedMarkdownBlockResult }>;
  changed: number;
}

export interface ProjectInstructionRemovalResult {
  files: Array<{ file: string; result: ManagedMarkdownBlockResult }>;
  removed: number;
}

const DIRECT_AGENTS_IMPORT_PATTERN =
  /(?:^|[\s([{"'])@(?:\.\/)?AGENTS\.md(?=$|[\s\])}>,!?:;]|[.,](?=\s|$))/u;

function stripInlineMarkdownCode(line: string): string {
  let output = '';
  let delimiter = '';
  let index = 0;

  while (index < line.length) {
    if (line[index] !== '`') {
      if (!delimiter) output += line[index];
      index += 1;
      continue;
    }

    let end = index + 1;
    while (end < line.length && line[end] === '`') end += 1;
    const marker = line.slice(index, end);
    if (!delimiter) {
      delimiter = marker;
    } else if (marker === delimiter) {
      delimiter = '';
    }
    index = end;
  }

  return output;
}

function hasDirectAgentsImport(content: string): boolean {
  let fence: { marker: '`' | '~'; length: number } | null = null;

  for (const rawLine of content.replace(/\r\n/gu, '\n').split('\n')) {
    if (/^(?: {4}|\t)/u.test(rawLine)) continue;
    const fenceMatch = /^\s*(`{3,}|~{3,})/u.exec(rawLine);
    if (fence) {
      if (fenceMatch && fenceMatch[1][0] === fence.marker && fenceMatch[1].length >= fence.length) {
        fence = null;
      }
      continue;
    }
    if (fenceMatch) {
      fence = { marker: fenceMatch[1][0] as '`' | '~', length: fenceMatch[1].length };
      continue;
    }
    if (DIRECT_AGENTS_IMPORT_PATTERN.test(stripInlineMarkdownCode(rawLine))) return true;
  }

  return false;
}

function normalizeInstructionTarget(target: string): string {
  const normalized = path.normalize(target);
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
}

export function renderCometAmbientResumeContent(languageId: SkillLanguageId): string {
  if (languageId === 'zh') {
    return [
      '<!-- Managed by Comet. Edits inside this block may be replaced by comet init/update. -->',
      '<!-- Contract: comet.resume_probe.v2 -->',
      '',
      '## Comet Ambient Resume',
      '',
      '在这个仓库中，开始处理需要改动或调查的任务前，如果可能存在活跃 Comet workflow，先复用仍能定位原流程、change 和执行工作区的 continuation。压缩或交接时保留平台提供的会话启动目录和当前动作。',
      '- 缺少有效续行信息时，将平台提供的会话启动目录代入 `comet resume-probe "<agent-session-start-directory>" --stdin --json`，通过 stdin 传入用户原话。只有核实工具仍在启动目录时才可简写为 `comet resume-probe . --stdin --json`。缺少启动目录时不要猜测或扫描其他仓库。明确请求恢复时说明缺少目录，普通任务按原规则处理。',
      '- 用返回的 `projectRoot` 定位配置与 change。按 `resume.projectRoot` 或当前 Runtime 指定的工作区执行原命令。切换子仓进行编译、编辑或 Git 操作时保留原项目。',
      '',
      '- 如果用户通过宿主明确调用任意 Comet Skill（例如 `@comet`、`/comet`、`@comet-native` 或 `/comet-hotfix`），显式调用优先于本恢复协议；不要运行 resume probe，直接进入被调用的 Skill。',
      '- 如果用户通过宿主明确调用的是非 Comet 的 Skill 或斜杠命令，任务意图已由该调用明确：不要运行 resume probe，直接执行该 Skill。',
      '- 如果你正在 Comet 流程内（包括正在等待用户回复你在流程中提出的问题），不要运行 resume probe；把这类回复（例如方案/选项选择）当作当前 change 的继续，直接按用户的选择推进。',
      '- 选择工作流时，只信任返回的 `workflow`、`skill` 和 `entrySource`。不得扫描或切换另一套 workflow。',
      '- 返回 `auto_resume` 时，简短说明选中的需求，进入 `nextCommand` 指向的永久入口，并沿用 `resume` 中的工作区和下一步。已有信息足够时直接使用，缺少当前动作详情时再查状态。',
      '- 返回 `ask_user` 时，优先采用已有的 `resume.question` 和选项，调用当前会话匹配的单选卡、多选卡或业务审批卡。确认是否恢复一个候选时用单选卡。当前问题没有匹配工具时才用文字。收到实际答复后再继续。',
      '- `reasonCode: ambient-resume-confirmation-required` 表示发现了相关 change，但本会话尚未确认进入。展示名称和阶段，询问本次是否继续该流程；收到确认后直接加载返回的 `skill`，无需再次扫描。拒绝时按普通任务处理，保留原 change、selection、批准和阶段写入约束。',
      '- 如果当前请求未明确调用 Comet Skill，且 probe 返回 `out_of_scope` 或 `none`，不要进入 Comet workflow。',
      '- `out_of_scope` 或 `none` 只表示不要因为这个新请求进入 Comet workflow；它绝不表示要暂停或退出一个已在进行的 Comet 流程。',
      '- 如果配置或状态无效且没有 `nextCommand`，停止并报告原因；不要猜测另一个 workflow。',
      '- 不能只因为存在 active change 就把无关任务挂到该 change。Native 的未提交改动由 Native 入口检查，不由探针自动归因。',
      '',
    ].join('\n');
  }

  return [
    '<!-- Managed by Comet. Edits inside this block may be replaced by comet init/update. -->',
    '<!-- Contract: comet.resume_probe.v2 -->',
    '',
    '## Comet Ambient Resume',
    '',
    'In this repository, before starting work that may need code changes or investigation, reuse a valid continuation identifying the original workflow, change and execution workspace when a Comet workflow may already be active. Preserve the platform session start directory and current action across compaction and handoffs.',
    '- Without a valid continuation, substitute the platform-provided session start directory in `comet resume-probe "<agent-session-start-directory>" --stdin --json` and pass the original request on stdin. Use `comet resume-probe . --stdin --json` only after verifying the tool is still in that directory. If it is unavailable, do not guess or scan other repositories. Report a missing directory for explicit recovery requests and handle ordinary tasks normally.',
    '- Use the returned `projectRoot` for configuration and change lookup. Run the original command in `resume.projectRoot` or the workspace specified by the current Runtime. Editing, compiling or running Git in a child repository preserves the original project.',
    '',
    '- If the user explicitly invokes any Comet Skill through the host (for example, `@comet`, `/comet`, `@comet-native`, or `/comet-hotfix`), that explicit invocation takes precedence over this resume protocol; do not run the resume probe, and enter the invoked Skill directly.',
    '- If the user explicitly invokes a non-Comet skill or slash command through the host, the task intent is already explicit in that invocation: do not run the resume probe, and execute the invoked skill directly.',
    '- If you are already inside a Comet flow (including while waiting for the user to answer a question you asked in that flow), do not run the resume probe; treat replies such as option picks as continuation of the current change and proceed directly with the chosen option.',
    '- Trust only the returned `workflow`, `skill`, and `entrySource` when choosing the workflow. Do not scan or switch to the other workflow.',
    '- For `auto_resume`, name the selected change and enter the permanent entry in `nextCommand`. Use the worktree and next step in `resume`. Query status if you need more detail about the current action.',
    '- For `ask_user`, use `resume.question` and its choices when available. Call the matching single-select, multi-select, or business approval card exposed in the session. Use single-select to confirm whether to resume one candidate. Use text only if the question has no matching tool. Wait for the actual reply before continuing.',
    '- `reasonCode: ambient-resume-confirmation-required` means a related change was found, but this session has not confirmed entry. Show its name and phase and ask whether this request should continue that workflow. After confirmation, load the returned `skill` directly without scanning again. If declined, handle the ordinary request while preserving the original change, selection, approvals, and phase write constraints.',
    '- If the current request did not explicitly invoke a Comet Skill and the probe returns `out_of_scope` or `none`, do not enter the Comet workflow.',
    '- An `out_of_scope` or `none` result only means do not enter the Comet workflow for this new request; it never pauses or exits a Comet flow that is already in progress.',
    '- If configuration or state is invalid and `nextCommand` is absent, stop and report the reason; do not guess another workflow.',
    '- Never attach unrelated work merely because an active change exists. The Native entry inspects uncommitted work; the probe does not attribute it automatically.',
    '',
  ].join('\n');
}

async function isSameInstructionFile(left: string, right: string): Promise<boolean> {
  if (normalizeInstructionTarget(left) === normalizeInstructionTarget(right)) return true;
  try {
    const [a, b] = await Promise.all([
      fs.stat(left, { bigint: true }),
      fs.stat(right, { bigint: true }),
    ]);
    return a.ino !== 0n && a.dev === b.dev && a.ino === b.ino;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}

async function removeClaudeResumeBlock(target: string): Promise<ManagedMarkdownBlockResult> {
  if (!(await fileExists(target))) return { action: 'missing', changed: false };
  const next = removeManagedMarkdownBlockText(
    await fs.readFile(target, 'utf8'),
    COMET_AMBIENT_RESUME_TAG,
  );
  if (next === null) return { action: 'missing', changed: false };
  // By default Claude Code skips AGENTS.md whenever a CLAUDE.md exists, even an empty one.
  // Deleting without writing the empty text first keeps a failed delete retryable.
  if (next.trim()) {
    await fs.writeFile(target, next, 'utf8');
  } else {
    await fs.rm(target);
  }
  return { action: 'removed', changed: true };
}

export async function installCometProjectInstructions(
  projectPath: string,
  languageId: SkillLanguageId,
  platformIds: readonly string[] = ['claude'],
  claudeInstructions: WorkflowClaudeInstructions = 'claude_md',
): Promise<ProjectInstructionResult> {
  const content = renderCometAmbientResumeContent(languageId);
  const files = [];

  const agents = await resolveProtectedProjectInstructionPath(projectPath, 'AGENTS.md');
  // agents_md never writes CLAUDE.md, so clearing a stale Comet block is safe without a Claude target.
  const claude =
    platformIds.includes('claude') || claudeInstructions === 'agents_md'
      ? await resolveProtectedProjectInstructionPath(projectPath, 'CLAUDE.md')
      : undefined;
  const separateClaude = claude
    ? !(await isSameInstructionFile(agents.target, claude.target))
    : false;
  const claudeImportsAgents =
    claude && separateClaude && claude.exists
      ? hasDirectAgentsImport(await fs.readFile(claude.target, 'utf8'))
      : false;

  const agentsResult = await mergeManagedMarkdownBlock(agents.target, {
    tagName: COMET_AMBIENT_RESUME_TAG,
    content,
  });
  files.push({ file: 'AGENTS.md', result: agentsResult });

  if (claude) {
    if (separateClaude) {
      const result =
        claudeInstructions === 'agents_md'
          ? await removeClaudeResumeBlock(claude.target)
          : claudeImportsAgents
            ? await removeManagedMarkdownBlock(claude.target, COMET_AMBIENT_RESUME_TAG)
            : await mergeManagedMarkdownBlock(claude.target, {
                tagName: COMET_AMBIENT_RESUME_TAG,
                content,
              });
      files.push({ file: 'CLAUDE.md', result });
    }
  }

  return {
    files,
    changed: files.filter((entry) => entry.result.changed).length,
  };
}

export async function syncCometProjectInstructions(
  projectPath: string,
  languageId: SkillLanguageId,
  ambientResumeEnabled: boolean,
  platformIds: readonly string[] = ['claude'],
  claudeInstructions: WorkflowClaudeInstructions = 'claude_md',
): Promise<{ changed: number }> {
  if (!ambientResumeEnabled) {
    const result = await removeCometProjectInstructions(projectPath, claudeInstructions);
    return { changed: result.removed };
  }

  const result = await installCometProjectInstructions(
    projectPath,
    languageId,
    platformIds,
    claudeInstructions,
  );
  return { changed: result.changed };
}

export async function removeCometProjectInstructions(
  projectPath: string,
  claudeInstructions: WorkflowClaudeInstructions = 'claude_md',
): Promise<ProjectInstructionRemovalResult> {
  const files = [];
  const agents = await resolveProtectedProjectInstructionPath(projectPath, 'AGENTS.md');

  for (const file of PROJECT_INSTRUCTION_FILES) {
    const instruction =
      file === 'AGENTS.md'
        ? agents
        : await resolveProtectedProjectInstructionPath(projectPath, file);
    const separateClaude =
      file === 'CLAUDE.md' && !(await isSameInstructionFile(instruction.target, agents.target));
    const result =
      separateClaude && claudeInstructions === 'agents_md'
        ? await removeClaudeResumeBlock(instruction.target)
        : await removeManagedMarkdownBlock(instruction.target, COMET_AMBIENT_RESUME_TAG);
    files.push({ file, result });
  }

  return {
    files,
    removed: files.filter((entry) => entry.result.action === 'removed').length,
  };
}
