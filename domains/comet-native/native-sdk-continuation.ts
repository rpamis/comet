import { projectNativeBuilderResultHandoffs } from './native-sdk-builder-results.js';
import { inspectGitWorktree } from '../../platform/paths/git-worktree.js';
import {
  hashRuntimeValue,
  type RuntimeAction,
  type RuntimeExecutor,
  type RuntimeValue,
  type WorkflowRun,
} from '../engine/runtime.js';
import { readProjectConfig } from './native-config.js';
import {
  NATIVE_REPORTED_CHECK_RESULTS,
  NATIVE_REQUEST_REVIEW_RESULTS,
  nativeEnumPlaceholder,
} from './native-input-enum.js';
import {
  nativePortableContinuation,
  type NativePortableContinuation,
} from './native-portable-continuation.js';
import { parseNativePortableState } from './native-portable-state.js';
import {
  NATIVE_SUPERVISOR_COORDINATION_MODES,
  type NativePortableState,
} from './native-portable-types.js';
import { nativeRecoveryForContinuation } from './native-recovery.js';
import {
  nativeSdkReportedCheckView,
  projectNativeSdkAcceptanceEvidence,
} from './native-sdk-acceptance-evidence.js';
import {
  NATIVE_SDK_ARCHIVE_STEPS,
  nativeSdkRetryableArchiveFinalization,
  nativeSdkRetryableArchivePreflight,
} from './native-sdk-archive.js';
import {
  projectNativeSdkCancellationContinuation,
  type inspectNativeSdkCancellation,
} from './native-sdk-cancellation.js';
import { nativeSdkRecoverableFailureReason } from './native-sdk-definition.js';
import {
  nativeSdkRequiresIndependentReview,
  nativeSdkRequiresRequestReview,
} from './native-sdk-review.js';
import {
  nativeSdkPendingBuilderRevisionHash,
  nativeSdkRequirementsRevisionAllowed,
  nativeSdkStoppedBuilderWait,
} from './native-sdk-revise.js';
import { nativeSdkChildVerifierRetryWaits } from './native-sdk-supervisor-verifier-recovery.js';
import { projectSupervisorGitDelivery } from './native-sdk-supervisor-git-delivery.js';
import {
  nativeSdkArchiveApprovalWait,
  nativeSdkVerifyDecisions,
  nativeSdkVerifyWaitDecisions,
} from './native-sdk-verify-decision.js';
import { nativeTaskContextRequest } from './native-task-context.js';
/** 调度与展示使用同一顺序；终态不再暴露可领取的遗留 Action。 */
export function nativeSdkPendingActions(run: WorkflowRun): RuntimeAction[] {
  if (['failed', 'cancelled', 'completed'].includes(run.status)) return [];
  const pending = run.actions.filter((action) => action.status === 'pending');
  const archiveIndex = pending.findIndex((action) => action.stepId === 'supervisor.child.archive');
  if (archiveIndex > 0) pending.unshift(...pending.splice(archiveIndex, 1));
  return pending;
}
/** 推进和投影共享审批、未知结果及归档串行边界，不猜测在途任务已经结束。 */
export function nativeSdkNextAction(
  run: WorkflowRun,
  state: NativePortableState,
): RuntimeAction | undefined {
  if (
    run.waits.some((wait) => wait.status === 'pending') ||
    run.evidenceWaits?.some((wait) => wait.status === 'pending') ||
    run.actions.some((action) => action.status === 'unknown') ||
    (state.phase === 'archive' && run.actions.some((action) => action.status === 'running'))
  )
    return undefined;
  return nativeSdkPendingActions(run)[0];
}
function sdkCommandArgs(commandArgs: string[], projectRoot: string): string[] {
  return [
    ...commandArgs,
    ...(commandArgs.includes('--project-root') ? [] : ['--project-root', projectRoot]),
    ...(commandArgs.includes('--json') ? [] : ['--json']),
  ];
}
function bindSdkContinuation(
  continuation: NativePortableContinuation,
  projectRoot: string,
): NativePortableContinuation {
  return {
    ...continuation,
    cwd: projectRoot,
    commandArgs: continuation.commandArgs
      ? sdkCommandArgs(continuation.commandArgs, projectRoot)
      : null,
    ...(continuation.commandAlternatives
      ? {
          commandAlternatives: continuation.commandAlternatives.map((alternative) => ({
            ...alternative,
            commandArgs: alternative.commandArgs
              ? sdkCommandArgs(alternative.commandArgs, projectRoot)
              : null,
          })),
        }
      : {}),
  };
}
function sdkDispatchCommand(applicationId: string, projectRoot: string): string[] {
  return sdkCommandArgs(
    [
      'comet',
      'runtime',
      'dispatch',
      '--application',
      applicationId,
      '--request',
      '<request-json-file>',
    ],
    projectRoot,
  );
}
function nativeSdkOutcomeOutput(
  run: WorkflowRun,
  state: NativePortableState,
  action: RuntimeAction,
): RuntimeValue {
  const activation = (
    action.input as {
      activation?: Record<string, RuntimeValue>;
    }
  )?.activation;
  const scope = Array.isArray(activation?.acceptance)
    ? (activation.acceptance as {
        id: string;
        requiredCheck?: string;
      }[])
    : state.acceptance;
  const acceptance = scope.map(({ id }) => ({
    id,
    result: '<passed|failed|blocked>',
    reason: '<observed-evidence>',
  }));
  const review: Record<string, RuntimeValue> = nativeSdkRequiresRequestReview(run, scope)
    ? {
        requestReview: {
          result: nativeEnumPlaceholder(NATIVE_REQUEST_REVIEW_RESULTS),
          reason:
            state.language === 'zh-CN'
              ? '<对照原始请求、适用的 AGENTS.md 等项目规则及引用指南，说明必跑检查覆盖情况、实际证据与范围变更授权>'
              : '<compare the original request, applicable AGENTS.md and other project rules, referenced guides, required checks and observed evidence; cite authorized scope changes>',
        },
      }
    : {};
  if (['build.builder', 'supervisor.parent.builder'].includes(action.stepId))
    return {
      summary: '<actual-implementation-summary>',
      addressedAcceptanceIds: state.acceptance.map(({ id }) => id),

      checks: [
        {
          name: '<check-name>',
          ...(scope.some((item) => item.requiredCheck)
            ? {
                operation: '<actual command or manual action>',
                acceptanceIds: ['<confirmed acceptance ID>'],
              }
            : {}),
          result: nativeEnumPlaceholder(NATIVE_REPORTED_CHECK_RESULTS),
          note: '<actual-result>',
        },
      ],
      knownLimits: ['<actual-limit-or-remove-entry>'],

      ...{ requireIndependentReview: false },
      ...(action.stepId === 'supervisor.parent.builder'
        ? { candidateCommit: '<current-integration-HEAD>' }
        : {}),
    };
  if (action.stepId === 'verify.verifier')
    return {
      ...{
        checks: (state.builder_handoff?.checks ?? [])
          .map(nativeSdkReportedCheckView)
          .filter((check) => !check.truncated),
      },
      candidateId: state.builder_handoff?.candidate_id ?? null,
      verifierExecutionRef: action.claim?.sessionId ?? '<actual-session-id>',
      response: {
        kind: 'final-result',
        result: {
          iteration: state.loop.iteration,
          attempt: state.loop.attempt,
          verdict: '<pass|fail|blocked>',
          acceptance,
          risks: ['<observed-risk-or-remove-entry>'],
          summary: '<verification-summary>',
          ...review,
        },
      },
    };
  if (action.stepId === 'supervisor.child.builder')
    return {
      candidateCommit: '<current-child-HEAD>',
      ...{ checks: [], summary: '<implementation-summary>' },
      ...{ requireIndependentReview: false },
    };
  if (action.stepId === 'supervisor.child.verifier')
    return {
      candidateCommit: activation?.candidateCommit ?? null,
      verdict: '<pass|fail|blocked>',
      evidence: {
        summary: '<verification-summary>',
        checks: activation?.checks ?? [],
        acceptance,
        ...review,
      },
    };
  if (action.stepId === 'supervisor.child.integration-repair')
    return {
      summary: '<repair-summary>',
      integrationCommit: '<new-integration-HEAD>',
      checks: [
        { name: '<check-name>', result: '<passed|failed|not-run>', note: '<actual-result>' },
      ],
    };
  return '<actual-action-output>';
}
function nativeSdkOutcomeRequest(
  run: WorkflowRun,
  action: RuntimeAction,
  state: NativePortableState,
) {
  if (!action.claim || !['running', 'unknown'].includes(action.status)) return null;
  return {
    operation: 'record-outcome',
    runId: run.runId,
    outcome: {
      actionId: action.id,
      attempt: action.attempt,
      inputHash: action.inputHash,
      claimToken: action.claim.token,
      outcomeId: '<outcome-id>',
      status: action.type === 'handoff' ? 'succeeded' : '<succeeded|failed>',
      output: nativeSdkOutcomeOutput(run, state, action),
    },
  };
}
/** 高层入口保留完整业务结果字段，领取身份通过命令中的 Action 和真实会话绑定。 */
export function nativeSdkTaskResultTemplate(run: WorkflowRun, action: RuntimeAction) {
  if (action.stepId === 'shape.prepare')
    return {
      status: 'succeeded' as const,
      output: { acceptance: [{ source: 'brief.md', text: '<明确可验收的目标>' }] },
    };
  return {
    status: 'succeeded' as const,
    output: nativeSdkOutcomeOutput(run, parseNativePortableState(run.state), action),
  };
}
function nativeSdkResultRequest(
  run: WorkflowRun,
  action: RuntimeAction,
  state: NativePortableState,
  output?: RuntimeValue,
) {
  const request = nativeSdkOutcomeRequest(run, action, state);
  if (!request) return null;
  return {
    operation: 'record-outcome' as const,
    receipt: Buffer.from(
      JSON.stringify({
        runId: run.runId,
        actionId: action.id,
        attempt: action.attempt,
        inputHash: action.inputHash,
        claimToken: action.claim!.token,
      }),
    ).toString('base64url'),
    result: {
      status: request.outcome.status,
      output: output === undefined ? request.outcome.output : output,
    },
  };
}
/** 宿主任务的核对模板不适用于已经执行的 Runtime 检查、归档或已拒绝的结果。 */
function nativeSdkHostRecoveryRequests(run: WorkflowRun, action: RuntimeAction) {
  if (action.type !== 'handoff' || !action.claim || (action.status === 'running' && !action.reason))
    return {};
  const identity = {
    runId: run.runId,
    expectedRevision: run.revision,
    actionId: action.id,
    attempt: action.attempt,
  };
  if (action.status === 'running')
    return {
      markUnknownRequest: {
        operation: 'mark-unknown',
        ...identity,
        reason: '<why-the-original-outcome-cannot-be-obtained>',
      },
    };
  if (
    action.status !== 'unknown' ||
    action.outcome ||
    action.rejectedOutcomes?.some((rejection) => rejection.outcome.attempt === action.attempt)
  )
    return {};
  return {
    retryRequest: {
      operation: 'retry',
      ...identity,
      reconciliation: { resolution: 'not-executed', evidence: null },
    },
    requiredInputs: [
      'reconciliation.evidence: authoritative evidence that the original host task never executed',
    ],
  };
}
/** CLI 只省略无关 Run 历史，当前 Action、输入和状态保持完整。 */
export async function projectNativeSdkDispatchResult(options: {
  run: WorkflowRun;
  state: NativePortableState;
  actionId: string;
  projectRoot: string;
  applicationId?: string;
  skillExecutors?: readonly RuntimeExecutor[];
}) {
  const { run, state } = options;
  const action = run.actions.find((entry) => entry.id === options.actionId);
  if (!action) throw new Error(`Native SDK Action ${options.actionId} is missing`);
  const applicationId = options.applicationId ?? 'native';
  const outcomeRequest = nativeSdkOutcomeRequest(run, action, state);
  const resultRequest = outcomeRequest ? nativeSdkResultRequest(run, action, state) : undefined;
  const projection = await projectNativeSdkContinuation(options);
  // 领取响应已经包含完整 Action；原任务索引复用该正文，避免重复序列化输入。
  const activeActions =
    'activeActions' in projection
      ? projection.activeActions?.map((current) => {
          if (current.id !== action.id) return current;
          const { input, contextRequest, ...identity } = current;
          void input;
          for (const field of [
            'outcomeRequest',
            'resultRequest',
            'outcomeTemplateInstruction',
            'failureOutcomeRequest',
            'requestChecksOutcomeRequest',
          ])
            Reflect.deleteProperty(identity, field);
          return {
            ...identity,
            ...(contextRequest
              ? {
                  contextRequest: {
                    phase: contextRequest.phase,
                    ...(contextRequest.operation ? { operation: contextRequest.operation } : {}),
                    ...('task' in contextRequest ? { task: contextRequest.task } : {}),
                    contextMode: contextRequest.contextMode,
                    commandArgs: contextRequest.commandArgs,
                  },
                }
              : {}),
            inputRef: 'action.input',
            outcomeRequestRef: 'resultRequest',
          };
        })
      : undefined;
  const { contextRequest: _phaseContext, ...continuationWithoutContext } = projection.continuation;
  void _phaseContext;
  // Keep the full instruction once on the claimed task, outside the compact action index.
  const contextRequest =
    'activeActions' in projection
      ? projection.activeActions?.find((current) => current.id === action.id)?.contextRequest
      : undefined;
  const verifier = ['verify.verifier', 'supervisor.child.verifier'].includes(action.stepId);
  const builder = [
    'build.builder',
    'supervisor.parent.builder',
    'supervisor.child.builder',
  ].includes(action.stepId);
  const child = (action.input as { activation?: { child?: string } }).activation?.child;
  const evidenceInstructions = nativeSdkEvidenceInstruction(state.language, verifier);
  return {
    schema: 'comet.native.dispatch-result.v1' as const,
    runId: run.runId,
    revision: run.revision,
    workflow: run.workflow,
    status: run.status,
    workspace: { projectRoot: options.projectRoot },
    ...(typeof (
      run.input as {
        task?: unknown;
      }
    ).task === 'string'
      ? {
          originalRequest: {
            source: 'run.input.task',
            text: (
              run.input as {
                task: string;
              }
            ).task,
          },
          requestReviewInstruction:
            state.language === 'zh-CN'
              ? '先核对原始请求与 Spec、实现是否一致，再判断验收项。非目标不能自行排除用户要求；范围变化须有对应用户授权。Verifier 在同一结果中填写 requestReview，有冲突或疑问时如实 fail 或 blocked。'
              : 'Compare the original request with the Spec and implementation before assessing acceptance. Non-goals cannot remove requirements without the corresponding user authorization. The Verifier fills requestReview in the same result and reports fail or blocked for conflicts or unresolved requirements.',
        }
      : {}),
    ...(outcomeRequest
      ? {
          resultRequest,
        }
      : {}),
    ...(contextRequest ? { contextRequest } : {}),
    ...(builder || verifier ? { acceptanceEvidenceInstruction: evidenceInstructions } : {}),
    ...(verifier && ['pending', 'running', 'unknown'].includes(action.status)
      ? {
          acceptanceEvidence: projectNativeSdkAcceptanceEvidence(
            run,
            state,
            options.projectRoot,
            child,
          ),
        }
      : {}),
    state,
    action,
    ...projection,
    ...(contextRequest ? { continuation: continuationWithoutContext } : {}),
    ...(activeActions ? { activeActions } : {}),
    inspection: {
      commandArgs: [
        'comet',
        'runtime',
        'dispatch',
        '--application',
        applicationId,
        '--request',
        '<inspect-request-json-file>',
        '--project-root',
        options.projectRoot,
        '--json',
      ],
      request: { operation: 'inspect', runId: run.runId },
    },
  };
}

