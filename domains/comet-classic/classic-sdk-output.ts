import { classicSupervisorPlan, classicSupervisorSummary } from './classic-supervisor-model.js';
import type { RuntimeAction, RuntimeValue, WorkflowRun } from '../engine/runtime.js';
import type { CliActionContinuation } from '../workflow-contract/output-envelope.js';
import type { SdkChangeOwner } from '../workflow-contract/change-runtime-owner.js';
import {
  evaluateBranchBinding,
  isGitWorkTree,
  liveGitBranch,
  requiresBranchBinding,
} from './classic-branch-binding.js';
import { isClassicSdkRejectedBuildProposal } from './classic-build-configuration.js';
import { resolveClassicChangeDirectory } from './classic-paths.js';
import { classicRecoveryContext } from './classic-recovery.js';
import { inspectClassicSdkActionRecovery } from './classic-sdk-check-recovery.js';
import {
  canRepairClassicDelivery,
  classicDeliveryActionContext,
} from './classic-sdk-delivery-repair-model.js';
import { inspectClassicSdkRunDiagnostics } from './classic-sdk-diagnostics.js';
import {
  classicArchiveRepairAction,
  classicInterruptedBuilder,
  classicInterruptedSkill,
} from './classic-sdk-revision-application.js';
import { inspectClassicSdkRevisionReadiness } from './classic-sdk-revision-readiness.js';
import { isClassicSdkCancellationComplete } from './classic-sdk-run-lifecycle.js';
import {
  classicSdkAgentDeliveryCheckInstruction,
  classicSdkNextAction,
  findClassicSdkWorkspace,
} from './classic-sdk-status.js';
import type { ClassicState } from './classic-state.js';
import { classicTaskContextRequest } from './classic-task-context.js';
/** 沿用原检查计划及已选复用语义；实际输入、失败与原收据仍由执行器核对。 */
/** 当前 Run 的有界视图；保留所有并行动作，不把历史输入重复展开。 */
export function classicSdkRunSummary(run: WorkflowRun, details = false) {
  if (details) return { ...run, id: run.runId };
  return {
    id: run.runId,
    runId: run.runId,
    revision: run.revision,
    status: run.status,
    actions: run.actions
      .filter((action) => ['pending', 'running', 'unknown'].includes(action.status))
      .map(
        ({ id, stepId, type, ref, status, attempt, inputHash, claim, requiredCapabilities }) => ({
          id,
          stepId,
          type,
          ...(ref ? { ref } : {}),
          status,
          attempt,
          inputHash,
          requiredCapabilities,
          ...(claim ? { claim } : {}),
        }),
      ),
    evidenceWaits: (run.evidenceWaits ?? [])
      .filter((wait) => wait.status === 'pending')
      .map(({ id, stepId, kind, status }) => ({ id, stepId, kind, status })),
    waits: run.waits
      .filter((wait) => wait.status === 'pending')
      .map(({ id, stepId, status, proposal, proposalHash, choices }) => ({
        id,
        stepId,
        status,
        proposal,
        proposalHash,
        choices,
      })),
  };
}
function runtimeObject(value: RuntimeValue | undefined): Record<string, RuntimeValue> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : null;
}
/** 只裁剪内置宿主契约已知的累计输入；未知 Skill 或输入布局保留原文。 */
function classicSdkCurrentInput(run: WorkflowRun, action: RuntimeAction) {
  const builtin = /^comet-classic-(full|hotfix|tweak)$/u.test(run.workflow.id);
  if (!builtin) return { input: action.input };
  if (
    action.type === 'call_tool' &&
    [
      'classic-check',
      'classic-open-revalidate',
      'classic-archive-preflight',
      'classic-archive',
    ].includes(action.ref ?? '')
  )
    return {};
  const step = action.stepId.slice(action.stepId.indexOf('.') + 1);
  const skillSteps = [
    'open',
    'design.handoff',
    'design.document',
    'build.configure',
    'build.plan',
    'build.execute',
    'verify.run',
    'archive.prepare',
    'archive.deliver',
  ];
  const input = runtimeObject(action.input);
  const outputs =
    (classicDeliveryActionContext(run, action)?.outputs as
      Record<string, RuntimeValue> | undefined) ?? (input ? runtimeObject(input.outputs) : null);
  if (
    action.type !== 'invoke_skill' ||
    !skillSteps.includes(step) ||
    ![
      'comet-open',
      'comet-design',
      'comet-build',
      'comet-verify',
      'comet-archive',
      'comet-hotfix',
      'comet-tweak',
    ].includes(action.ref ?? '') ||
    !input ||
    !outputs ||
    !Object.hasOwn(input, 'input') ||
    Object.keys(input).some((key) => !['input', 'outputs', 'activation'].includes(key))
  )
    return { input: action.input };
  const profile = action.stepId.split('.')[0];
  const currentOutputs: Record<string, RuntimeValue> = {};
  const checkSummary = (value: RuntimeValue) => {
    const check = runtimeObject(value);
    if (!check) return value;
    return Object.fromEntries(
      Object.entries(check).filter(([key]) =>
        [
          'scope',
          'argv',
          'cwd',
          'exitCode',
          'receiptRef',
          'contentHash',
          'inputBefore',
          'inputAfter',
          'tier',
          'changedDuringExecution',
          'deliveryPaths',
          'addedDeliveryPaths',
          'commit',
          'hostingIdentity',
        ].includes(key),
      ),
    );
  };
  const keepCheck = (suffix: string) => {
    const key = `${profile}.${suffix}`;
    if (outputs[key] !== undefined) currentOutputs[key] = checkSummary(outputs[key]);
  };
  if (step === 'verify.run') keepCheck('build.check');
  if (step === 'archive.prepare') keepCheck('verify.check');
  if (step === 'archive.deliver') {
    for (const suffix of ['archive.preflight', 'archive.execute']) {
      const key = `${profile}.${suffix}`;
      if (outputs[key] !== undefined) currentOutputs[key] = outputs[key];
    }
    keepCheck('delivery.check');
  }
  // 返工需要本轮失败的实际原因和日志，不重复成功轮次的所有检查收据。
  const context = run.actionContexts[action.id]?.results ?? {};
  const failure = step.startsWith('build.')
    ? run.actions
        .filter((prior) => {
          const result = context[prior.stepId];
          const output = runtimeObject(prior.outcome?.output);
          return (
            result?.sequence === run.actionContexts[prior.id]?.sequence &&
            (prior.status === 'failed' || output?.event === 'verify-fail')
          );
        })
        .sort(
          (left, right) =>
            run.actionContexts[right.id].sequence - run.actionContexts[left.id].sequence,
        )[0]
    : undefined;
  if (failure?.outcome)
    currentOutputs[failure.stepId] =
      failure.type === 'call_tool' ? checkSummary(failure.outcome.output) : failure.outcome.output;
  const invalidated = step.startsWith('build.')
    ? (run.evidenceWaits ?? []).find(
        (wait) => wait.status === 'invalidated' && context[wait.stepId]?.sequence === wait.sequence,
      )
    : undefined;
  return {
    inputSummary: {
      usage: 'host-context-only' as const,
      scope: input.input,
      ...(input.activation === undefined ? {} : { activation: input.activation }),
      configurationRef: 'data.configuration',
      artifactRefsRef: 'data.artifactRefs',
      taskStateRef: 'data.taskState',
      approvalsRef: 'data.continuation.current.approvals',
      ...(Object.keys(currentOutputs).length ? { outputs: currentOutputs } : {}),
      ...(invalidated?.invalidation ? { invalidatedEvidence: invalidated.invalidation } : {}),
    },
  };
}
/** 只把 Run 已安排的工作映射到公开命令，不预测或推进领域状态。 */
export function classicSdkContinuation(
  run: WorkflowRun,
  projectRoot: string,
  change: string,
  observation: {
    openApprovalHash?: string;
  } = {},
) {
  const nextAction = classicSdkNextAction(run);
  const state = run.state as unknown as ClassicState;
  const summary = classicSdkRunSummary(run);
  const identity = { runId: run.runId, expectedRevision: run.revision };
  const dispatch = [
    'comet',
    'runtime',
    'dispatch',
    '--application',
    run.workflow.id.replace(/^comet-classic-/u, 'classic-'),
    '--project-root',
    projectRoot,
    '--request',
    '<request-json-file>',
    '--json',
  ];
  const approvals = run.waits.filter(
    (wait) =>
      wait.status === 'resolved' &&
      summary.actions.some((action) => {
        const original = run.actions.find((entry) => entry.id === action.id)!;
        return (
          run.actionContexts[action.id]?.results[wait.stepId]?.sequence === wait.sequence ||
          classicDeliveryActionContext(run, original)?.approvalWaitIds.includes(wait.id)
        );
      }),
  );
  const current = {
    actions: summary.actions.map((action) => ({
      ...action,
      ...(action.type === 'invoke_skill'
        ? {
            contextRequest: classicTaskContextRequest(
              state,
              projectRoot,
              action.claim?.sessionId,
              run.runId,
              action.stepId,
            ),
          }
        : {}),
      ...classicSdkCurrentInput(
        run,
        run.actions.find((entry) => entry.id === action.id)!,
      ),
    })),
    waits: summary.waits.map((wait) => ({
      ...wait,
      request: {
        operation: 'resolve-wait',
        ...identity,
        waitId: wait.id,
        proposalHash: wait.proposalHash,
        choice: '<user-choice>',
        decisionId: '<decision-id>',
      },
    })),
    evidenceWaits: (summary.evidenceWaits ?? []).map((wait) => ({
      ...wait,
      request: {
        operation: 'record-evidence',
        ...identity,
        evidenceId: wait.id,
        kind: wait.kind,
        ref: '<actual-evidence-ref>',
        contentHash: '<actual-evidence-sha256>',
        submissionId: '<submission-id>',
      },
    })),
    approvals: approvals.map(({ id, stepId, proposal, proposalHash, choices, decision }) => ({
      id,
      stepId,
      proposal,
      proposalHash,
      choices,
      decision,
    })),
  };
  const base = {
    ...nextAction,
    schema: 'comet.classic.continuation.v1' as const,
    cwd: projectRoot,
    run: { id: run.runId, revision: run.revision, status: run.status },
    automatic: state.autoTransition ?? true,
    ...(!['completed', 'cancelled'].includes(run.status) && !state.archived
      ? { contextRequest: classicTaskContextRequest(state, projectRoot, undefined, run.runId) }
      : {}),
    dispatch: { commandArgs: dispatch },
    ...(summary.actions.length
      ? {
          inspection: {
            commandArgs: ['comet', 'state', 'next', change, '--details', '--json'],
            actionInputPath: 'data.run.actions[matching id].input',
            instruction:
              '仅确需未给出的原始输入时读取。inputSummary 仅供宿主理解当前工作，不能替代原 Action input 提交或计算 inputHash；inputHash 始终绑定原始完整输入。',
          },
        }
      : {}),
  };
  function result(
    continuation: CliActionContinuation & {
      skill?: string;
      request?: unknown;
      completion?: {
        commandArgs: readonly string[];
        requiredInputs: readonly string[];
        instruction: string;
      };
    },
  ) {
    return { ...base, ...continuation, current };
  }
  const command = (operation: string, ...args: string[]) => [
    'comet',
    'state',
    operation,
    change,
    ...args,
    '--json',
  ];
  if (nextAction?.stepId?.startsWith('supervisor.child.') && 'actionId' in nextAction) {
    const action = classicSupervisorSummary(run)?.actions.find(
      (a) => a.actionId === nextAction.actionId,
    );
    if (action?.role === 'archive')
      return result({
        mode: action.status === 'pending' ? 'execute' : 'reconcile',
        commandArgs: command('supervisor', 'archive'),
        requiredInputs: [],
        instruction:
          '沿用原 Action 核对子变更的归档目录和提交，再继续调度。不要重新合并或单独发布子变更的规格。',
      });
    if (action?.role === 'prepare')
      return result({
        mode: 'execute',
        commandArgs: command('supervisor', 'prepare'),
        requiredInputs: [],
        instruction:
          '准备已确认的 OpenSpec 子变更，只为当前就绪项创建工作区。读取 data.supervisor.actions，在指定 worktree 执行。',
      });
    if (action) {
      const pending = action.status === 'pending';
      return result({
        mode: pending && !action.blocked ? 'execute' : 'reconcile',
        commandArgs: pending
          ? command('supervisor', 'claim', '--action', action.actionId, '--session', '<session-id>')
          : command(
              'supervisor',
              'report',
              '--action',
              action.actionId,
              '--session',
              action.sessionId!,
              '--result',
              '<result-file>',
            ),
        requiredInputs: pending ? ['session-id'] : ['result-file'],
        instruction: pending
          ? '按 data.supervisor.actions 领取指定角色。阻塞项先核对原因，Verifier 按 sessionRequirements.independent 使用独立会话，领取 integrate 时 Runtime 串行合并，父级检查合并结果并回报，Runtime 归档该子变更。'
          : '原任务已领取，先核对原会话和工作区，只回报该次实际结果，不重复派发。',
      });
    }
  }
  if (classicInterruptedBuilder(run))
    return result({
      mode: 'execute',
      commandArgs: command('continue-build', '--expected-revision', String(run.revision)),
      requiredInputs: [],
      instruction:
        '原 Builder 已回报失败并结束。保留部分实现、已完成任务和配置，继续原 Run；只完成缺失工作，不重放已经完成的副作用。',
    });
  if (classicInterruptedSkill(run))
    return result({
      mode: 'execute',
      commandArgs: command('continue-work', '--expected-revision', String(run.revision)),
      requiredInputs: [],
      instruction:
        '原 Skill 已回报真实失败。保留原执行、已确认阶段和部分产物，在同一 Run 创建后续工作，只补缺失步骤，不重放已完成副作用。',
    });
  if (classicArchiveRepairAction(run))
    return result({
      mode: 'execute',
      commandArgs: command('repair-archive', '--expected-revision', String(run.revision)),
      requiredInputs: [],
      instruction:
        '归档进程已失败。此命令先核对原输入和规格均未变化、没有归档目录，再重开 Open 修正输入；保留原失败记录并重新确认需求、验收和交付。核对失败时保留现场并恢复原执行。',
    });
  if (run.status === 'cancelled' && !isClassicSdkCancellationComplete(run))
    return result({
      mode: 'reconcile',
      commandArgs: null,
      requiredInputs: ['original-business-task-result'],
      instruction:
        'Run 已取消派发，但原归档或关联子 Run 的业务结果尚未核对。保留原记录并先恢复未完成的业务；普通任务的取消与清理由 Agent 平台处理，不提交进程停止回执。',
    });
  if (run.status === 'completed' || run.status === 'cancelled')
    return result({
      mode: 'done',
      commandArgs: null,
      requiredInputs: [],
      instruction:
        run.status === 'cancelled'
          ? 'Run 已取消，不再安排执行。'
          : 'Run 已完成。以本次 done continuation 和已验证交付回执为当前终态；归档 YAML 保留交付前基线，不据其旧状态重新推进。仅在冷恢复或交付事实变化时运行 state delivery --verify --json 复核。',
    });
  if (run.status === 'failed')
    if (canRepairClassicDelivery(run))
      return result({
        mode: 'execute',
        commandArgs: command(
          'repair-delivery',
          '--expected-revision',
          String(run.revision),
          ...['--checks', '<checks-json-file>'],
        ),
        requiredInputs: ['保留原实现和原命令；仅移除已声明且可再生成的输出'],
        instruction:
          '原交付修复检查已真实失败并停止。修正本机执行条件、核对并移除本次声明的生成物，再在同一 Run 重新检查；原实现变化必须恢复，不重放 Archive，成功后重新取得交付批准。',
      });
  if (run.status === 'failed')
    return result({
      mode: 'reconcile',
      commandArgs: null,
      requiredInputs: [],
      instruction: run.reason ?? 'Run 已失败；没有可自动执行的后继。',
    });
  const action =
    nextAction && 'actionId' in nextAction
      ? run.actions.find((entry) => entry.id === nextAction.actionId)
      : undefined;
  if (action && isClassicSdkRejectedBuildProposal(action))
    return result({
      mode: 'reconcile',
      commandArgs: command('propose-build', '--file', '<configuration-json>'),
      requiredInputs: ['修正后的 Build 配置 JSON 文件'],
      instruction:
        'Build 配置提案已被拒绝。修正配置后重提；沿用原 claim 补交结果并保留拒绝记录，随后仍须用户批准新提案。不要释放领取或重放执行任务。',
    });
  if (
    action?.stepId === state.workflow + '.build.execute' &&
    action.claim?.executorId === 'comet-classic-state' &&
    ['running', 'unknown'].includes(action.status)
  ) {
    return result({
      mode: 'reconcile',
      commandArgs: command(
        'complete-build',
        '--recover-action',
        action.id,
        '--session',
        '<receiving-session>',
        '--checks',
        '<original-checks-json>',
      ),
      requiredInputs: ['原 Builder 本轮的检查报告'],
      instruction:
        '核对原 Builder 的任务和检查结果，再补录同一 Build Action。缺少报告时保留当前领取。',
    });
  }
  if (action?.status === 'running')
    return result({
      mode: 'wait',
      waitReason: 'executor',
      commandArgs:
        action.stepId === `${state.workflow}.archive.execute`
          ? command('check', 'archive', '--recover')
          : command('check', state.phase, '--recover'),
      requiredInputs: [],
      instruction:
        action.stepId === `${state.workflow}.archive.execute`
          ? '等待原归档执行器返回结果，不得重放。仅确认原执行器已停止且回报丢失后，读取 state check archive --recover 给出的 markUnknownRequest，通过 runtime dispatch 提交，再运行 comet archive ' +
            change +
            ' --recover。'
          : '等待原领取方返回本次执行结果；也可运行只读恢复检查核对原领取和产物。确认原执行已停止之前，不得标记 unknown 或重新派发。',
    });
  if (action?.status === 'unknown')
    return result({
      mode: 'reconcile',
      commandArgs:
        action.stepId === `${state.workflow}.archive.execute`
          ? ['comet', 'archive', change, '--recover', '--json']
          : command('check', state.phase, '--recover'),
      requiredInputs:
        action.stepId === `${state.workflow}.archive.execute`
          ? ['原归档执行器已经停止，归档目录与原 claim 的检查点及产物完整']
          : ['原领取方本次尝试的真实结果或确未执行证据'],
      instruction:
        action.stepId === `${state.workflow}.archive.execute`
          ? '确认原归档执行器已停止后，通过 archive --recover 核对搬迁目录、原 claim 和归档产物并补记结果；证据不完整时停止，不得重放归档。'
          : '核对原 claim 和实际产物。结果未明前不得重放；仅有原始可信结果时补交 outcome。',
    });
  if (observation.openApprovalHash && state.phase === 'open')
    return result({
      mode: 'ask',
      commandArgs: [
        'comet',
        'guard',
        change,
        'open',
        '--apply',
        '--approval-hash',
        observation.openApprovalHash,
        '--json',
      ],
      requiredInputs: ['当前 Open 产物与范围的明确批准或有效委托授权'],
      instruction: `核对当前 Open 产物是否处于已有批准或明确委托授权的范围内。授权仍覆盖时记录依据并继续；需要新决定时展示内容并等待答复。不得把 Agent 自行判断写成用户确认。使用当前 contentHash=${observation.openApprovalHash} 记录决定；内容变化后重新预检，只确认超出授权的部分。`,
    });
  if (nextAction?.kind === 'decision') {
    const wait = current.waits.find((entry) => entry.id === nextAction.waitId)!;
    const operation = wait.stepId.endsWith('.design.confirm')
      ? 'decide-design'
      : wait.stepId.endsWith('.build.confirm')
        ? 'decide-build'
        : wait.stepId.endsWith('.build.escalation-confirm')
          ? 'decide-escalation'
          : wait.stepId.endsWith('.archive.confirm')
            ? 'decide-archive'
            : wait.stepId.endsWith('.delivery.confirm')
              ? 'decide-delivery-repair'
              : wait.stepId.endsWith('.build.plan-ready')
                ? 'continue-plan'
                : null;
    return result({
      mode: 'ask',
      commandArgs: operation
        ? command(
            operation,
            '--proposal-hash',
            wait.proposalHash,
            ...(operation === 'continue-plan' ? [] : ['--choice', '<user-choice>']),
          )
        : dispatch,
      requiredInputs: [`当前 proposalHash 的有效批准或委托授权：${wait.choices.join('|')}`],
      instruction: nextAction.instruction,
      request: wait.request,
    });
  }
  if (nextAction?.kind === 'evidence') {
    const evidence = current.evidenceWaits.find((entry) => entry.id === nextAction.evidenceId)!;
    if (
      [
        'classic-open-artifacts',
        'classic-design-document',
        'classic-build-plan',
        'classic-verification-report',
        'classic-build-check',
        'classic-verify-check',
      ].includes(evidence.kind)
    )
      return result({
        mode: 'execute',
        commandArgs: command('next', '--continue'),
        requiredInputs: [],
        instruction:
          '沿原 Run 提交已接受材料和真实检查收据；CLI 装配原请求身份，不重跑已完成检查。',
      });
    return result({
      mode: 'execute',
      commandArgs: dispatch,
      requiredInputs: ['request-json-file', '真实 evidence ref、contentHash 和 submissionId'],
      instruction:
        '提交当前等待项的真实证据；检查证据必须来自原 Runtime 收据，不重跑已完成的检查。',
      request: evidence.request,
    });
  }
  if (!action)
    return result({
      mode: 'reconcile',
      commandArgs: null,
      requiredInputs: [],
      instruction: '当前 Run 没有可执行的 Action 或 Wait；核对 Run 状态，不从 phase 推测下一工作。',
    });
  if (action.type === 'call_tool') {
    if (action.ref === 'classic-open-revalidate')
      return result({
        mode: 'execute',
        commandArgs: command('next', '--continue'),
        requiredInputs: [],
        instruction: '由原 Open 执行器重新校验已批准的产物；授权或来源变化仍由 Runtime 拒绝。',
      });
    if (action.ref === 'classic-check') {
      if (action.stepId.endsWith('.delivery.check'))
        return result({
          mode: 'execute',
          commandArgs: command('next', '--continue'),
          requiredInputs: [],
          instruction: classicSdkAgentDeliveryCheckInstruction,
        });
    }
    if (['classic-archive-preflight', 'classic-archive'].includes(action.ref ?? ''))
      return result({
        mode: 'execute',
        commandArgs: ['comet', 'guard', change, 'archive', '--apply', '--json'],
        requiredInputs: [],
        instruction: '按当前 Run 已记录的归档决定执行；Runtime 在副作用边界重新校验授权和证据。',
      });
    return result({
      mode: 'reconcile',
      commandArgs: null,
      requiredInputs: [],
      instruction: `当前工具 ${action.ref ?? action.type} 没有内置 CLI 映射；使用该应用固定的执行器契约。`,
    });
  }
  const skill =
    action.type === 'invoke_skill' && nextAction && 'ref' in nextAction
      ? nextAction.ref
      : undefined;
  let commandArgs: string[] | null = null;
  let requiredInputs: string[] = [];
  let preparation = '完成当前 Skill 的工作后，再提交当前 Action。';
  if (action.type === 'invoke_skill') {
    if (action.stepId.endsWith('.open')) {
      commandArgs = ['comet', 'guard', change, 'open', '--json'];
      requiredInputs = ['当前 change 的真实 OpenSpec 需求产物'];
      preparation = '先完成 Open 需求产物，再预检并取得本次产物的用户批准。';
    } else if (action.stepId.endsWith('.design.handoff')) {
      commandArgs = command('propose-design', '--proposal', '<proposal>');
      requiredInputs = ['proposal: 候选方案、取舍、风险和已授权的 Spec Patch'];
      preparation = '先核对来源并准备真实候选方案；提交后等待当前提案的用户决定。';
    } else if (action.stepId.endsWith('.design.document')) {
      const approval = approvals.find(
        (wait) => wait.stepId.endsWith('.design.confirm') && wait.decision?.choice === 'approved',
      );
      commandArgs = command(
        'complete-design',
        '--design-doc',
        '<design-doc-ref>',
        '--approval-hash',
        approval?.proposalHash ?? '<approval-hash>',
      );
      requiredInputs = [
        'design-doc-ref: 按已批准方案完成的真实 Design Doc',
        ...(!approval ? ['approval-hash: 当前方案的已批准哈希'] : []),
      ];
      preparation = '先按当前批准方案保存 Design Doc；Runtime 会重新校验批准和来源。';
    } else if (action.stepId.endsWith('.build.configure')) {
      commandArgs = command('propose-build', '--file', '<configuration-json>');
      requiredInputs = [
        'configuration-json: 已讨论的 build_mode、tdd_mode、review_mode、subagent_dispatch 与必要的 direct_override',
      ];
      preparation =
        '只补缺失或改变的配置决定；用户已明确选择当前完整配置时加 --confirmed 一次提交提案与批准，否则提交后等待当前 Wait 的决定。已有有效批准不重复提问。';
    } else if (action.stepId.endsWith('.build.plan')) {
      commandArgs = command('submit-plan', '--plan', '<plan-ref>');
      requiredInputs = ['plan-ref: 引用当前 Design Doc 和 task IDs 的真实计划'];
      preparation = '先完成当前计划；仅用户明确要求计划完成后暂停时添加 --pause。';
    } else if (action.stepId.endsWith('.build.execute')) {
      commandArgs = command(
        'complete-build',
        '--checks',
        '<checks-json-file>',
        ...(classicSupervisorPlan(run) ? ['--session', '<builder-session-id>'] : []),
      );
      requiredInputs = ['当前计划任务的真实实现、必要审查和 tasks.md 完成记录'];
      preparation =
        '完成实现、任务记录和必要审查，在平台执行检查，将实际 checks 报告保存到 JSON 后提交。空检查列表必须填写 checksReason。只补尚未完成的任务记录；不得重复 task-complete 已完成任务。';
    } else if (action.stepId.endsWith('.verify.run')) {
      {
        commandArgs = [
          'comet',
          'guard',
          change,
          'verify',
          '--report',
          '<report-ref>',
          '--apply',
          '--checks',
          '<checks-json-file>',
          ...(classicSupervisorPlan(run) ? ['--session', '<verifier-session-id>'] : []),
          '--json',
        ];
        requiredInputs = [
          'report-ref: 当前真实验收报告',
          'checks-json-file: 平台执行的 checks 报告；未执行时说明原因',
          ...(classicSupervisorPlan(run)
            ? [
                '按 data.supervisor.sessionRequirements.independent 选择验收会话。checks JSON 包含集成检查和 supervisor.candidateCommit（当前 HEAD）、supervisor.acceptance（逐项填写 child、id 与 result: passed）。',
              ]
            : []),
        ];
      }
      preparation =
        '在平台执行必要检查，保存实际报告与检查结果。Guard 提交当前验收，不重复执行命令。';
    } else if (action.stepId.endsWith('.archive.prepare')) {
      commandArgs = command('propose-archive', '--summary', '<delivery-summary>');
      requiredInputs = [
        'delivery-summary: 当前目标、归档影响与交付摘要；push/pr 还须明确 remote/pr-base 并添加对应参数',
      ];
      preparation =
        '提案前核对实现文件和子模块指针。包含 change 开始前的改动时，用 --delivery-path 逐项列出完整实现清单。核对提案中未纳入的路径，批准前先纠正漏项。';
    } else if (action.stepId.endsWith('.archive.deliver')) {
      const profile = action.stepId.split('.')[0];
      const approved = run.actionContexts[action.id]?.results[`${profile}.archive.preflight`]
        ?.value as
        | {
            deliveryAction?: string;
          }
        | undefined;
      commandArgs = command(
        'complete-delivery',
        '--commit',
        '<commit-sha>',
        ...(approved?.deliveryAction === 'pr' ? ['--pr-url', '<pr-url>'] : []),
      );
      requiredInputs = [
        'commit-sha: 使用 git rev-parse HEAD 返回的完整提交哈希，不使用短 SHA；允许从 archive.preflight.baseCommit 开始的连续单父提交',
        ...(approved?.deliveryAction === 'pr' ? ['pr-url: 已获授权且实际创建的 PR'] : []),
      ];
      preparation =
        '按当前 Action inputSummary 与 approvals 中已批准的目标完成真实归档提交及必要远端交付。修复与归档可分为多个连续单父提交；整个 baseCommit..HEAD 范围只能包含本次已验证实现和归档产物，不得夹带其他 change、合并提交或改写 Git 历史。仅补交实际结果，不再次归档。';
    }
  }
  return result({
    mode: skill && base.automatic ? 'execute' : 'wait',
    ...(skill && !base.automatic ? { waitReason: 'manual-transition' as const } : {}),
    commandArgs: null,
    requiredInputs,
    ...(skill ? { skill } : {}),
    ...(commandArgs
      ? {
          completion: {
            commandArgs,
            requiredInputs,
            instruction: `仅在当前 Skill 的真实工作完成且满足所列前提后提交。${preparation}`,
          },
        }
      : {}),
    instruction: skill
      ? `${base.automatic ? '加载' : '等待用户手动加载'} ${skill}，仅完成 ${action.stepId} 的当前工作，并沿用本次 Run 与工作区。${!base.automatic ? '用户已明确调用本 Skill 时，执行当前工作；仅停止自动加载后续 Skill。' : ''}${preparation}`
      : '此 Action 需要应用声明的宿主执行器；不要把工具或子流程引用当作 Skill。',
  });
}
/** SDK 交付只投影本 Run 的审批和结果，不读取 compat 的另一份授权。 */
function classicSdkDeliverySummary(run: WorkflowRun) {
  const profile = (run.state as unknown as ClassicState).workflow;
  const approved = runtimeObject(run.outputs[`${profile}.archive.preflight`]?.value);
  if (!approved) return { delivery: null, verification: { status: 'needsAuthorization' } };
  const delivered = runtimeObject(run.outputs[`${profile}.archive.deliver`]?.value);
  return {
    delivery: {
      action: approved.deliveryAction,
      targetBranch: approved.targetBranch,
      baseCommit: approved.baseCommit,
      ...(approved.remote ? { remote: approved.remote } : {}),
      ...(delivered?.commit ? { commit: delivered.commit } : {}),
      ...(delivered?.prUrl ? { prUrl: delivered.prUrl } : {}),
    },
    verification: {
      status:
        delivered && run.status === 'completed'
          ? approved.deliveryAction === 'local'
            ? 'local-verified'
            : 'complete'
          : 'needsVerification',
    },
  };
}
/** 查询与写入共用同一响应；使用调用方已经读取或提交的 Run，绝不再次 inspect 推进状态。 */
export async function classicSdkEntryData(
  change: string,
  inspected: {
    run: WorkflowRun;
    projectRoot: string;
    owner?: SdkChangeOwner;
  },
  details = false,
  observation: {
    openApprovalHash?: string;
    submittedDesign?: WorkflowRun;
  } = {},
) {
  const { run, projectRoot } = inspected;
  const state = run.state as unknown as ClassicState;
  const supervisor = classicSupervisorSummary(run);
  const normalContinuation = classicSdkContinuation(run, projectRoot, change, observation);
  const nextAction = classicSdkNextAction(run);
  const base = {
    change,
    runtimeFormat: 'sdk' as const,
    checksMode: 'agent' as const,
    ...(supervisor ? { supervisor } : {}),
    phase: state.phase,
    nextAction:
      observation.openApprovalHash &&
      normalContinuation.mode === 'ask' &&
      nextAction?.stepId === 'full.open'
        ? { ...nextAction, instruction: normalContinuation.instruction }
        : nextAction,
    continuation: normalContinuation,
    configuration: state,
    delivery: state.phase === 'archive' ? classicSdkDeliverySummary(run) : null,
    projectRoot,
    workspace: { projectRoot },
    run: classicSdkRunSummary(run, details),
  };
  try {
    const { directory } = await resolveClassicChangeDirectory(change, projectRoot);
    const revisionIssues = await inspectClassicSdkRevisionReadiness(projectRoot, run, observation);
    const currentBranch =
      !['completed', 'cancelled'].includes(run.status) && requiresBranchBinding(state.isolation)
        ? liveGitBranch(projectRoot)
        : null;
    const branch = ['completed', 'cancelled'].includes(run.status)
      ? null
      : evaluateBranchBinding({
          isolation: state.isolation,
          boundBranch: state.boundBranch,
          currentBranch,
          gitWorkTree:
            requiresBranchBinding(state.isolation) &&
            state.boundBranch === null &&
            currentBranch === null
              ? isGitWorkTree(projectRoot)
              : true,
        });
    if (branch?.status === 'drift')
      revisionIssues.unshift({
        code: 'CLASSIC_BRANCH_DRIFT',
        message: state.archived
          ? `归档已完成，待交付工作仍绑定 ${state.boundBranch}，请切回原分支继续。`
          : `当前分支与 ${state.boundBranch} 不一致。切回原分支继续，或确认当前分支接管。`,
        remediation: state.archived
          ? '保留已执行的归档和原交付范围，不重绑已归档 Run。'
          : 'Confirm branch ownership before rebind; settle original executions first.',
        commandArgs: state.archived
          ? ['git', 'switch', state.boundBranch!]
          : ['comet', 'state', 'rebind', change, '--json'],
      });
    const unresolved = run.actions.some((action) => ['running', 'unknown'].includes(action.status));
    const recovery = await classicRecoveryContext(projectRoot, directory, state, details, null, {
      editReview: false,
    });
    const actionRecovery = run.actions.some((action) => action.status === 'unknown')
      ? await inspectClassicSdkActionRecovery(projectRoot, run)
      : null;
    return {
      ...base,
      diagnostics: await inspectClassicSdkRunDiagnostics(projectRoot, run, inspected.owner).then(
        (diagnostics) =>
          revisionIssues.length
            ? { ...diagnostics, healthy: false, issues: [...diagnostics.issues, ...revisionIssues] }
            : diagnostics,
      ),
      ...(revisionIssues.length
        ? {
            issues: revisionIssues,
            recoveryActions: revisionIssues.map((issue) => ({ commandArgs: issue.commandArgs })),
            ...(!unresolved
              ? {
                  continuation: {
                    ...base.continuation,
                    mode: 'reconcile' as const,
                    commandArgs:
                      revisionIssues[0].commandArgs[0] === 'comet'
                        ? [...revisionIssues[0].commandArgs, '--json'].filter(
                            (arg, index, args) =>
                              arg !== '--json' || index === args.indexOf('--json'),
                          )
                        : revisionIssues[0].commandArgs,
                    requiredInputs: [],
                    instruction: `${revisionIssues[0].message}；${revisionIssues[0].remediation}`,
                    completion: undefined,
                  },
                }
              : {}),
          }
        : {}),
      changeDir: recovery.changeDir,
      layout: recovery.layout,
      artifactRefs: recovery.artifactRefs,
      configurationReadiness: recovery.configurationReadiness,
      taskState: recovery.taskState,
      nextTask: recovery.nextTask,
      planMapping: recovery.planMapping,
      coordination: recovery.coordination,
      requiredFiles: recovery.requiredFiles,
      ...(actionRecovery ? { recovery: actionRecovery } : {}),
    };
  } catch (error) {
    // 附加文件摘要失败不能把已提交的 mutation 误报为未提交。
    return {
      ...base,
      contextWarning: {
        code: 'CLASSIC_CONTEXT_UNAVAILABLE',
        message: error instanceof Error ? error.message : String(error),
      },
    };
  }
}
/** 仅错误路径补读已存在的权威 Run；不恢复检查点、不重试 mutation。 */
export async function classicSdkErrorData(projectRoot: string, change: string) {
  try {
    const current = await findClassicSdkWorkspace(projectRoot, change, { readOnly: true });
    return current ? await classicSdkEntryData(change, current) : null;
  } catch {
    // 保留原始失败；所有权或 Run 本身无效时不能伪造可执行续行。
    return null;
  }
}
export interface ClassicSdkGuardAttempt {
  actionIds: string[];
  evidenceIds: string[];
}
/** Guard 覆盖的工作身份；配置、提案、交付等其他合法工作不因此被阻塞。 */
export function classicSdkGuardAttempt(
  run: {
    actions: readonly {
      id: string;
      stepId: string;
      status: string;
    }[];
    evidenceWaits?: readonly {
      id: string;
      stepId: string;
      status: string;
    }[];
  },
  phase: string,
  previous?: ClassicSdkGuardAttempt,
): ClassicSdkGuardAttempt {
  const steps: Record<string, readonly string[]> = {
    open: ['open', 'open.evidence', 'open.revalidate'],
    design: ['design.document', 'design.evidence'],
    build: ['build.execute', 'build.check', 'build.check.evidence'],
    verify: ['verify.run', 'verify.report.evidence', 'verify.check', 'verify.check.evidence'],
    archive: ['archive.preflight', 'archive.execute'],
  };
  const matches = (entry: { stepId: string; status: string }) =>
    ['pending', 'running', 'unknown'].includes(entry.status) &&
    (steps[phase] ?? []).includes(entry.stepId.slice(entry.stepId.indexOf('.') + 1));
  return {
    actionIds: [
      ...new Set([
        ...(previous?.actionIds ?? []),
        ...run.actions.filter(matches).map((entry) => entry.id),
      ]),
    ],
    evidenceIds: [
      ...new Set([
        ...(previous?.evidenceIds ?? []),
        ...(run.evidenceWaits ?? []).filter(matches).map((entry) => entry.id),
      ]),
    ],
  };
}
/** 同一工作仍被明确阻塞时，不能把其失败命令作为自动续行再次发出。 */
export function classicSdkBlockedContinuation(
  continuation: ReturnType<typeof classicSdkContinuation>,
  attempted: ClassicSdkGuardAttempt,
  message: string,
) {
  const blockedAction =
    'actionId' in continuation &&
    typeof continuation.actionId === 'string' &&
    attempted.actionIds.includes(continuation.actionId);
  const blockedEvidence =
    'evidenceId' in continuation &&
    typeof continuation.evidenceId === 'string' &&
    attempted.evidenceIds.includes(continuation.evidenceId);
  if (continuation.mode !== 'execute' || (!blockedAction && !blockedEvidence)) return continuation;
  return {
    ...continuation,
    mode: 'reconcile' as const,
    commandArgs: null,
    completion: undefined,
    blockers: [
      {
        code: 'CLASSIC_GUARD_BLOCKED',
        message,
        ...(blockedAction && 'actionId' in continuation ? { actionId: continuation.actionId } : {}),
        ...(blockedEvidence && 'evidenceId' in continuation
          ? { evidenceId: continuation.evidenceId }
          : {}),
      },
    ],
    instruction: `当前工作仍被阻塞：${message}。先修复或核对所列问题；不要重复原失败命令，也不要重放已领取的工作。`,
  };
}
