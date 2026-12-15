import path from 'path';
import { inspectCometProjectStatus } from '../../domains/comet-entry/project-status.js';
import type { ChangeStatus, CometProjectStatus } from '../../domains/comet-entry/types.js';
import { requiresBranchBinding } from '../../domains/comet-classic/classic-branch-binding.js';
import {
  classicLocale,
  classicStatusSummaryLine,
} from '../../domains/comet-classic/classic-output-language.js';
import type { RecordedCommandCheck } from '../../domains/comet-classic/classic-command-checks.js';
import type { NativePortableStatusProjection } from '../../domains/comet-native/native-portable-status.js';
import type { NativeSdkStatusProjection } from '../../domains/comet-native/native-sdk-status.js';
import { nativeStatusSummaryLine } from '../../domains/comet-native/native-output-language.js';
import { resolveProjectLanguage } from './resume-probe.js';
import type { CliOutputLocale } from '../../domains/workflow-contract/output-envelope.js';
import type { RuntimeProgress } from '../../domains/engine/runtime-inspection.js';

export function formatRuntimeProgress(progress: RuntimeProgress, locale: CliOutputLocale): string {
  const zh = locale === 'zh-CN';
  const { latestSettled, succeeded, failed, active, blocker } = progress;
  const next = {
    reconcile: '先核对原执行结果和副作用，暂勿重试。',
    blocked: '先解决当前阻塞，再沿用原任务。',
    'in-progress': '原执行者仍持有任务，请先核对进度。',
    decision: '等待用户对当前方案做决定。',
    evidence: '沿用原工作流补充缺失的证据。',
    child: '通过父工作流继续管理子任务。',
    action: '可通过原工作流领取待处理任务。',
    ready: '已有可推进的步骤，请通过原工作流继续。',
    waiting: '请核对待处理工作和子任务。',
    completed: '流程已完成。',
    cancelled: '流程已取消，请核对未结束的外部工作。',
    failed: '请核对失败记录及可用的恢复方式。',
  }[progress.kind];
  const recent = latestSettled ? `${latestSettled.stepId} (${latestSettled.status})` : null;
  const current = active.map((a) =>
    [a.stepId, a.sessionId ?? a.executorId].filter(Boolean).join(' @ '),
  );
  return [
    zh
      ? `动作成功 ${succeeded}，失败 ${failed}`
      : `Actions succeeded ${succeeded}, failed ${failed}`,
    progress.historyIncomplete &&
      (zh
        ? '步骤记录不完整，最近进度未知。'
        : 'Incomplete history. The latest settled step is unknown.'),
    recent && (zh ? `最近已处理步骤 ${recent}` : `Latest settled step ${recent}`),
    ...current,
    ...progress.decisions,
    ...progress.evidence,
    ...progress.children,
    blocker,
    zh ? next : progress.instruction,
  ]
    .filter(Boolean)
    .join(' · ');
}

function formatMissingEvidence(missingEvidence: readonly string[]): string {
  return missingEvidence.join(', ');
}

function displayCommandArgs(args: readonly string[]): string {
  return args
    .map((value) => (/^[A-Za-z0-9_./:=+@-]+$/u.test(value) ? value : JSON.stringify(value)))
    .join(' ');
}

function formatRuntimeCheckRecovery(
  nextCommand: string | null,
  missingEvidence: readonly string[],
): string {
  const missing = formatMissingEvidence(missingEvidence);
  if (nextCommand) {
    return `run ${nextCommand} or restore missing evidence (${missing}), then rerun comet doctor`;
  }
  return `restore missing evidence (${missing}) and rerun comet doctor`;
}

function formatCommandCheck(check: RecordedCommandCheck): string {
  const result = check.exitCode === 0 ? 'pass' : `fail exit=${check.exitCode}`;
  return `${result} (${check.command}; cwd: ${check.cwd}; recorded: ${check.timestamp})`;
}

