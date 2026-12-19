import {
  resolveWorkspaceRuntimeRoot,
  resolveWorkspaceRuntimeRootSync,
} from '../workflow-contract/workspace-runtime.js';
import { promises as fs, existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { compareCreatorPlans } from './plan-diff.js';
import {
  createRuntime,
  createFileRuntimeStore,
  createRuntimeExecutor,
  defineRuntimeHandler,
  hashRuntimeValue,
  RuntimeProtocolError,
  type RuntimeStore,
  type RuntimeValue,
  type WorkflowRun,
  type WorkflowRuntime,
  type CreateRuntimeOptions,
} from '../engine/runtime.js';
import {
  prepareWorkflowApplicationPlan,
  hashWorkflowApplicationPlanContent,
  compileWorkflowApplication,
  type WorkflowApplicationPlan,
  type WorkflowApplicationProposal,
  assertArtifactVerificationCases,
  assertWorkflowVerificationCases,
  matchesWorkflowVerification,
  verifyWorkflowApplicationArtifactContracts,
} from '../workflow-generation/index.js';
import {
  loadWorkflowApplication,
  previewWorkflowApplicationInstall,
  installWorkflowApplication,
  exportWorkflowApplication,
  type ApplicationInstallPreview,
} from '../workflow-application/index.js';
import { applicationFilesHash } from '../workflow-application/skill-adapter.js';
import {
  normalizeApplicationEvalSettings,
  previewWorkflowApplicationEval,
  prepareWorkflowApplicationEval,
  runWorkflowApplicationEval,
  readWorkflowApplicationEvalResult,
  type ApplicationEvalSettings,
  type ApplicationEvalPreview,
  type ApplicationEvalResult,
} from '../eval/index.js';

function reject(message: string): never {
  throw new RuntimeProtocolError(
    'STALE_PROPOSAL',
    `${message}；保留现场，选择 revise 后重新检查并确认`,
  );
}
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('创作输入必须是JSON对象');
  return value as Record<string, unknown>;
}
function text(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value.trim() || value.includes('\0'))
    throw new Error(`${label}需要非空文本`);
  return value;
}
function contained(root: string, ref: string): string {
  if (
    path.isAbsolute(ref) ||
    ref.includes('\\') ||
    ref.split('/').some((p) => !p || p === '.' || p === '..')
  )
    throw new Error('安装目标必须是项目内相对目录');
  let cursor = root;
  for (const piece of ref.split('/')) {
    cursor = path.join(cursor, piece);
    if (existsSync(cursor) && lstatSync(cursor).isSymbolicLink())
      throw new Error('安装路径不能经过符号链接或junction');
  }
  return cursor;
}
function files(root: string): Record<string, string> {
  const result: Record<string, string> = {};
  const visit = (dir: string, prefix = '') => {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name, 'en'),
    )) {
      const ref = prefix + entry.name;
      const target = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) throw new Error('工件不能包含符号链接');
      if (entry.isDirectory()) visit(target, ref + '/');
      else if (entry.isFile()) result[ref] = readFileSync(target).toString('base64');
      else throw new Error('工件需要普通文件');
    }
  };
  visit(root);
  return result;
}
function value<T>(run: Readonly<WorkflowRun>, step: string): T {
  if (!run.outputs[step]) throw new Error(`缺少${step}结果`);
  return run.outputs[step].value as T;
}
type Prepared = {
  installTarget: string;
  plan: WorkflowApplicationPlan;
  planHash: string;
  summary: string;
  failurePaths: string[];
  limitations: string[];
  steps: Array<{ id: string; work: string; skills: string[]; output: unknown }>;
  evaluation: ApplicationEvalSettings;
};
type Package = { file: string; contentHash: string; compositionHash: string };
type Preview = {
  target: string;
  packageHash: string;
  planHash: string;
  files: string[];
  noFilesWritten: true;
  evaluation: unknown;
  distribution: ApplicationInstallPreview;
};

function requireAuthoredDocuments(proposal: unknown): void {
  const supplied = object(proposal).documents;
  if (!supplied || typeof supplied !== 'object' || Array.isArray(supplied))
    reject(
      '创作方案需要 documents 中的完整 SKILL.md 与业务 Rule；在 analyze 补齐正文，已有方案请选择 revise',
    );
  const documents = supplied as Record<string, unknown>;
  for (const ref of ['SKILL.md', 'rules/workflow-guard.md'])
    if (typeof documents[ref] !== 'string' || !documents[ref].trim())
      reject(`创作方案缺少 Agent 编写的 ${ref} 正文；在 analyze 补齐，已有方案请选择 revise`);
}