export function nativeSdkEvidenceInstruction(
  language: NativePortableState['language'],
  verifier: boolean,
): string {
  const details =
    language === 'zh-CN'
      ? '必跑检查用 operation 写实际命令或手工操作，note 写观察结果，有日志或报告时附引用。'
      : 'For required checks put the actual command or manual action in operation and the observation in note, with log or report references when available. ';
  if (verifier)
    return (
      details +
      (language === 'zh-CN'
        ? '独立核对原始请求、适用的 AGENTS.md、CLAUDE.md 和引用指南，逐项检查 Shape 是否遗漏必跑要求。核实操作和观察结果是否支持结论，不能只看检查名称。遗漏、冲突或无法核实时，在 requestReview 和受影响验收项中说明缺口，报告 blocked 或 fail，不能通过。先看 acceptanceEvidence.review 中的异常和缺口，核对未关联的检查再补证据。有 requiredCheck 的条目须在当前候选的验收报告中提供同名、范围内的成功检查。用 checks[].acceptanceIds 关联实际检查，新增或重跑的检查在 checks[].reason 说明原因。可用 usage 标注 new、reused、rerun 或 invalidated，引用 Builder 时填写从 0 开始的 buildCheckIndex。范围外标 scope: out-of-scope，实测耗时可填 timing。结果不明、超时和未运行可分别记录 unknown、timeout、not-run。'
        : 'Independently compare each criterion with the request, applicable AGENTS.md, CLAUDE.md and referenced guides. Check for requirements missed in Shape. Verify that the operation and observation support the claim even when names match. For omissions, conflicts or uncertainty, explain gaps in requestReview and affected criteria and report blocked or fail. Start with gaps and concerns in acceptanceEvidence.review and check unlinked reports first. For each requiredCheck, report the matching successful in-scope check by exact name for this candidate. Link observed checks using checks[].acceptanceIds. For added or repeated checks state why in checks[].reason. Optional usage is new, reused, rerun or invalidated. Include zero-based buildCheckIndex for Builder references. Mark scope: out-of-scope when applicable and report only measured timing. Record unknown, timeout, and not-run when applicable.')
    );
  return (
    details +
    (language === 'zh-CN'
      ? '用 checks[].acceptanceIds 将实际检查关联到验收项。有 requiredCheck 时沿用该名称。填写可选的 acceptanceReview 时，记录范围内各项的 id、status、evidence、note。'
      : 'Link actual checks using checks[].acceptanceIds. Use the exact requiredCheck name when present. When supplying optional acceptanceReview, use id, status, evidence, and note for each criterion in scope.')
  );
}
function sdkShapeContinuation(
  state: NativePortableState,
  supervisorConfirmation: boolean,
): ReturnType<typeof nativePortableContinuation> {
  const continuation = nativePortableContinuation(state);
  if (!supervisorConfirmation) return continuation;
  const chinese = state.language === 'zh-CN';
  return {
    ...continuation,
    requiredInputs: ['summary', 'shared-understanding-confirmation', 'coordination-mode'],
    commandAlternatives: NATIVE_SUPERVISOR_COORDINATION_MODES.map((mode) => ({
      name: mode,
      stateVersion: state.state_version,
      expectedAction: 'confirm-shape' as const,
      commandArgs: [
        'comet',
        'native',
        'next',
        state.name,
        '--summary',
        '<summary>',
        '--confirmed',
        '--coordination-mode',
        mode,
        '--expected-state-version',
        String(state.state_version),
        '--expected-action',
        'confirm-shape',
      ],
      requiredInputs: ['summary', 'shared-understanding-confirmation', 'coordination-mode'],
      inputOptions: [
        {
          name: 'summary',
          flag: '--summary',
          valueKind: 'text' as const,
          required: true,
          template: null,
        },
        {
          name: 'shared-understanding-confirmation',
          flag: '--confirmed',
          valueKind: 'confirmation' as const,
          required: true,
          template: null,
        },
        {
          name: 'coordination-mode',
          flag: '--coordination-mode',
          valueKind: 'choice' as const,
          required: true,
          template: mode,
          choices: [...NATIVE_SUPERVISOR_COORDINATION_MODES],
        },
      ],
    })),
    userCommunication: {
      required: true,
      message: chinese
        ? '请确认完整 Shape，并选择推进方式：多会话/Agent Teams（推荐）或单会话推进。'
        : 'Confirm the complete Shape and choose Multi-session / Agent Teams (recommended) or Single-session progression.',
      suggestedReply: chinese
        ? '确认 Shape，选择多会话/Agent Teams'
        : 'Confirm Shape with Multi-session / Agent Teams',
      agentInstruction: chinese
        ? '先简要展示目标、范围、关键决定、验收标准、非目标及 Child 计划，再转述 message。只有用户明确确认当前完整 Shape 并选定推进方式后，才执行对应的 commandAlternatives；补充或修改要求不算确认。'
        : 'Summarize the target, scope, key decisions, acceptance criteria, non-goals, and child plan before relaying message. Execute the matching commandAlternative only after the user explicitly confirms the complete current Shape and chooses a coordination mode; additions or corrections are not confirmation.',
    },
  };
}
function sdkLoopStopContinuation(
  run: WorkflowRun,
  state: NativePortableState,
  proposalHash: string,
) {
  const continuation = nativePortableContinuation(state);
  const decisions = nativeSdkVerifyDecisions(run, state).filter(
    ({ wait }) => wait.proposalHash === proposalHash,
  );
  if (
    state.loop.next_action === 'resolve-verifier-blocker' &&
    !decisions.some(({ action }) => action === 'resolve-verifier-blocker')
  ) {
    // 旧定义的 Wait 只有 repair；先精确迁移，不能展示执行时必然被拒的 retry。
    return {
      ...continuation,
      action: 'none' as const,
      disposition: 'blocked' as const,
      mode: 'reconcile' as const,
      requiresUserDecision: false,
      commandArgs: ['comet', 'native', 'doctor', state.name, '--repair'],
      commandAlternatives: undefined,
      requiredInputs: [],
      inputOptions: [],
      userCommunication: {
        required: false,
        message: null,
        suggestedReply: null,
        agentInstruction:
          state.language === 'zh-CN'
            ? '更新原 Run 的恢复选项，然后重新读取 continuation。保留候选和检查；只有用户明确决定后才重新验收或修复实现，不需要重新确认需求。'
            : 'Update the original Run recovery choices, then read its continuation again. Preserve the candidate and checks; retry verification or repair only after an explicit user decision. Do not reset the requirements.',
      },
    };
  }
  return {
    ...continuation,
    commandAlternatives: [
      ...decisions.map(({ action, wait }) => sdkDecision(state, action, wait.proposalHash)),
      sdkDecision(state, 'revise-requirements'),
    ],
  };
}
function sdkDecision(
  state: NativePortableState,
  action:
    | 'accept-result'
    | 'revise-implementation'
    | 'revise-requirements'
    | 'retry-verifier'
    | 'continue-builder'
    | 'resolve-verifier-blocker',
  proposalHash?: string,
) {
  return {
    name: action,
    stateVersion: state.state_version,
    expectedAction: action,
    commandArgs: [
      'comet',
      'native',
      'next',
      state.name,
      `--${action}`,
      '--summary',
      '<summary>',
      ...(proposalHash === undefined ? [] : ['--proposal-hash', proposalHash]),
      '--expected-state-version',
      String(state.state_version),
      '--expected-action',
      action,
    ],
    requiredInputs: ['summary', 'user-decision'],
    inputOptions: [
      {
        name: 'summary',
        flag: '--summary',
        valueKind: 'text' as const,
        required: true,
        template: null,
      },
    ],
  };
}
/** 从同一 Run 投影下一步；SDK 不使用 compat Runner 输入或 workspace finish 决定。 */
export async function projectNativeSdkContinuation(
  options: Parameters<typeof projectNativeSdkContinuationValue>[0],
) {
  const originalProjection = await projectNativeSdkContinuationValue(options);
  const projection = originalProjection;
  const stopped = [...options.run.actions]
    .reverse()
    .find((action) => ['failed', 'unknown', 'running'].includes(action.status));
  const output = stopped?.outcome?.output as
    | {
        message?: string;
        blockers?: unknown[];
        reason?: string;
      }
    | null
    | undefined;
  const candidateDrift = Boolean(
    output?.reason === 'candidate-drift' &&
    options.state.phase === 'verify' &&
    stopped &&
    options.run.actions.indexOf(stopped) >
      options.run.actions
        .map(
          (action: RuntimeAction) =>
            ['build.builder', 'supervisor.parent.builder'].includes(action.stepId) &&
            action.status === 'succeeded',
        )
        .lastIndexOf(true),
  );
  const reason =
    typeof output?.message === 'string'
      ? output.message
      : (Array.isArray(output?.blockers)
          ? output.blockers.filter((entry) => typeof entry === 'string').join('; ')
          : '') ||
        stopped?.reason ||
        options.run.reason ||
        projection.continuation.userCommunication.message ||
        undefined;
  const recovery = nativeRecoveryForContinuation({
    state: options.state,
    continuation: candidateDrift
      ? {
          ...projection.continuation,
          disposition: 'blocked',
          commandArgs:
            projection.continuation.commandAlternatives?.find(
              (option) => option.name === 'revise-implementation',
            )?.commandArgs ?? projection.continuation.commandArgs,
        }
      : projection.continuation,
    projectRoot: options.projectRoot,
    reason,
  });
  if (recovery && stopped) {
    recovery.owner = {
      actionId: stopped.id,
      attempt: stopped.attempt,
      executorId: stopped.claim?.executorId ?? null,
      sessionId: stopped.claim?.sessionId ?? null,
    };
    if (stopped.stepId === 'archive.prepare') recovery.code = 'archive-preflight-blocked';
    else if (['unknown', 'running'].includes(stopped.status))
      recovery.code = 'execution-unresolved';
    if (candidateDrift) recovery.code = 'candidate-drift';
  }
  if (candidateDrift && !options.state.loop.stop_reason) {
    const chinese = options.state.language === 'zh-CN';
    const repair = projection.continuation.commandAlternatives?.find(
      (option) => option.name === 'revise-implementation',
    );
    if (repair) {
      // 用户已授权继续当前工作时，核对现有修改即可安排修复；这不是接受新候选或扩大授权。
      const authorizedRepair = { ...repair, requiredInputs: ['summary'] };
      projection.continuation = {
        ...projection.continuation,
        disposition: 'continue',
        mode: 'execute',
        action: 'repair',
        requiresUserDecision: false,
        commandArgs: authorizedRepair.commandArgs,
        requiredInputs: authorizedRepair.requiredInputs,
        inputOptions: authorizedRepair.inputOptions,
        commandAlternatives: projection.continuation.commandAlternatives?.map((option) =>
          option.name === 'revise-implementation' ? authorizedRepair : option,
        ),
        userCommunication: {
          required: false,
          message: null,
          suggestedReply: null,
          agentInstruction: chinese
            ? '先检查实际修改。若用户已有授权继续且改动仍在已确认需求范围内，执行 revise-implementation，保留现有工作和原检查，再建立后继候选并独立验收；不重建需求或重复原一次性检查。若需求或验收标准变化，走需求修订并重新确认；缺少继续授权或需要新增权限时先询问。不得自动接受新候选或沿用失效证据。'
            : 'Inspect the actual edits first. If the user has already authorized continued work and the edits remain within approved requirements, run revise-implementation, retain the existing work and original checks, and independently verify a successor candidate; do not recreate requirements or repeat original one-shot checks. If requirements or acceptance criteria changed, revise and reconfirm them; ask when continued work or additional permissions are not authorized. Do not automatically accept the successor or reuse invalid evidence.',
        },
      };
    }
  }
  return recovery
    ? { ...projection, continuation: { ...projection.continuation, recovery } }
    : projection;
}