function displayChangeSection(
  title: string,
  changes: ChangeStatus[],
  locale: CliOutputLocale,
  error?: string,
): void {
  console.log(`${title}:\n`);
  if (error) {
    console.log(locale === 'zh-CN' ? '  状态读取失败：' : '  Could not read changes:');
    console.log(`  ${error}\n`);
    console.log('  NEXT: comet doctor\n');
    return;
  }
  if (changes.length === 0) {
    console.log(locale === 'zh-CN' ? '  没有进行中的需求。\n' : '  No active changes.\n');
    return;
  }

  for (let i = 0; i < changes.length; i++) {
    const c = changes[i];
    const estimate = c.taskProgressSource === 'local-estimate';
    const estimateLabel = locale === 'zh-CN' ? '，本地估算' : ', local estimate';
    let taskStr = '';
    if (c.tasksTotal > 0) {
      taskStr = ` [${c.tasksCompleted}/${c.tasksTotal} tasks${estimate ? estimateLabel : ''}]`;
    } else if (estimate) {
      taskStr =
        locale === 'zh-CN' ? ' [OpenSpec 任务进度未确认]' : ' [OpenSpec task progress unconfirmed]';
    }
    const classification = c.cometManaged ? 'Comet' : 'OpenSpec';
    const phase = c.phase ? `phase: ${c.phase}` : 'plain change';
    console.log(`  ${i + 1}. ${c.name} [${classification}] [${phase}${taskStr}]`);
    console.log(
      `     ${classicStatusSummaryLine({
        name: c.name,
        phase: c.phase,
        tasksCompleted: c.tasksCompleted,
        tasksTotal: c.tasksTotal,
        error: Boolean(c.error),
        managed: c.cometManaged,
        locale,
      })}`,
    );
    if (c.error) {
      console.log(`     error: ${c.error}`);
      console.log('     next: inspect the Classic state file and rerun comet doctor');
      console.log();
      continue;
    }
    if (!c.cometManaged) {
      if (c.archiveReady) console.log(`     recommended archive: ${c.recommendedArchiveCommand}`);
      console.log();
      continue;
    }
    console.log(`     workflow: ${c.workflow} | build_mode: ${c.buildMode}`);
    if (c.isolation) {
      const branchSuffix =
        requiresBranchBinding(c.isolation) && c.boundBranch ? ` (bound: ${c.boundBranch})` : '';
      console.log(`     isolation: ${c.isolation}${branchSuffix}`);
    }
    if (c.currentStep) console.log(`     run_step: ${c.currentStep}`);
    console.log(`     runtime_mode: ${c.runtimeMode}`);
    if (c.progress) console.log(`     ${formatRuntimeProgress(c.progress, locale)}`);
    if (c.runtimeEval) {
      const suffix = c.runtimeEval.passed
        ? `(${c.runtimeEval.stepId})`
        : `(${c.runtimeEval.stepId}; missing: ${formatMissingEvidence(c.runtimeEval.missingEvidence)})`;
      console.log(`     runtime_check: ${c.runtimeEval.passed ? 'pass' : 'fail'} ${suffix}`);
    }
    if (c.commandChecks?.build) {
      console.log(`     build_check: ${formatCommandCheck(c.commandChecks.build)}`);
    }
    if (c.commandChecks?.verify) {
      console.log(`     verify_check: ${formatCommandCheck(c.commandChecks.verify)}`);
    }
    if (c.designDoc) console.log(`     design: ${c.designDoc}`);
    if (c.plan) console.log(`     plan:   ${c.plan}`);
    if (c.phase === 'verify') console.log(`     verify_result: ${c.verifyResult}`);
    if (c.runtimeEval && !c.runtimeEval.passed) {
      console.log(
        `     next: ${formatRuntimeCheckRecovery(c.nextCommand, c.runtimeEval.missingEvidence)}`,
      );
    } else if (c.nextCommand && (!c.progress || ['action', 'ready'].includes(c.progress.kind))) {
      console.log(`     next: ${c.nextCommand}`);
    }
    if (c.archiveReady) console.log(`     recommended archive: ${c.recommendedArchiveCommand}`);
    console.log();
  }
}

function displayNativeChanges(
  section: CometProjectStatus['workflows']['native'],
  locale: CliOutputLocale,
): void {
  console.log(locale === 'zh-CN' ? 'Native 需求：\n' : 'Native Changes:\n');
  if (section.error) {
    console.log(`     ${nativeSummaryLocaleText('section-error', locale)}`);
    console.log(`  error: ${section.error}\n`);
    return;
  }
  if (section.changes.length === 0) {
    console.log(locale === 'zh-CN' ? '  没有进行中的需求。\n' : '  No active changes.\n');
    return;
  }
  for (let index = 0; index < section.changes.length; index++) {
    const change = section.changes[index];
    if (!('phase' in change)) {
      console.log(`  ${index + 1}. ${change.name} [Native] [phase: invalid]`);
      console.log(
        `     ${classicStatusSummaryLine({ name: change.name, phase: null, error: true, managed: true, locale })}`,
      );
      console.log(`     error: ${change.error}`);
      console.log(
        `     next: inspect the change state or rerun comet native doctor ${change.name}`,
      );
      console.log();
      continue;
    }
    if ('stateVersion' in change) {
      displayPortableNativeChange(change, index + 1, locale);
      continue;
    }
    console.log(`  ${index + 1}. ${change.name} [Native] [phase: ${change.phase}]`);
    console.log(`     ${nativeSummaryLocaleText('legacy', locale, change.name)}`);
    console.log(
      `     approval: ${change.approval ?? 'pending'} | verification: ${change.verificationResult} | spec_changes: ${change.specChanges}`,
    );
    if (change.selected) console.log('     selected: true');
    if (change.error) console.log(`     error: ${change.error}`);
    if (change.nextCommand) console.log(`     next: ${change.nextCommand}`);
    console.log();
  }
}