function assertPlan(run: Readonly<WorkflowRun>): Prepared {
  const prepared = value<Prepared>(run, 'prepare');
  requireAuthoredDocuments(prepared.plan);
  if (hashRuntimeValue(prepared.plan) !== prepared.planHash) reject('方案发生变化');
  for (const skill of prepared.plan.manifest.skills) {
    if (applicationFilesHash(files(skill.root)) !== skill.contentHash)
      reject(`Skill依赖发生变化：${skill.id}`);
  }
  return prepared;
}
function requireArtifactPlan(plan: WorkflowApplicationPlan, requireWorkflowTests = false): void {
  if (!plan.manifest.artifactContracts)
    throw new Error(
      '新创作需要 manifest.artifactContracts，逐阶段声明必需产物或 noArtifactsReason',
    );
  for (const workflow of plan.workflows)
    for (const [stepId, step] of Object.entries(workflow.steps)) {
      const owned =
        plan.manifest.base === 'standalone' ||
        plan.manifest.bindings.some(
          (b) => b.usage === 'action' && b.workflowId === workflow.id && b.stepId === stepId,
        );
      if (
        owned &&
        ['invoke_skill', 'call_tool', 'handoff', 'child_workflow'].includes(step.type) &&
        !plan.manifest.artifactContracts.some(
          (c) => c.workflowId === workflow.id && c.stepId === stepId,
        )
      )
        throw new Error(`阶段缺少必需产物或无产物原因：${workflow.id}/${stepId}`);
    }
  assertArtifactVerificationCases(plan);
  assertWorkflowVerificationCases(plan, requireWorkflowTests);
}
function assertPackage(run: Readonly<WorkflowRun>): Package {
  const compiled = value<Package>(run, 'compile');
  if (
    compiled.compositionHash !== assertPlan(run).planHash ||
    applicationFilesHash(files(path.dirname(compiled.file))) !== compiled.contentHash
  )
    reject('编译产物发生变化');
  return compiled;
}
function assertPreview(root: string, run: Readonly<WorkflowRun>): Preview {
  assertArtifactVerification(run);
  const preview = value<Preview>(run, 'preview');
  const compiled = assertPackage(run);
  if (
    preview.packageHash !== compiled.contentHash ||
    preview.target !== assertPlan(run).installTarget
  )
    reject('安装目标或文件变化');
  if (existsSync(contained(root, preview.target))) reject('安装目标出现冲突或变化');
  if (hashRuntimeValue(preview.evaluation) !== hashRuntimeValue(evaluationSummary(run)))
    reject('安装预览绑定的 Eval 结果发生变化');
  return preview;
}
function assertArtifactVerification(run: Readonly<WorkflowRun>): void {
  if (object(run.input).artifactContractsVersion !== 1) return;
  const evidence = object(object(value<RuntimeValue>(run, 'verify')).artifactVerification);
  const { plan } = assertPlan(run);
  if (
    evidence.schema !== 'comet.workflow.artifact-verification.v1' ||
    evidence.packageHash !== assertPackage(run).contentHash ||
    evidence.contractsHash !== hashRuntimeValue(plan.manifest.artifactContracts ?? [])
  )
    reject('安装前需要当前固定包的阶段产物本地验收');
  const workflowTests = plan.workflowTests ?? [];
  if (!matchesWorkflowVerification(workflowTests, evidence))
    reject('安装前需要当前方案的完整流程验收');
}

function distributionOptions(root: string, run: Readonly<WorkflowRun>) {
  return {
    file: assertPackage(run).file,
    projectRoot: root,
    scope: 'project' as const,
    host: text(object(run.input).host, '宿主') as 'codex' | 'claude-code',
  };
}

async function assertDistributionPreview(root: string, run: Readonly<WorkflowRun>) {
  const preview = assertPreview(root, run);
  const current = await previewWorkflowApplicationInstall(distributionOptions(root, run));
  if (!preview.distribution || hashRuntimeValue(current) !== hashRuntimeValue(preview.distribution))
    reject('平台入口、Rule、Hook 或安装配置发生变化');
  return preview;
}

async function assertInstalledDistribution(
  root: string,
  run: Readonly<WorkflowRun>,
  output: unknown,
) {
  const preview = value<Preview>(run, 'preview');
  const current = await previewWorkflowApplicationInstall(distributionOptions(root, run));
  const integration = object(current).hostIntegration;
  if (
    current.operation !== 'unchanged' ||
    current.contentHash !== preview.packageHash ||
    current.hostSkills.some((entry) => entry.operation !== 'unchanged') ||
    (Array.isArray(integration) &&
      integration.some((entry) => {
        const plan = object(entry);
        return (
          (Array.isArray(plan.conflicts) && plan.conflicts.length > 0) ||
          !Array.isArray(plan.files) ||
          plan.files.some((file) => object(file).operation !== 'unchanged')
        );
      }))
  )
    reject('正式平台安装结果无法核对；保留原安装现场');
  const delivered = object(object(output).installation);
  for (const key of ['id', 'version', 'contentHash', 'packageRef'] as const)
    if (!current.previous || delivered[key] !== current.previous[key])
      reject('安装回报与实际固定版本不匹配');
}

function assertSeparateExport(
  root: string,
  target: string,
  distribution: ApplicationInstallPreview,
) {
  const destination = contained(root, target);
  for (const managed of [
    distribution.target,
    ...distribution.hostSkills.map((entry) => entry.root),
  ]) {
    const overlaps = (outer: string, inner: string) => {
      const relative = path.relative(outer, inner);
      return (
        relative === '' ||
        (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative))
      );
    };
    if (overlaps(destination, managed) || overlaps(managed, destination))
      throw new Error(
        '导出目标与正式应用安装目录重叠；选择独立的项目内导出目录，例如 exports/<应用名>',
      );
  }
}