function nativeSdkActionScope(action: RuntimeAction) {
  type Scope = {
    child?: string;
    worktree?: string;
    integrationWorktree?: string;
    acceptance?: Array<{ text: string }>;
  };
  const input = action.input as (Scope & { activation?: Scope }) | null;
  return input?.activation ?? input;
}

/** Resolve the actual worktree for both the task and its optional context request. */
export function nativeSdkActionProjectRoot(
  action: RuntimeAction,
  state: NativePortableState,
  projectRoot: string,
  run?: WorkflowRun,
) {
  const scope = nativeSdkActionScope(action);
  const parent =
    state.children_contract_ref && !scope?.child
      ? (run?.outputs['supervisor.prepare']?.value as { integrationWorktree?: string } | undefined)
      : undefined;
  const worktree =
    (action.stepId === 'supervisor.child.integration-repair'
      ? scope?.integrationWorktree
      : scope?.worktree) ??
    scope?.integrationWorktree ??
    parent?.integrationWorktree;
  return typeof worktree === 'string' && worktree ? worktree : projectRoot;
}

/** Task and diagnostic responses use the same context for the committed claim. */
export function nativeSdkActionContextRequest(
  action: RuntimeAction,
  state: NativePortableState,
  projectRoot: string,
  { run, includeTask = true }: { run?: WorkflowRun; includeTask?: boolean } = {},
) {
  const scope = nativeSdkActionScope(action);
  const verifying = action.ref?.includes('verifier');
  const editing = [
    'build.builder',
    'supervisor.child.builder',
    'supervisor.child.integration-repair',
    'supervisor.parent.builder',
  ].includes(action.stepId);
  return nativeTaskContextRequest({
    name: state.name,
    phase: action.stepId === 'shape.prepare' ? 'shape' : verifying ? 'verify' : 'build',
    operation: verifying ? 'verify' : editing ? 'edit' : undefined,
    language: state.language,
    projectRoot: nativeSdkActionProjectRoot(action, state, projectRoot, run),
    sessionId: action.claim?.sessionId,
    task: includeTask
      ? [
          state.name,
          ...(scope?.child ? [scope.child] : []),
          ...(scope?.acceptance ?? (scope?.child ? [] : state.acceptance)).map(({ text }) => text),
        ]
          .join('\n')
          .slice(0, 4000)
      : undefined,
  });
}
async function projectNativeSdkContinuationValue(options: {
  run: WorkflowRun;
  state: NativePortableState;
  projectRoot: string;
  applicationId?: string;
  implementationRevisionAvailable?: boolean;
  skillExecutors?: readonly RuntimeExecutor[];
  cancellationObservation?: Awaited<ReturnType<typeof inspectNativeSdkCancellation>>;
}) {
  const { run, state, projectRoot } = options;
  const dispatchCommandArgs = sdkDispatchCommand(options.applicationId ?? 'native', projectRoot);
  const localized = (en: string, zh: string) => (state.language === 'zh-CN' ? zh : en);
  const communication = (instruction: string, message: string | null = null) => ({
    required: message !== null,
    message,
    suggestedReply: null,
    agentInstruction: instruction,
  });
  const base: NativePortableContinuation = {
    schema: 'comet.native.continuation.v2',
    skill: 'comet-native',
    change: state.name,
    phase: state.phase,
    status: state.status,
    stateVersion: state.state_version,
    ...(state.status === 'active'
      ? {
          contextRequest: nativeTaskContextRequest({
            name: state.name,
            phase: state.phase,
            language: state.language,
            projectRoot,
          }),
        }
      : {}),
    disposition: 'continue',
    mode: 'execute',
    requiresUserDecision: false,
    action: 'none',
    commandArgs: null,
    requiredInputs: [],
    inputOptions: [],
    runnerAction: {
      kind: 'none',
      candidateId: state.builder_handoff?.candidate_id ?? null,
      iteration: state.loop.iteration,
      attempt: state.loop.attempt,
    },
    userCommunication: communication(
      localized('Continue from the current SDK Run.', '按当前 SDK Run 继续。'),
    ),
  };
  const cancellation = await projectNativeSdkCancellationContinuation({
    projectRoot,
    run,
    state,
    base,
    cancellationObservation: options.cancellationObservation,
  });
  if (cancellation)
    return {
      ...cancellation,
      continuation: bindSdkContinuation(cancellation.continuation, projectRoot),
    };
  if (run.status === 'failed') {
    const recoverable = nativeSdkRecoverableFailureReason(run.reason);
    const retryPreflight = nativeSdkRetryableArchivePreflight(run);
    const retryFinalization = nativeSdkRetryableArchiveFinalization(run);
    return {
      continuation: bindSdkContinuation(
        {
          ...base,
          disposition: 'blocked' as const,
          mode: 'reconcile',
          commandArgs:
            retryPreflight || retryFinalization
              ? ['comet', 'native', 'archive', state.name]
              : recoverable
                ? ['comet', 'native', 'doctor', state.name, '--repair']
                : ['comet', 'native', 'doctor', state.name],
          requiredInputs: [],
          userCommunication: communication(
            retryFinalization
              ? localized(
                  'Archive finalization stopped before writing because the confirmed candidate changed. Restore the confirmed implementation and materials, then run archive to continue the existing Spec transaction.',
                  '归档收尾在写入前发现候选漂移并停止。恢复已确认的实现和材料后，执行 archive 继续原 Spec 事务。',
                )
              : retryPreflight
                ? localized(
                    'Archive preflight found blockers without changing the confirmed report. Resolve its blockers, then rerun archive to retry the read-only inspection. Existing receipts and approval remain bound to this candidate.',
                    'Archive 预检发现阻塞，未改写已确认报告。消除阻塞后重新执行 archive，只重试只读检查；原收据和审批仍绑定同一候选。',
                  )
                : localized(
                    'The Run stopped. Inspect it with doctor and preserve the original failed receipts; do not claim pending work, retry an executed failure, or report that it never ran.',
                    'Run 已停止。请使用 doctor 核对并保留原失败收据；不能领取遗留待执行工作、重跑已执行失败的旧 Action，或声称它未执行。',
                  ),
          ),
        },
        projectRoot,
      ),
    };
  }
  const pending = nativeSdkPendingActions(run);
  const nextAction = nativeSdkNextAction(run, state);
  const pendingActions = pending.map((action) => {
    const skillExecutor =
      action.type === 'invoke_skill'
        ? options.skillExecutors?.find((executor) => executor.supports(action))
        : undefined;
    return {
      id: action.id,
      stepId: action.stepId,
      type: action.type,
      ref: action.ref,
      attempt: action.attempt,
      inputHash: action.inputHash,
      mechanism: 'runtime-dispatch',
      ...(typeof (
        run.input as {
          task?: unknown;
        }
      ).task === 'string'
        ? {
            originalRequest: {
              source: 'run.input.task',
              text: (
                run.input as {
                  task: string;
                }
              ).task,
            },
          }
        : {}),
      commandArgs:
        action.type === 'handoff' || action.type === 'invoke_skill'
          ? dispatchCommandArgs
          : sdkCommandArgs(['comet', 'native', 'next', state.name], projectRoot),
      ...(action.type === 'handoff'
        ? {
            contextRequest: nativeSdkActionContextRequest(action, state, projectRoot, { run }),
            ...(action.ref?.includes('verifier')
              ? {
                  sessionRequirements: {
                    independent: nativeSdkRequiresIndependentReview(run, action),
                    readOnly: true,
                    mustDifferFromSessionId: !nativeSdkRequiresIndependentReview(run, action)
                      ? null
                      : action.stepId === 'verify.verifier'
                        ? (state.builder_handoff?.builder_execution_ref ?? null)
                        : ((
                            action.input as {
                              activation?: {
                                builderSessionId?: string;
                              };
                            }
                          )?.activation?.builderSessionId ?? null),
                    resumeCommandArgs: sdkCommandArgs(
                      ['comet', 'native', 'status', state.name],
                      projectRoot,
                    ),
                    instruction: !nativeSdkRequiresIndependentReview(run, action)
                      ? localized(
                          'Review the original request and current candidate using valid checks. Use this session or a separate reviewer according to the actual uncertainty and user requirements. Claim with the reviewing session identity and submit its actual conclusion.',
                          '依据原始请求、当前候选和有效检查完成验收。根据具体疑问和用户要求选择当前会话或独立审查。使用实际审查会话领取并提交真实结论。',
                        )
                      : localized(
                          'Launch a separate read-only session in this project. Pass this Action input and claimRequest to it, without adding Builder conclusions or turning design choices into expected behavior. That session must claim with its own stable session ID before verification and submit its own outcome; the Builder must not claim on its behalf.',
                          '在此项目启动独立只读会话，将本 Action 输入和 claimRequest 交给它，不附加 Builder 的自评或把设计取舍写成预期行为。由该会话在验收前使用自己的稳定会话标识领取，并提交自己的结果；Builder 不代领。',
                        ),
                  },
                }
              : {}),
            claimRequest: {
              operation: 'claim',
              runId: run.runId,
              actionId: action.id,
              attempt: action.attempt,
              inputHash: action.inputHash,
              executorId: 'native-host',
              sessionId: '<session-id>',
              claimToken: hashRuntimeValue({
                runId: run.runId,
                actionId: action.id,
                attempt: action.attempt,
                inputHash: action.inputHash,
              }),
            },
          }
        : {}),
      ...(action.type === 'invoke_skill'
        ? {
            executeRequest: skillExecutor
              ? {
                  operation: 'execute',
                  runId: run.runId,
                  expectedRevision: run.revision,
                  actionId: action.id,
                  executorId: skillExecutor.id,
                }
              : null,
          }
        : {}),
      ...(action.type === 'handoff' || action.type === 'invoke_skill'
        ? { input: action.input }
        : {}),
    };
  });
  const waits = run.waits.filter((wait) => wait.status === 'pending');
  const evidenceWaits = (run.evidenceWaits ?? []).filter((wait) => wait.status === 'pending');
  const pendingBuilderDecisions = waits
    .filter((wait) =>
      [
        'build.resume',
        'supervisor.child.resume',
        'supervisor.parent.resume',
        'supervisor.child.integration-resume',
      ].includes(wait.stepId),
    )
    .map((wait) => ({
      waitId: wait.id,
      stepId: wait.stepId,
      proposalHash: wait.proposalHash,
      commandArgs: sdkCommandArgs(
        sdkDecision(state, 'continue-builder', wait.proposalHash).commandArgs,
        projectRoot,
      ),
    }));
  const pendingRequirementDecisions = waits
    .filter((wait) => wait.stepId.startsWith('native.extension.revise.'))
    .map((wait) => ({
      waitId: wait.id,
      proposalHash: wait.proposalHash,
      proposal: wait.proposal,
      commandArgs: sdkCommandArgs(
        sdkDecision(state, 'revise-requirements').commandArgs,
        projectRoot,
      ),
      message: localized(
        'The extension found changed requirements. Confirm whether to return to Shape after reconciling running or unknown work.',
        '扩展发现需求变化。先核对 running/unknown 工作，再确认是否返回 Shape 修订需求。',
      ),
    }));
  let continuation: NativePortableContinuation;
  const verifyWait = waits.find((wait) =>
    ['verify.confirm', 'verify.retry', 'verify.stop'].includes(wait.stepId),
  );
  const active = run.actions.filter(
    (action) => action.status === 'running' || action.status === 'unknown',
  );
  const childVerifierWaits = nativeSdkChildVerifierRetryWaits(run);
  const stoppedBuilder = nativeSdkStoppedBuilderWait(run);
  const canReviseStoppedBuilder =
    stoppedBuilder !== undefined &&
    nativeSdkRequirementsRevisionAllowed(run, state, stoppedBuilder.proposalHash);
  if (run.status === 'completed') {
    continuation = {
      ...base,
      disposition: state.status === 'done' ? 'done' : 'blocked',
      mode: state.status === 'done' ? 'done' : 'reconcile',
      commandArgs: state.status === 'done' ? null : ['comet', 'native', 'doctor', state.name],
      userCommunication: communication(
        localized(
          state.status === 'done'
            ? 'SDK Archive has completed. Finish and verify any Git delivery already authorized by the user before reporting the task complete; Run completion alone does not prove commit, push, or PR delivery. Review project knowledge linked to the changed evidence and explicitly correct or retire outdated entries.'
            : 'The Run ended without completing the Native change. Inspect preserved results and follow Doctor before reporting completion.',
          state.status === 'done'
            ? 'SDK 归档已完成。宣告任务完成前，继续执行并核对用户已经授权的 Git 交付；Run 完成不能证明提交、推送或 PR 已完成。核对与变更证据关联的项目知识，显式更正或停用过期条目。'
            : 'Run 已结束，但 Native change 尚未完成。核对保留的结果并按 Doctor 恢复，不能宣告完成。',
        ),
      ),
      ...(state.status === 'done' ? projectSupervisorGitDelivery(run, state, projectRoot) : {}),
    };
  } else if (childVerifierWaits.length > 0) {
    continuation = {
      ...base,
      action: 'retry-verifier',
      disposition: 'await-user',
      mode: 'ask',
      requiresUserDecision: true,
      requiredInputs: ['summary', 'user-decision'],
      commandAlternatives: childVerifierWaits.flatMap((wait) => [
        ...(wait.choices.includes('retry')
          ? [sdkDecision(state, 'retry-verifier', wait.proposalHash)]
          : []),
        ...(wait.choices.includes('repair')
          ? [sdkDecision(state, 'revise-implementation', wait.proposalHash)]
          : []),
      ]),
      userCommunication: communication(
        localized(
          'Preserve the failed execution receipt and independent Child progress. After an explicit decision, retry only the failed Child with its current candidate and checks, or return it to a new Builder. Never report an executed failure as not executed.',
          '保留失败执行收据与其他 Child 的进度。明确决定后，仅为失败 Child 复用当前候选和检查派发新 Verifier，或交给新 Builder 修复。不能将已执行失败报告为未执行。',
        ),
        localized(
          'A Child Verifier execution failed. Retry its independent review, or repair this Child first?',
          'Child Verifier 执行失败。是否重新尝试独立验收，或先修复这个 Child？',
        ),
      ),
    };
  } else if (pendingRequirementDecisions.length > 0 || pendingBuilderDecisions.length > 0) {
    const requirements = pendingRequirementDecisions.length > 0;
    continuation = {
      ...base,
      disposition: 'await-user',
      mode: 'ask',
      requiresUserDecision: true,
      commandAlternatives: requirements
        ? [sdkDecision(state, 'revise-requirements')]
        : pendingBuilderDecisions
            .map((wait) => sdkDecision(state, 'continue-builder', wait.proposalHash))
            .concat(
              canReviseStoppedBuilder
                ? [sdkDecision(state, 'revise-requirements', stoppedBuilder!.proposalHash)]
                : [],
            ),
      requiredInputs: ['summary', 'user-decision'],
      userCommunication: communication(
        localized(
          'Preserve completed work, reconcile running or unknown Actions, and execute the matching option only after the user decides.',
          '保留已完成工作，先核对 running/unknown Action，用户明确决定后执行对应选项。',
        ),
        requirements
          ? pendingRequirementDecisions[0].message
          : pendingBuilderDecisions.some(
                (wait) => wait.stepId === 'supervisor.child.integration-resume',
              )
            ? localized(
                'The integration repair failed. Continue from its preserved integration workspace?',
                '集成修复执行失败。是否从保留的集成工作区继续修复？',
              )
            : canReviseStoppedBuilder
              ? localized(
                  'The Builder stopped before completing this work. Continue from its preserved workspace, or revise the requirements and confirm a new Shape?',
                  'Builder 尚未完成本轮工作。请选择从保留的工作区继续，或调整需求并重新确认 Shape。',
                )
              : localized(
                  'The Builder stopped before completing this work. Continue from its preserved workspace?',
                  'Builder 尚未完成本轮工作。是否从保留的工作区继续？',
                ),
      ),
    };
  } else if (verifyWait?.stepId === 'verify.stop') {
    continuation = sdkLoopStopContinuation(run, state, verifyWait.proposalHash);
  } else if (
    verifyWait &&
    !options.applicationId &&
    nativeSdkArchiveApprovalWait(run, state) &&
    (await readProjectConfig(projectRoot))?.native.archive_confirmation === 'automatic'
  ) {
    continuation = {
      ...base,
      action: 'archive',
      commandArgs: ['comet', 'native', 'next', state.name],
      userCommunication: communication(
        localized(
          'Verification passed. The project authorizes automatic Archive. Continue with the returned command.',
          '验收已通过，项目已授权自动归档。执行返回的命令继续归档。',
        ),
      ),
    };
  } else if (verifyWait) {
    const retry = verifyWait.stepId === 'verify.retry';
    const decisions = nativeSdkVerifyDecisions(run, state).filter(
      ({ wait }) => wait.id === verifyWait.id,
    );
    continuation = {
      ...base,
      disposition: 'await-user',
      mode: 'ask',
      requiresUserDecision: true,
      action: retry ? 'retry-verifier' : 'confirm-skill-coordinated-pass',
      requiredInputs: ['summary', 'user-decision'],
      commandAlternatives: [
        ...decisions.map(({ action, wait }) => sdkDecision(state, action, wait.proposalHash)),
        ...(!retry ? [sdkDecision(state, 'revise-requirements')] : []),
      ],
      userCommunication: communication(
        localized(
          'Summarize the result and evidence, then wait for an explicit decision before executing the matching option.',
          '简要说明结果和证据，等待用户明确决定后执行对应选项。',
        ),
        retry
          ? localized(
              'Verification stopped without a usable result. Retry the independent Verifier with the preserved candidate and checks?',
              '验收未正常返回可用结果。是否保留当前候选和检查，重新尝试独立验收？',
            )
          : localized(
              'Verification passed. Accept the result for Archive, revise the implementation, or revise the requirements?',
              '验收已通过。请选择接受结果进入归档、修改实现，或调整需求。',
            ),
      ),
    };
  } else if (state.phase === 'shape' && active.length === 0) {
    const shapeWait = waits.find((wait) =>
      ['shape.confirm', 'supervisor.shape.confirm'].includes(wait.stepId),
    );
    continuation = sdkShapeContinuation(state, shapeWait?.stepId === 'supervisor.shape.confirm');
    if (shapeWait) {
      const required = state.acceptance
        .filter((item) => item.requiredCheck)
        .map((item) => `${item.id} · ${item.requiredCheck}`);
      continuation = {
        ...continuation,
        commandAlternatives: [
          ...(continuation.commandAlternatives ?? []),
          sdkDecision(state, 'revise-requirements', shapeWait.proposalHash),
        ],
        userCommunication: {
          ...continuation.userCommunication,
          ...(required.length
            ? {
                message: [
                  localized('Required checks', '必跑检查'),
                  ...required.map((item) => '- ' + item),
                  continuation.userCommunication.message,
                ].join('\n'),
              }
            : {}),
          agentInstruction:
            continuation.userCommunication.agentInstruction +
            ' ' +
            localized(
              'When the user requests changed requirements, finish updating the Shape documents and execute revise-requirements to reject this proposal and prepare a new one. Then ask for explicit approval of the new complete Shape; revision never grants approval.',
              '用户要求调整需求时，先补全 Shape 文档，再执行 revise-requirements 拒绝旧提案并准备新提案。随后请用户明确批准新的完整 Shape；修订本身不代表批准。',
            ),
        },
      };
    }
  } else if (
    active.length === 1 &&
    active[0].stepId === 'repair.implementation' &&
    active[0].ref === 'native-revise-implementation' &&
    active[0].claim?.executorId === 'comet-native-revise-implementation' &&
    ['running', 'unknown'].includes(active[0].status)
  ) {
    continuation = {
      ...base,
      disposition: 'continue',
      mode: 'execute',
      commandArgs: ['comet', 'native', 'next', state.name],
      userCommunication: communication(
        localized(
          'Recheck the original read-only implementation revision with its existing claim; this does not assume the original process stopped and does not execute Archive.',
          '使用原领取信息重新核对只读实现修订；不假定原进程已停止，也不执行 Archive。',
        ),
      ),
    };
  } else if (
    active.length === 1 &&
    active[0].status === 'unknown' &&
    active[0].stepId === 'verify.revalidate' &&
    active[0].ref === 'native-report-revalidate' &&
    active[0].claim?.executorId === 'comet-native-report-revalidate'
  ) {
    continuation = {
      ...base,
      disposition: 'continue',
      mode: 'execute',
      commandArgs: ['comet', 'native', 'next', state.name],
      userCommunication: communication(
        localized(
          `Report revalidation stopped: ${active[0].reason ?? 'unknown result'}. Run next to repeat only the read-only validation with the original claim. Changed checks require fresh verification; unresolved storage or permission errors remain blocked.`,
          `报告复核停止：${active[0].reason ?? '结果未知'}。执行 next，只重读校验并保留原领取记录；检查失效后重新验收，未解决的存储或权限错误仍保持阻塞。`,
        ),
      ),
    };
  } else if (
    state.phase === 'archive' &&
    active.length === 1 &&
    (active[0].status === 'unknown' ||
      (active[0].status === 'running' &&
        active[0].stepId === 'archive.prepare' &&
        active[0].claim?.executorId === 'comet-native-archive-preflight' &&
        active[0].rejectedOutcomes?.some(
          (entry) => entry.outcome.attempt === active[0].attempt,
        ))) &&
    NATIVE_SDK_ARCHIVE_STEPS.some(
      ([stepId, ref]) => active[0].stepId === stepId && active[0].ref === ref,
    )
  ) {
    continuation = {
      ...base,
      action: 'archive',
      disposition: 'blocked',
      mode: 'reconcile',
      commandArgs: ['comet', 'native', 'archive', state.name, '--recover'],
      requiredInputs: ['original-archive-writer-stopped', 'archive-conflict-resolution'],
      userCommunication: communication(
        localized(
          `The original Archive step stopped: ${active[0].reason ?? 'its outcome is unresolved'}. Confirm the original writer stopped and resolve the reported path or permission conflict, then run the recovery command. It reconciles the same transaction and Action; completed checks and applied Specs are retained.`,
          `原归档步骤已停止：${active[0].reason ?? '执行结果尚未核对'}。确认原写入进程已停止，处理报告中的路径或权限冲突后执行恢复命令。恢复会核对同一事务和 Action，保留已完成检查及已应用规格。`,
        ),
      ),
    };
  } else if (active.some((action) => action.status === 'unknown')) {
    continuation = {
      ...base,
      disposition: 'blocked',
      mode: 'reconcile',
      commandArgs: null,
      requiredInputs: ['original-execution-result'],
      userCommunication: communication(
        localized(
          'Reconcile the original Action and execution before continuing. Submit its actual outcome if it executed. Only authoritative evidence that a host task never executed permits its retryRequest; an unknown result or a timeout is not that evidence.',
          '先核对原 Action 和执行现场。已执行时提交原领取的真实结果；只有权威证据证明宿主任务确未执行，才可填写其 retryRequest。结果未知或等待超时不是未执行证据。',
        ),
      ),
    };
  } else if (waits.length > 0 || evidenceWaits.length > 0) {
    continuation = {
      ...base,
      disposition: waits.length > 0 ? 'await-user' : 'blocked',
      mode: waits.length > 0 ? 'ask' : 'reconcile',
      requiresUserDecision: waits.length > 0,
      requiredInputs: [waits.length > 0 ? 'user-decision' : 'runtime-evidence'],
      userCommunication: communication(
        localized(
          'Review the pending SDK Wait and its complete proposal before submitting a decision or evidence with the original identity. Do not repeat Archive to skip it.',
          '先核对待处理 SDK Wait 及其完整提案，再按原身份提交决定或证据。不能重复归档来跳过它。',
        ),
        waits.length > 0
          ? localized(
              'An application decision is required before continuing.',
              '应用需要新的决定才能继续。',
            )
          : null,
      ),
    };
  } else if (nextAction) {
    const action = nextAction;
    const handoff = action.type === 'handoff';
    const skill = action.type === 'invoke_skill';
    const archive =
      state.phase === 'archive' &&
      pending.length === 1 &&
      action.type === 'call_tool' &&
      NATIVE_SDK_ARCHIVE_STEPS.some(
        ([stepId, ref]) => action.stepId === stepId && action.ref === ref,
      );
    const executeRequest = pendingActions[0].executeRequest;
    continuation = {
      ...base,
      action: handoff
        ? action.ref?.includes('verifier')
          ? 'dispatch-verifier'
          : 'builder-handoff'
        : archive
          ? 'archive'
          : 'none',
      disposition: skill && !executeRequest ? 'blocked' : 'continue',
      mode: skill && !executeRequest ? 'reconcile' : 'execute',
      commandArgs:
        handoff || (skill && executeRequest)
          ? [
              'comet',
              'runtime',
              'dispatch',
              '--application',
              options.applicationId ?? 'native',
              '--request',
              '<request-json-file>',
            ]
          : skill
            ? null
            : ['comet', 'native', archive ? 'archive' : 'next', state.name],
      ...(handoff
        ? {
            ...(action.stepId === 'build.builder' && nativeSdkPendingBuilderRevisionHash(run)
              ? {
                  commandAlternatives: [
                    sdkDecision(
                      state,
                      'revise-requirements',
                      nativeSdkPendingBuilderRevisionHash(run)!,
                    ),
                  ],
                }
              : {}),
            requiredInputs: ['request-json-file', 'session-id', 'claim-token'],
            inputOptions: [
              {
                name: 'request-json-file',
                flag: '--request',
                valueKind: 'json-file' as const,
                required: true,
                template: pendingActions[0].claimRequest,
              },
            ],
          }
        : {}),
      ...(skill
        ? {
            requiredInputs: executeRequest ? ['request-json-file'] : ['skill-executor'],
            inputOptions: executeRequest
              ? [
                  {
                    name: 'request-json-file',
                    flag: '--request',
                    valueKind: 'json-file' as const,
                    required: true,
                    template: executeRequest,
                  },
                ]
              : [],
          }
        : {}),
      userCommunication: communication(
        skill
          ? localized(
              'Execute the pending Skill with its fixed Application executor and skillWork contract. If no compatible executor is configured, resolve that host requirement; repeating native next cannot execute this Skill.',
              '按 skillWork 契约使用固定 Application 的执行器运行待处理 Skill。缺少适配执行器时先补全宿主要求；重复 native next 不能执行此 Skill。',
            )
          : handoff
            ? localized(
                'Use the pending Action claimRequest with a real stable session ID and unique claim token. Follow the claimed contextRequest in the task workspace. For unknown sources, settings or conditions use comet task . --sources --json. Use the returned Action input. Verifiers need a separate read-only session. Submit the original Action outcome, then follow the returned Run.',
                '在待执行 Action 的 claimRequest 中填入真实稳定的会话标识和唯一领取令牌。领取成功后在任务工作区按 contextRequest 核对偏好和规则，来源、开关或条件不明时用 comet task . --sources --json 定位，再按返回的 Action 输入开展工作。Verifier 必须使用独立只读会话。提交原 Action 的结果后按返回的 Run 继续。',
              )
            : archive
              ? localized(
                  'Execute Archive once and follow the returned state. If the platform returns a background handle, wait for that original task with its wait/output tool. After completion, parse its original stdout as one complete JSON document and keep stderr separate. Do not poll unrelated processes, parse task-status decorations as JSON, or start another Archive while this task is running.',
                  '只执行一次 Archive，并按返回状态继续。平台返回后台句柄时，使用对应的等待或输出工具跟踪原任务。完成后把原 stdout 作为一个完整 JSON 文档解析，stderr 另存；不要轮询无关进程、把任务状态提示当作 JSON，或在原任务运行时再启动 Archive。',
                )
              : localized(
                  'Execute the next Runtime-owned Action and follow its returned state. It revalidates current evidence before committing.',
                  '执行下一项 Runtime 自有 Action，并按返回状态继续；Runtime 会在提交前重新校验当前证据。',
                ),
      ),
    };
  } else if (active.length > 0) {
    continuation = {
      ...base,
      mode: 'wait',
      commandArgs: null,
      requiredInputs: ['original-execution-result'],
      userCommunication: communication(
        localized(
          'Continue or wait on the original claimed task. Do not create a second task because a wait timed out; submit its actual outcome with the original claim.',
          '继续或等待原已领取任务。等待超时不能另建任务；用原领取信息提交真实结果。',
        ),
      ),
    };
  } else if (state.status === 'done') {
    continuation = { ...base, disposition: 'done', mode: 'done' };
  } else if (run.ready.length > 0) {
    continuation = { ...base, commandArgs: ['comet', 'native', 'next', state.name] };
  } else {
    continuation = {
      ...base,
      disposition: 'blocked',
      mode: 'reconcile',
      requiredInputs: ['runtime-evidence-or-decision'],
      userCommunication: communication(
        localized(
          'Inspect the pending SDK Wait or evidence requirement before continuing; do not submit a compat Runner input.',
          '先核对待处理的 SDK Wait 或证据要求；不要提交 compat Runner 输入。',
        ),
      ),
    };
  }
  if (
    state.workspace.change_branch &&
    !state.archived &&
    !['completed', 'cancelled'].includes(run.status) &&
    inspectGitWorktree(projectRoot).currentBranch !== state.workspace.change_branch
  ) {
    continuation = {
      ...continuation,
      disposition: 'blocked',
      mode: 'reconcile',
      action: 'none',
      commandArgs: ['comet', 'native', 'select', state.name, '--rebind'],
      commandAlternatives: undefined,
      requiredInputs: ['confirm-current-branch-ownership', 'settle-original-executions'],
      userCommunication: communication(
        `当前分支与需求绑定的 ${state.workspace.change_branch} 不一致。切回原分支继续；确认当前分支接管且原执行已结束后，执行 select --rebind，保留同一 Run 和已有工作。`,
      ),
    };
  }
  const builderResults = await projectNativeBuilderResultHandoffs(run, projectRoot);
  if (continuation.mode === 'wait' && builderResults.length) {
    if (builderResults.some(({ state }) => state === 'ready')) {
      continuation = {
        ...continuation,
        mode: 'execute',
        commandArgs: ['comet', 'native', 'next', state.name],
        requiredInputs: [],
        userCommunication: communication(
          localized('Receive the saved Builder report.', '接收已保存的 Builder 报告。'),
        ),
      };
    } else {
      continuation.userCommunication = communication(
        localized(
          'Builder has claimed the Action. Execution state is unknown; check the original task or recover its actual report.',
          'Builder 已领取，执行情况未知。核对原任务，或按任务信息补录实际报告。',
        ),
      );
    }
  }
  return {
    ...(builderResults.length ? { builderResults } : {}),
    continuation: bindSdkContinuation(continuation, projectRoot),

    ...(active.length > 0
      ? {
          activeActions: active.map((action) => ({
            id: action.id,
            stepId: action.stepId,
            status: action.status,
            attempt: action.attempt,
            inputHash: action.inputHash,
            input: action.input,
            type: action.type,
            ref: action.ref,
            claim: action.claim,
            ...(action.reason ? { reason: action.reason } : {}),
            ...(action.type === 'handoff' || action.stepId === 'shape.prepare'
              ? {
                  contextRequest: nativeSdkActionContextRequest(action, state, projectRoot, {
                    run,
                  }),
                }
              : {}),
            commandArgs: dispatchCommandArgs,
            ...{ resultRequest: nativeSdkResultRequest(run, action, state) },
            ...nativeSdkHostRecoveryRequests(run, action),
          })),
        }
      : {}),
    ...(run.status !== 'completed' && pendingActions.length > 0
      ? {
          pendingAction: (() => {
            const { input: _input, ...action } = pendingActions[0];
            void _input;
            return {
              ...action,
              ...(_input === undefined ? {} : { inputRef: 'pendingActions[0].input' }),
            };
          })(),
          pendingActions,
        }
      : {}),
    ...(waits.length > 0
      ? {
          pendingWaits: waits.map((wait) => ({
            ...wait,
            ...(['verify.stop', 'verify.retry', 'verify.confirm'].includes(wait.stepId)
              ? {
                  choices: nativeSdkVerifyWaitDecisions(state, wait, run).map(
                    ({ choice }) => choice,
                  ),
                }
              : {}),
            commandArgs: dispatchCommandArgs,
            decisionRequests: (['verify.stop', 'verify.retry', 'verify.confirm'].includes(
              wait.stepId,
            )
              ? nativeSdkVerifyWaitDecisions(state, wait, run).map(({ choice }) => choice)
              : wait.choices
            ).map((choice) => ({
              operation: 'resolve-wait',
              runId: run.runId,
              expectedRevision: run.revision,
              waitId: wait.id,
              proposalHash: wait.proposalHash,
              decisionId: '<decision-id>',
              choice,
              ...(wait.stepId === 'verify.stop' && choice === 'retry'
                ? { reason: '<summary>' }
                : {}),
            })),
          })),
        }
      : {}),
    ...(evidenceWaits.length > 0
      ? {
          pendingEvidenceWaits: evidenceWaits.map((wait) => ({
            ...wait,
            commandArgs: dispatchCommandArgs,
            evidenceRequest: {
              operation: 'record-evidence',
              runId: run.runId,
              expectedRevision: run.revision,
              evidenceId: wait.id,
              kind: wait.kind,
              ref: '<evidence-relative-path>',
              contentHash: '<actual-evidence-sha256>',
              submissionId: '<submission-id>',
            },
          })),
        }
      : {}),
    ...(pendingBuilderDecisions.length > 0 ? { pendingBuilderDecisions } : {}),
    ...(childVerifierWaits.length > 0
      ? {
          pendingVerifierDecisions: childVerifierWaits.map((wait) => ({
            waitId: wait.id,
            proposalHash: wait.proposalHash,
            proposal: wait.proposal,
          })),
        }
      : {}),
    ...(pendingRequirementDecisions.length > 0 ? { pendingRequirementDecisions } : {}),
  };
}