function nativeSummaryLocaleText(
  kind: 'section-error' | 'legacy',
  locale: CliOutputLocale,
  name?: string,
): string {
  if (kind === 'section-error') {
    return locale === 'zh-CN'
      ? '→ Native 状态暂时读取失败，原因见下方。'
      : '→ Native status could not be read right now; see the error below.';
  }
  return locale === 'zh-CN'
    ? `→ ${name}：旧格式 Native 需求，首次推进时会自动升级到当前格式。`
    : `→ ${name}: a legacy-format Native change; it upgrades automatically on the next advancing command.`;
}

function displayPortableNativeChange(
  change: NativePortableStatusProjection | NativeSdkStatusProjection,
  index: number,
  locale: CliOutputLocale,
): void {
  console.log(`  ${index}. ${change.name} [Native] [phase: ${change.phase}]`);
  console.log(
    `     ${nativeStatusSummaryLine({
      name: change.name,
      phase: change.phase,
      status: change.status,
      acceptance: change.acceptance,
      locale,
    })}`,
  );
  console.log(
    `     status: ${change.status} | verification: ${change.verificationResult} | acceptance: ${change.acceptance.passed}/${change.acceptance.total}`,
  );
  if (change.workspace.bindingState !== 'aligned') {
    console.log(`     workspace: ${change.workspace.message ?? change.workspace.bindingState}`);
  }
  const { continuation } = change;
  if ('progress' in change) console.log(`     ${formatRuntimeProgress(change.progress, locale)}`);
  if (continuation.requiresUserDecision && continuation.userCommunication.message) {
    console.log(`     next: ${continuation.userCommunication.message}`);
  } else if (
    continuation.commandArgs &&
    (!('progress' in change) ||
      !['reconcile', 'in-progress', 'blocked', 'child'].includes(change.progress.kind))
  ) {
    console.log(`     next: ${displayCommandArgs(continuation.commandArgs)}`);
  } else if (continuation.mode === 'wait' || continuation.mode === 'reconcile') {
    console.log(`     next: ${continuation.userCommunication.agentInstruction}`);
  }
  console.log();
}

function displayDefaultEntry(
  defaultEntry: CometProjectStatus['defaultEntry'],
  locale: CliOutputLocale,
): void {
  const label = locale === 'zh-CN' ? '默认入口' : 'Default Entry';
  if ('error' in defaultEntry) {
    console.log(`${label}: error (${defaultEntry.error})\n`);
    return;
  }
  console.log(
    `${label}: ${defaultEntry.workflow} -> /${defaultEntry.skill} [${defaultEntry.source}]\n`,
  );
}

function displayStatus(status: CometProjectStatus, locale: CliOutputLocale): void {
  displayDefaultEntry(status.defaultEntry, locale);
  console.log(
    `${locale === 'zh-CN' ? '发现范围：当前工作区' : 'Discovery: current worktree'} (${status.discovery.projectRoot})\n`,
  );
  if (status.applications.error || status.applications.changes.length > 0) {
    console.log(locale === 'zh-CN' ? '应用 Run：\n' : 'Application Runs:\n');
    if (status.applications.error) console.log(`  error: ${status.applications.error}\n`);
    for (const selected of status.applications.changes) {
      console.log(
        `  ${selected.applicationId}:${selected.name} [${'run' in selected ? selected.run.status : 'blocked'}]`,
      );
      if ('error' in selected)
        console.log(`     error: ${selected.error.code}: ${selected.error.message}`);
      if ('run' in selected) console.log(`     revision: ${selected.run.revision}`);
      if ('progress' in selected)
        console.log(`     ${formatRuntimeProgress(selected.progress, locale)}`);
      console.log(`     inspect: ${displayCommandArgs(selected.inspection.commandArgs)}`);
      console.log(`     request: ${JSON.stringify(selected.inspection.request)}\n`);
    }
  }
  displayNativeChanges(status.workflows.native, locale);
  displayChangeSection(
    locale === 'zh-CN' ? 'Classic 需求' : 'Classic Changes',
    status.workflows.classic.changes,
    locale,
    status.workflows.classic.error,
  );
  displayChangeSection(
    locale === 'zh-CN' ? '未由 Comet 管理的 OpenSpec 需求' : 'Unmanaged OpenSpec Changes',
    status.unmanagedOpenSpec,
    locale,
  );
}

interface StatusOptions {
  json?: boolean;
  includeHistory?: boolean;
}

export async function statusCommand(
  targetPath: string,
  options: StatusOptions = {},
): Promise<void> {
  const projectPath = path.resolve(targetPath);
  const status = await inspectCometProjectStatus(projectPath, {
    includeHistory: options.includeHistory === true,
  });
  const changes = [...status.workflows.classic.changes, ...status.unmanagedOpenSpec].sort((a, b) =>
    a.name.localeCompare(b.name),
  );

  if (options.json) {
    console.log(JSON.stringify({ ...status, changes }, null, 2));
    return;
  }

  const locale = classicLocale(await resolveProjectLanguage(projectPath));
  displayStatus(status, locale);
}