function evaluationSummary(run: Readonly<WorkflowRun>): unknown {
  const selection = run.waits.filter((wait) => wait.stepId === 'confirm-eval').at(-1);
  if (selection?.decision?.choice === 'skip')
    return {
      status: 'skipped',
      confirmationHash: selection.proposalHash,
      applicationHash: assertPackage(run).contentHash,
    };
  const current = run.outputs['eval-preview']?.value as unknown as
    ApplicationEvalPreview | undefined;
  const outcome = run.outputs.evaluate?.value as unknown as ApplicationEvalResult | undefined;
  if (!current || !outcome || outcome.confirmationHash !== current.confirmationHash) return null;
  const reportRoot = path.resolve(
    path.dirname((run.outputs.compile.value as unknown as Package).file),
    '../../../eval/runs',
    outcome.experimentId,
  );
  if (
    hashRuntimeValue(
      JSON.parse(readFileSync(path.join(reportRoot, 'application-result.json'), 'utf8')),
    ) !== hashRuntimeValue(outcome)
  )
    reject('原 Eval 报告发生变化');
  if (
    outcome.taskSet &&
    `sha256:${createHash('sha256').update(readFileSync(outcome.taskSet.manifestPath)).digest('hex')}` !==
      outcome.taskSet.manifestHash
  )
    reject('原固定用例发生变化');
  if (
    outcome.taskSet?.sourceRoot &&
    applicationFilesHash(files(outcome.taskSet.sourceRoot)) !== outcome.taskSet.sourceSnapshotHash
  )
    reject('原用例输入快照发生变化');
  const review = run.waits.filter((wait) => wait.stepId === 'review-eval').at(-1);
  return { ...outcome, ...(review?.decision?.choice === 'skip' ? { skipped: true } : {}) };
}

function evaluationOptions(root: string, run: Readonly<WorkflowRun>) {
  const compiled = assertPackage(run);
  const settings = assertPlan(run).evaluation;
  const previous = run.outputs.evaluate?.value as unknown as ApplicationEvalResult | undefined;
  return {
    file: compiled.file,
    projectRoot: root,
    goal: String(object(run.input).goal),
    settings,
    ...(previous?.taskSet ? { reuseTaskSet: previous.taskSet } : {}),
    ...(previous?.status === 'incomplete' ? { previousExperimentId: previous.experimentId } : {}),
  };
}

function evaluationRequest(root: string, run: Readonly<WorkflowRun>) {
  const action = run.actions.filter((action) => action.stepId === 'evaluate').at(-1)!;
  const preview = value<ApplicationEvalPreview>(run, 'eval-preview');
  return {
    ...evaluationOptions(root, run),
    reuseTaskSet: preview.taskSet,
    ...((run.outputs.evaluate?.value as unknown as ApplicationEvalResult | undefined)?.status ===
    'incomplete'
      ? {
          previousExperimentId: (run.outputs.evaluate.value as unknown as ApplicationEvalResult)
            .experimentId,
        }
      : {}),
    confirmationHash: preview.confirmationHash,
    experimentId: `creator-eval-${hashRuntimeValue([run.runId, action.id])}`,
  };
}

/** SDK持有创作进度；宿主只负责自然语言分析和真实Skill调查，机器步骤由固定执行器完成。 */
export function createCreatorRuntime(projectRoot: string): WorkflowRuntime {
  const root = path.resolve(projectRoot);
  const initialRuntimeRoot = resolveWorkspaceRuntimeRootSync(root);
  const staging = contained(root, '.comet/creator/packages');
  const work = (execute: (run: Readonly<WorkflowRun>) => Promise<unknown>) =>
    defineRuntimeHandler({
      type: 'call_tool',
      parseInput: (v) => v,
      execute: async (_, { run, action }) => {
        try {
          return { status: 'succeeded', output: (await execute(run!)) as RuntimeValue };
        } catch (error) {
          if (
            action.stepId !== 'preview' &&
            !(action.stepId === 'verify' && ['4', '5', '6'].includes(run?.workflow.version ?? ''))
          )
            throw error;
          return {
            status: 'failed',
            summary:
              action.stepId === 'verify'
                ? '阶段产物验收未通过，保留方案与拒绝原因后修订或重试。'
                : '安装预览未通过，未写入导出或平台安装目标。',
            output: {
              reason: error instanceof Error ? error.message : String(error),
              noFilesWritten: true,
            },
          };
        }
      },
    });
  const handlers = {
    'creator.prepare': work(async (run) => {
      const analysis = object(value(run, 'analyze'));
      requireAuthoredDocuments(analysis.proposal);
      const plan = await prepareWorkflowApplicationPlan({
        proposal: analysis.proposal as WorkflowApplicationProposal,
        projectRoot: root,
        packageRoot: staging,
      });
      requireAuthoredDocuments(plan);
      if (object(run.input).artifactContractsVersion === 1)
        requireArtifactPlan(plan, object(run.input).workflowTestsVersion === 1);
      for (const skill of plan.manifest.skills)
        if (!path.isAbsolute(skill.root)) throw new Error('创作方案的Skill目录需要绝对路径');
      return {
        installTarget: text(analysis.installTarget ?? object(run.input).installTarget, '安装目标'),
        plan,
        planHash: hashRuntimeValue(plan),
        summary: analysis.summary,
        failurePaths: analysis.failurePaths,
        limitations: analysis.limitations,
        steps: plan.workflows.flatMap((w) =>
          Object.entries(w.steps).map(([id, s]) => ({
            id: `${w.id}/${id}`,
            title:
              plan.presentation?.steps?.find(
                (step) => step.workflowId === w.id && step.stepId === id,
              )?.title ?? id,
            phase:
              plan.presentation?.steps?.find(
                (step) => step.workflowId === w.id && step.stepId === id,
              )?.phase ?? null,
            work: s.type,
            observation:
              s.type === 'child_workflow'
                ? '进入 SDK 子流程查看各步骤；子流程中未拆分的调用仍按一次动作观察。'
                : s.type === 'invoke_skill' || s.type === 'handoff' || s.type === 'call_tool'
                  ? '观察本次调用与实际结果；内部过程需要声明为步骤或子流程才能分别展示。'
                  : '观察 SDK 保存的等待与决定。',
            skills: plan.manifest.bindings
              .filter((b) => b.workflowId === w.id && b.stepId === id)
              .map((b) => b.skillId),
            output: s.outputSchema ?? null,
            artifactContract:
              plan.manifest.artifactContracts?.find(
                (c) => c.workflowId === w.id && c.stepId === id,
              ) ?? null,
          })),
        ),
        evaluation: normalizeApplicationEvalSettings(
          (analysis.evaluation ??
            object(run.input).evaluation ?? {
              agent: object(run.input).host,
            }) as ApplicationEvalSettings,
        ),
      };
    }),
    'creator.compile': work(async (run) => {
      const prepared = assertPlan(run);
      await fs.mkdir(staging, { recursive: true });
      const target = path.join(staging, hashRuntimeValue([run.runId, prepared.planHash]));
      // 中断后核对已完成的同一编译，保留目录；未知结果不能盲目覆盖或再次装配。
      if (existsSync(target)) {
        const installation = JSON.parse(
          readFileSync(path.join(target, 'installation.json'), 'utf8'),
        );
        if (installation.recovery.compositionHash !== prepared.planHash) reject('原编译现场不匹配');
        if (
          applicationFilesHash(files(target)) !==
          (await hashWorkflowApplicationPlanContent(prepared.plan))
        )
          reject('原编译字节与当前方案不匹配');
        await loadWorkflowApplication({
          file: path.join(target, 'application.json'),
          projectRoot: root,
        });
        return {
          file: path.join(target, 'application.json'),
          compositionHash: prepared.planHash,
          contentHash: applicationFilesHash(files(target)),
        };
      }
      return compileWorkflowApplication({
        plan: prepared.plan,
        confirmationHash: prepared.planHash,
        projectRoot: root,
        packageRoot: target,
      });
    }),
    'creator.verify': work(async (run) => {
      const compiled = assertPackage(run);
      const loaded = await loadWorkflowApplication({ file: compiled.file, projectRoot: root });
      const artifactVerification =
        object(run.input).artifactContractsVersion === 1
          ? await verifyWorkflowApplicationArtifactContracts({
              file: compiled.file,
              plan: assertPlan(run).plan,
              packageHash: compiled.contentHash,
            })
          : undefined;
      return {
        packageHash: compiled.contentHash,
        definitionHashes: loaded.implementation.workflows.map((w) => hashRuntimeValue(w)),
        checks: [
          '实际应用加载',
          '固定Skill与资源摘要',
          '已确认的有效流程及执行绑定',
          ...(artifactVerification ? ['隔离阶段产物正常与异常样例'] : []),
          ...(artifactVerification?.workflowChecks?.length ? ['隔离完整流程及父子衔接样例'] : []),
        ],
        notRun: ['本步骤不替代真实宿主、模型和完整业务验收'],
        ...(artifactVerification ? { artifactVerification } : {}),
      };
    }),
    'creator.eval-preview': work(async (run) => {
      assertArtifactVerification(run);
      return previewWorkflowApplicationEval(evaluationOptions(root, run));
    }),
    'creator.evaluate': work(async (run) =>
      runWorkflowApplicationEval(evaluationRequest(root, run)),
    ),
    'creator.preview': work(async (run) => {
      assertArtifactVerification(run);
      const compiled = assertPackage(run);
      const target = assertPlan(run).installTarget;
      const destination = contained(root, target);
      if (existsSync(destination)) reject('安装目标存在冲突');
      const distribution = await previewWorkflowApplicationInstall(distributionOptions(root, run));
      assertSeparateExport(root, target, distribution);
      return {
        target,
        packageHash: compiled.contentHash,
        planHash: compiled.compositionHash,
        files: Object.keys(files(path.dirname(compiled.file))),
        noFilesWritten: true,
        evaluation: evaluationSummary(run),
        distribution,
      };
    }),
    'creator.install': work(async (run) => {
      const preview = value<Preview>(run, 'preview');
      const compiled = assertPackage(run);
      const destination = contained(root, preview.target);
      // 导出与平台安装共享一次当前预览批准；结果未知时保留两处现场，由恢复核对。
      await assertDistributionPreview(root, run);
      await exportWorkflowApplication({ file: compiled.file, projectRoot: root, destination });
      const installation = await installWorkflowApplication({
        ...distributionOptions(root, run),
        confirmationHash: preview.distribution.confirmationHash,
      });
      return {
        target: preview.target,
        contentHash: preview.packageHash,
        installation,
        recovered: false,
      };
    }),
    'creator.stop': work(async () => ({
      stopped: true,
      message: '保留创作与工件；用户已拒绝当前决定。',
    })),
  };
  const store = async () => {
    const assertCurrentRoot = (current: string) => {
      if (current !== initialRuntimeRoot)
        throw new RuntimeProtocolError(
          'WORKFLOW_CHANGED',
          '工作区身份已改变，请重新创建 Creator Runtime',
        );
    };
    assertCurrentRoot(resolveWorkspaceRuntimeRootSync(root));
    const current = await resolveWorkspaceRuntimeRoot(root);
    assertCurrentRoot(current);
    return createFileRuntimeStore<WorkflowRun>({
      rootDir: path.join(current, 'creator'),
    });
  };
  const persistent: RuntimeStore<WorkflowRun> = {
    read: async (runId) => (await store()).read(runId),
    compareAndSwap: async (runId, revision, next) =>
      (await store()).compareAndSwap(runId, revision, next),
    restoreCheckpoint: async (runId, revision, checkpoint) =>
      (await store()).restoreCheckpoint!(runId, revision, checkpoint),
  };
  const runtimeOptions: CreateRuntimeOptions = {
    store: persistent,
    workflows: [
      {
        id: 'comet-creator',
        version: '3',
        entry: 'analyze',
        maxTransitions: 64,
        initialState: {},
        stateSchema: { type: 'object', additionalProperties: false },
        transitionHandler: { id: 'creator-decisions', version: '1' },
        steps: {
          analyze: {
            type: 'handoff',
            ref: 'creator-analysis',
            requiredCapabilities: ['skill-load', 'handoff'],
            retry: 'manual',
            validator: { id: 'creator-analysis', version: '1' },
            outputSchema: {
              type: 'object',
              additionalProperties: false,
              required: ['proposal', 'summary', 'failurePaths', 'limitations'],
              properties: {
                proposal: { type: 'object' },
                summary: { type: 'string', minLength: 1 },
                failurePaths: {
                  type: 'array',
                  minItems: 1,
                  items: { type: 'string', minLength: 1 },
                },
                limitations: {
                  type: 'array',
                  minItems: 1,
                  items: { type: 'string', minLength: 1 },
                },
                installTarget: { type: 'string', minLength: 1 },
                evaluation: { type: 'object' },
              },
            },
          },
          prepare: { type: 'call_tool', ref: 'creator.prepare' },
          'confirm-plan': {
            type: 'ask_user',
            proposalFrom: 'prepare',
            choices: ['approved', 'revise', 'rejected'],
          },
          compile: { type: 'call_tool', ref: 'creator.compile', retry: 'reconcile' },
          verify: { type: 'call_tool', ref: 'creator.verify' },
          'eval-preview': { type: 'call_tool' as const, ref: 'creator.eval-preview' },
          'confirm-eval': {
            type: 'ask_user' as const,
            proposalFrom: 'eval-preview',
            choices: ['evaluate', 'skip', 'revise'],
          },
          evaluate: {
            type: 'call_tool' as const,
            ref: 'creator.evaluate',
            retry: 'reconcile' as const,
          },
          'review-eval': {
            type: 'ask_user' as const,
            proposalFrom: 'evaluate',
            choices: ['retry', 'revise', 'skip'],
          },
          preview: { type: 'call_tool', ref: 'creator.preview' },
          'review-install': {
            type: 'ask_user' as const,
            proposalFrom: 'preview',
            choices: ['retry', 'revise', 'rejected'],
          },
          'confirm-install': {
            type: 'ask_user',
            proposalFrom: 'preview',
            choices: ['approved', 'revise', 'rejected'],
          },
          install: { type: 'call_tool', ref: 'creator.install', retry: 'reconcile' },
          stop: { type: 'call_tool', ref: 'creator.stop' },
        },
        transitions: [
          { from: 'analyze', to: 'prepare' },
          { from: 'prepare', to: 'confirm-plan' },
          { from: 'confirm-plan', to: 'compile', on: 'approved' },
          { from: 'confirm-plan', to: 'analyze', on: 'revise' },
          { from: 'confirm-plan', to: 'stop', on: 'rejected' },
          { from: 'compile', to: 'verify' },
          { from: 'verify', to: 'eval-preview' },
          { from: 'eval-preview', to: 'confirm-eval' },
          { from: 'confirm-eval', to: 'evaluate', on: 'evaluate' },
          { from: 'confirm-eval', to: 'preview', on: 'skip' },
          { from: 'confirm-eval', to: 'analyze', on: 'revise' },
          { from: 'evaluate', to: 'preview' },
          { from: 'evaluate', to: 'review-eval' },
          { from: 'review-eval', to: 'evaluate', on: 'retry' },
          { from: 'review-eval', to: 'analyze', on: 'revise' },
          { from: 'review-eval', to: 'preview', on: 'skip' },
          { from: 'preview', to: 'confirm-install' },
          { from: 'preview', to: 'review-install', on: 'failed' },
          { from: 'review-install', to: 'preview', on: 'retry' },
          { from: 'review-install', to: 'analyze', on: 'revise' },
          { from: 'review-install', to: 'stop', on: 'rejected' },
          { from: 'confirm-install', to: 'install', on: 'approved' },
          { from: 'confirm-install', to: 'analyze', on: 'revise' },
          { from: 'confirm-install', to: 'stop', on: 'rejected' },
        ],
      },
    ],
    executors: [createRuntimeExecutor({ id: 'creator-local', handlers })],
    validators: [
      {
        id: 'creator-analysis',
        version: '1',
        async validate({ outcome, run }) {
          try {
            const input = object(run.input);
            text(input.goal, '自然语言目标');
            contained(root, text(input.installTarget, '安装目标'));
            if (!['codex', 'claude-code'].includes(text(input.host, '宿主')))
              throw new Error('仅支持Codex和Claude Code适配');
            const analysis = object(outcome.output);
            requireAuthoredDocuments(analysis.proposal);
            const plan = await prepareWorkflowApplicationPlan({
              proposal: analysis.proposal as WorkflowApplicationProposal,
              packageRoot: staging,
              projectRoot: root,
            });
            if (input.artifactContractsVersion === 1)
              requireArtifactPlan(plan, input.workflowTestsVersion === 1);
            return { accepted: true };
          } catch (error) {
            return { accepted: false, reason: (error as Error).message };
          }
        },
      },
    ],
    transitionHandlers: [
      {
        id: 'creator-decisions',
        version: '1',
        apply({ run, event }) {
          if (event.kind === 'wait-resolved') {
            if (event.stepId === 'review-install')
              return {
                state: {},
                next: [
                  event.choice === 'retry'
                    ? 'preview'
                    : event.choice === 'revise'
                      ? 'analyze'
                      : 'stop',
                ],
              };
            if (event.stepId === 'confirm-eval') {
              assertPackage(run);
              assertPlan(run);
              return {
                state: {},
                next: [
                  event.choice === 'evaluate'
                    ? 'evaluate'
                    : event.choice === 'skip'
                      ? 'preview'
                      : 'analyze',
                ],
              };
            }
            if (event.stepId === 'review-eval') {
              assertPackage(run);
              return {
                state: {},
                next: [
                  event.choice === 'retry'
                    ? 'evaluate'
                    : event.choice === 'skip'
                      ? 'preview'
                      : 'analyze',
                ],
              };
            }
            if (event.choice === 'approved') {
              if (event.stepId === 'confirm-plan') assertPlan(run);
              else assertPreview(root, run);
            }
            return {
              state: {},
              next: [
                event.choice === 'rejected'
                  ? 'stop'
                  : event.choice === 'revise'
                    ? 'analyze'
                    : event.stepId === 'confirm-plan'
                      ? 'compile'
                      : 'install',
              ],
            };
          }
          if (event.kind === 'action-outcome') {
            if (event.stepId === 'preview' && event.outcome.status === 'failed')
              return { state: {}, next: ['review-install'] };
            if (event.stepId === 'evaluate')
              return {
                state: {},
                next:
                  event.outcome.status === 'succeeded'
                    ? [object(event.outcome.output).status === 'passed' ? 'preview' : 'review-eval']
                    : [],
              };
            const successor: Record<string, string> = {
              analyze: 'prepare',
              prepare: 'confirm-plan',
              compile: 'verify',
              verify: 'eval-preview',
              'eval-preview': 'confirm-eval',
              preview: 'confirm-install',
            };
            return {
              state: {},
              next:
                event.outcome.status === 'succeeded' && successor[event.stepId]
                  ? [successor[event.stepId]]
                  : [],
            };
          }
          throw new Error('Creator不支持此事件');
        },
      },
    ],
    async validateOutcome({ action, outcome, run }) {
      if (outcome.status !== 'succeeded' || action.stepId === 'analyze') return { accepted: true };
      try {
        if (['prepare', 'verify', 'preview', 'eval-preview'].includes(action.stepId)) {
          const handler = handlers[action.ref as keyof typeof handlers];
          const expected = await handler.execute(action, undefined, run);
          if (hashRuntimeValue(expected.output) !== hashRuntimeValue(outcome.output))
            reject('回报不能代替当前实际方案、验证或安装预览');
        }
        if (action.stepId === 'evaluate') {
          const prepared = await prepareWorkflowApplicationEval(evaluationRequest(root, run));
          const actual = await readWorkflowApplicationEvalResult(prepared);
          if (!actual || hashRuntimeValue(actual) !== hashRuntimeValue(outcome.output))
            reject('Eval 回报必须来自当前应用的实际固定实验报告');
        }
        if (action.stepId === 'compile') {
          const output = outcome.output as unknown as Package;
          const expectedFile = path.join(
            staging,
            hashRuntimeValue([run.runId, assertPlan(run).planHash]),
            'application.json',
          );
          if (output.file !== expectedFile) reject('编译结果不属于当前创作');
          if (
            output.contentHash !== (await hashWorkflowApplicationPlanContent(assertPlan(run).plan))
          )
            reject('编译字节与已确认实现不匹配');
          const loaded = await loadWorkflowApplication({ file: output.file, projectRoot: root });
          if (
            hashRuntimeValue(loaded.implementation.workflows) !==
            hashRuntimeValue(assertPlan(run).plan.workflows)
          )
            reject('实际流程与当前方案不匹配');
          if (
            output.compositionHash !== assertPlan(run).planHash ||
            applicationFilesHash(files(path.dirname(output.file))) !== output.contentHash
          )
            reject('编译结果不匹配实际文件');
        }
        if (
          action.stepId === 'verify' &&
          object(outcome.output).packageHash !== assertPackage(run).contentHash
        )
          reject('验证结果绑定了错误产物');
        if (action.stepId === 'install') {
          const preview = value<Preview>(run, 'preview');
          if (
            applicationFilesHash(files(contained(root, preview.target))) !== preview.packageHash ||
            object(outcome.output).contentHash !== preview.packageHash
          )
            reject('安装结果不匹配实际文件');
          await assertInstalledDistribution(root, run, outcome.output);
        }
        return { accepted: true };
      } catch (error) {
        return { accepted: false, reason: (error as Error).message };
      }
    },
    async validateRecovery({ action, outcome, run }) {
      try {
        const output = object(outcome.output);
        if (action.stepId === 'compile') {
          const prepared = assertPlan(run);
          const file = text(output.file, '编译文件');
          if (
            output.compositionHash !== prepared.planHash ||
            applicationFilesHash(files(path.dirname(file))) !== output.contentHash
          )
            reject('原编译结果无法核对');
          await loadWorkflowApplication({ file, projectRoot: root });
        } else if (action.stepId === 'evaluate') {
          const prepared = await prepareWorkflowApplicationEval(evaluationRequest(root, run));
          const actual = await readWorkflowApplicationEvalResult(prepared);
          if (!actual || hashRuntimeValue(actual) !== hashRuntimeValue(outcome.output))
            reject('原评估没有可核对的完成报告；核对运行进程与原现场');
        } else if (action.stepId === 'install') {
          const preview = value<Preview>(run, 'preview');
          if (applicationFilesHash(files(contained(root, preview.target))) !== preview.packageHash)
            reject('原安装结果无法核对');
          await assertInstalledDistribution(root, run, outcome.output);
        } else reject('此动作没有外部结果核对能力');
        return { accepted: true };
      } catch (error) {
        return { accepted: false, reason: (error as Error).message };
      }
    },
  };
  const legacy = runtimeOptions.workflows![0];
  const current = structuredClone(legacy);
  current.version = '4';
  current.transitionHandler = { id: 'creator-decisions', version: '2' };
  current.steps.verify = { ...current.steps.verify, retry: 'idempotent' };
  current.steps['review-verification'] = {
    type: 'ask_user',
    proposalFrom: 'verify',
    choices: ['retry', 'revise', 'rejected'],
  };
  current.transitions = [
    ...(current.transitions ?? []),
    { from: 'verify', to: 'review-verification', on: 'failed' },
    { from: 'review-verification', to: 'verify', on: 'retry' },
    { from: 'review-verification', to: 'analyze', on: 'revise' },
    { from: 'review-verification', to: 'stop', on: 'rejected' },
  ];
  const legacyRouter = runtimeOptions.transitionHandlers![0];
  const workflowTested = structuredClone(current);
  workflowTested.version = '5';
  const reconfirmedEval = structuredClone(workflowTested);
  reconfirmedEval.version = '6';
  reconfirmedEval.transitionHandler = { id: 'creator-decisions', version: '3' };
  reconfirmedEval.transitions = reconfirmedEval.transitions?.map((transition) =>
    transition.from === 'review-eval' && transition.on === 'retry'
      ? { ...transition, to: 'eval-preview' }
      : transition,
  );
  runtimeOptions.workflows = [legacy, current, workflowTested, reconfirmedEval];
  runtimeOptions.transitionHandlers = [
    legacyRouter,
    {
      id: 'creator-decisions',
      version: '2',
      apply(input) {
        const { event } = input;
        if (
          event.kind === 'action-outcome' &&
          event.stepId === 'verify' &&
          event.outcome.status === 'failed'
        )
          return { state: {}, next: ['review-verification'] };
        if (event.kind === 'wait-resolved' && event.stepId === 'review-verification')
          return {
            state: {},
            next: [
              event.choice === 'retry' ? 'verify' : event.choice === 'revise' ? 'analyze' : 'stop',
            ],
          };
        return legacyRouter.apply(input);
      },
    },
  ];
  const verificationRouter = runtimeOptions.transitionHandlers[1];
  runtimeOptions.transitionHandlers = [
    ...runtimeOptions.transitionHandlers,
    {
      id: 'creator-decisions',
      version: '3',
      apply(input) {
        if (
          input.event.kind === 'wait-resolved' &&
          input.event.stepId === 'review-eval' &&
          input.event.choice === 'retry'
        ) {
          assertPackage(input.run);
          return { state: {}, next: ['eval-preview'] };
        }
        return verificationRouter.apply(input);
      },
    },
  ];
  const runtime = createRuntime(runtimeOptions);
  return {
    ...runtime,
    async resolveWait(command) {
      const run = await runtime.inspect(command.runId);
      const wait = run.waits.find((entry) => entry.id === command.waitId);
      if (
        run.workflow.version !== '6' &&
        wait?.stepId === 'review-eval' &&
        command.choice === 'retry' &&
        object(run.outputs.evaluate?.value).status === 'incomplete'
      )
        throw new Error(
          '此预发布 Creator Run 使用旧版评估重试定义；保留原 Run、评估报告与固定用例，使用 comet creator start 创建 v6 Run 后重新确认评估，不修改旧 Run 摘要',
        );
      if (wait?.stepId === 'confirm-install' && command.choice === 'approved')
        await assertDistributionPreview(root, run);
      return runtime.resolveWait(command);
    },
    start(command) {
      if (!['3', '4', '5', '6'].includes(command.workflow.version))
        throw new Error('当前 Creator 只支持新创作定义；保留旧 Run 与工件，重新创建创作');
      const input = object(command.input);
      text(input.goal, '自然语言目标');
      if (input.evaluation !== undefined)
        normalizeApplicationEvalSettings(input.evaluation as ApplicationEvalSettings);
      contained(root, text(input.installTarget, '安装目标'));
      if (!['codex', 'claude-code'].includes(text(input.host, '宿主')))
        throw new Error(
          '当前创作仅支持Codex和Claude Code宿主适配；保留原输入，选择支持的宿主后继续',
        );
      return runtime.start({
        ...command,
        input: {
          ...input,
          presentationRequirements: {
            field: 'proposal.presentation',
            instruction:
              '为应用填写 title、description，并在 steps 中按 workflowId、stepId 填写面向用户的 title、phase 和必要的 description。需要展示的结果用 outputFields 的 path、label 声明，路径从该步骤实际 output 读取。需要逐阶段观察的 Skill 应拆为显式步骤或 SDK 子流程；未拆分的内部过程在 limitations 中说明。业务正文按实际步骤说明工作、输入和结果；编译器会生成 Agent 内的启动和恢复入口，用户正常调用 Skill 即可，不要求在 Dashboard 启动或手动回报进度，也不另存推进状态。展示信息不改变执行状态或批准规则。',
          },
          ...(['4', '5', '6'].includes(command.workflow.version)
            ? { artifactContractsVersion: 1 }
            : {}),
          ...(['5', '6'].includes(command.workflow.version) ? { workflowTestsVersion: 1 } : {}),
        },
      });
    },
  };
}

export function creatorSummary(run: WorkflowRun) {
  const prepared = run.outputs.prepare?.value as unknown as Prepared | undefined;
  const documents = prepared ? object(prepared.plan).documents : undefined;
  return {
    runId: run.runId,
    revision: run.revision,
    status: run.status,
    goal: object(run.input).goal,
    actions: run.actions.filter((a) => ['pending', 'running', 'unknown'].includes(a.status)),
    waits: run.waits.filter((w) => w.status === 'pending'),
    plan: run.outputs.prepare?.value ?? null,
    planDiff: compareCreatorPlans(run),
    documents:
      documents && typeof documents === 'object' && !Array.isArray(documents)
        ? Object.fromEntries(
            Object.entries(documents).map(([ref, content]) => [
              ref,
              { content, contentHash: hashRuntimeValue(content) },
            ]),
          )
        : null,
    installationPreview: run.outputs.preview?.value ?? null,
    verification: run.outputs.verify?.value ?? null,
    evaluationPreview: run.outputs['eval-preview']?.value ?? null,
    evaluation: evaluationSummary(run),
    delivered: run.outputs.install?.value ?? null,
    hostEvidence: '本地SDK与应用校验不能代替真实宿主和模型验收。',
  };
}

/** 目录只用于发现Run身份；返回状态仍由SDK校验完整版本历史。 */
export async function listCreatorRuns(projectRoot: string) {
  const root = path.join(await resolveWorkspaceRuntimeRoot(projectRoot), 'creator');
  if (!existsSync(root)) return [];
  const runtime = createCreatorRuntime(projectRoot);
  const summaries: ReturnType<typeof creatorSummary>[] = [];
  for (const entry of await fs.readdir(root, { withFileTypes: true })) {
    if (/^\.[a-f0-9]{64}\.[a-f0-9-]{36}\.tmp$/u.test(entry.name)) {
      if (!entry.isFile() || entry.isSymbolicLink()) throw new Error('创作存储临时文件类型无效');
      continue;
    }
    if (['.runtime-store-v2', '.runtime-store-history'].includes(entry.name)) {
      if (!entry.isDirectory() || entry.isSymbolicLink())
        throw new Error('创作存储目录含异常项目；保留现场后修正');
      continue;
    }
    if (entry.isSymbolicLink() || !/^[a-f0-9]{64}$/u.test(entry.name))
      throw new Error('创作存储目录含异常项目；保留现场后修正');
    const target = path.join(root, entry.name);
    let record: { runId?: unknown };
    if (entry.isFile()) {
      const marker = JSON.parse(await fs.readFile(target, 'utf8'));
      if (
        !['comet.runtime-store-format.v2', 'comet.runtime-store-format.v3'].includes(marker.schema)
      )
        throw new Error('创作存储格式标记无效；保留现场后修正');
      record = marker;
    } else if (entry.isDirectory()) {
      const revisions = (await fs.readdir(target))
        .filter((name) => /^[0-9]{16}\.json$/u.test(name))
        .sort();
      if (!revisions.length) continue;
      if (lstatSync(path.join(target, revisions.at(-1)!)).isSymbolicLink())
        throw new Error('创作记录不能是符号链接');
      const legacy = JSON.parse(await fs.readFile(path.join(target, revisions.at(-1)!), 'utf8'));
      record = legacy.schema === 'comet.runtime-store-checkpoint.v1' ? legacy.record : legacy;
    } else throw new Error('创作存储目录含异常项目；保留现场后修正');
    // 此处只发现身份；inspect 仍核验写入权威与所有内容 hash。
    const runId = text(record.runId, 'Run身份');
    const persisted = await createFileRuntimeStore<WorkflowRun>({ rootDir: root }).read(runId);
    if (!persisted) continue;
    summaries.push(creatorSummary(await runtime.inspect(runId)));
  }
  return summaries;
}
