import path from 'path';
import os from 'os';
import { checkbox, select } from '@inquirer/prompts';
import { platformSelectPrompt } from './platform-select-prompt.js';
import {
  projectAmbientResume,
  projectClaudeInstructions,
  type AmbientResumeMode,
} from './ambient-resume-prompt.js';
import { workflowSelectPrompt, type WorkflowSelectChoice } from './workflow-select-prompt.js';
import {
  PLATFORMS,
  getPlatformConfigDir,
  getPlatformSkillsDir,
  resolveOpenSpecMirrorPlatformIds,
  type Platform,
} from '../../platform/install/platforms.js';
import {
  resolvePlatformTarget,
  type PlatformTargetResolution,
} from '../../platform/install/platform-targets.js';
import {
  detectPlatforms,
  hasSkills,
  getBaseDir,
  type InstallScope,
} from '../../platform/install/detect.js';
import {
  readProjectRegistry,
  upsertProjectInstallation,
} from '../../platform/install/project-registry.js';
import type { InstallMode } from '../../platform/install/types.js';
import {
  assertBundledAssetsComplete,
  copyCometSkillsForPlatform,
  copyCometRulesForPlatform,
  createWorkingDirs,
  prepareNativeSkillInstallTarget,
  inspectZcodeProjectConfigPath,
  preflightZcodeProjectSkillSymlinkRuntime,
  type HookInstallResult,
} from '../../domains/skill/platform-install.js';
import { preflightProjectHookRuntime } from '../../domains/skill/project-hook-projection.js';
import {
  reconcileCometHooksForPlatform,
  reconcileProjectCometHooksForPlatform,
} from '../../domains/skill/hook-lifecycle.js';
import { syncCometProjectInstructions } from '../../domains/skill/project-instructions.js';
import { LANGUAGES, type LanguageConfig } from '../../domains/skill/languages.js';
import { resolveInitWorkflow } from '../../domains/comet-entry/init-workflow.js';
import type { CometWorkflow, InitWorkflowSelection } from '../../domains/comet-entry/types.js';
import { migrateLegacyClassicSelection } from '../../domains/comet-entry/current-selection.js';
import { defaultProjectConfig } from '../../domains/comet-native/native-config.js';
import {
  ensureNativeDirectories,
  nativeProjectPaths,
} from '../../domains/comet-native/native-paths.js';
import {
  installOpenSpec,
  isCommandAvailable,
  isOpenSpecCliCompatible,
} from '../../domains/integrations/openspec.js';
import {
  assertClassicLayoutInitializationSafe,
  beginClassicLayoutInitialization,
  checkpointClassicLayoutInitialization,
  completeClassicLayoutInitialization,
  type ClassicLayoutInitializationPermit,
} from '../../domains/comet-classic/classic-layout-initialization.js';
import { classicLayoutPaths } from '../../domains/comet-classic/classic-layout.js';
import { assertClassicOpenSpecRootHealthy } from '../../domains/comet-classic/classic-openspec-root.js';
import {
  readWorkflowProjectConfigDocument,
  readWorkflowProjectConfigSnapshot,
} from '../../domains/workflow-contract/project-config-reader.js';
import { writeWorkflowProjectConfig } from '../../domains/workflow-contract/project-config-writer.js';
import { ensureCometProjectGitignore } from '../../domains/workflow-contract/project-gitignore.js';
import {
  readWorkflowGlobalConfigForLifecycle,
  writeWorkflowGlobalConfig,
} from '../../domains/workflow-contract/global-config.js';
import type {
  WorkflowClaudeInstructions,
  WorkflowGlobalConfig,
  WorkflowProjectConfig,
} from '../../domains/workflow-contract/types.js';
import { installSuperpowersForPlatforms } from '../../domains/integrations/superpowers.js';
import {
  hasCodegraphProjectIndex,
  initializeCodegraphProject,
  inspectCodegraphIntegration,
  installCodegraph,
  resolveCodegraphCommand,
} from '../../domains/integrations/codegraph.js';
import { printVersionInfo } from '../../platform/version/version.js';
import { printCometBanner } from '../cli/comet-banner.js';
import { t, type TranslationKey } from './i18n.js';
import { detectInstalledCometTargets } from './update.js';
import { throwPlatformPreflightError, type CommandExecutionResult } from './command-result.js';

type InitOptions = {
  yes?: boolean;
  skipExisting?: boolean;
  overwrite?: boolean;
  json?: boolean;
  scope?: InstallScope;
  language?: string;
  installMode?: InstallMode;
  workflow?: InitWorkflowSelection;
  artifactRoot?: string;
  platform?: string;
  customPlatform?: boolean;
  codegraph?: 'init' | 'skip';
  ambientResume?: AmbientResumeMode;
  claudeInstructions?: WorkflowClaudeInstructions;
};

function workflowChoiceNames(lang: string): Array<WorkflowSelectChoice<InitWorkflowSelection>> {
  if (lang === 'zh') {
    return [
      {
        name: 'Native（推荐）',
        short: 'Native（推荐）',
        value: 'native',
        details: [
          '面向强模型的Loop驱动流程，自带高强度澄清，不依赖外部 Skill，Agent自主ReAct选择执行时Skill',
          '适合：GLM 5.1 及以上的云端旗舰模型',
          '对比：相比 Classic，token 消耗 ↓75%，耗时 ↓47.8%',
        ],
      },
      {
        name: 'Classic',
        short: 'Classic',
        value: 'classic',
        details: [
          '面向普通模型的经典高约束Spec流程，使用 OpenSpec 与 Superpowers编排工作流',
          '适合：token 成本不敏感、私有化部署或低于 GLM 5.1 基线的模型',
          '特点：token 消耗更高，但文档更丰富',
        ],
      },
      {
        name: '两者',
        short: '两者',
        value: 'both',
        details: [
          '安装：Native 与 Classic 两套独立入口',
          '默认：/comet 使用 Native',
          '切换：也可显式进入 Classic',
        ],
      },
    ];
  }
  return [
    {
      name: 'Native (Recommended)',
      short: 'Native (Recommended)',
      value: 'native',
      details: [
        'Loop-driven workflow for strong models, with intensive clarification; no external skills; the agent autonomously uses ReAct to select skills at execution time',
        'Best for: cloud flagship models at or above GLM 5.1',
        'Compared with Classic: token usage ↓75%, time ↓47.8%',
      ],
    },
    {
      name: 'Classic',
      short: 'Classic',
      value: 'classic',
      details: [
        'Classic high-constraint Spec workflow for general-purpose models, orchestrated with OpenSpec and Superpowers',
        'Best for: token-cost-insensitive scenarios, private deployments, or models below the GLM 5.1 baseline',
        'Traits: higher token usage, with richer documentation',
      ],
    },
    {
      name: 'Both',
      short: 'Both',
      value: 'both',
      details: [
        'Install: independent Native and Classic entries',
        'Default: /comet uses Native',
        'Switch: Classic remains available explicitly',
      ],
    },
  ];
}

async function selectWorkflow(
  options: InitOptions,
  lang: string,
  suggested: InitWorkflowSelection,
): Promise<InitWorkflowSelection> {
  if (options.workflow) return options.workflow;
  if (options.yes || options.json) return suggested;
  return workflowSelectPrompt({
    message: lang === 'zh' ? '选择要初始化的 Comet 模式：' : 'Select Comet workflow(s):',
    choices: workflowChoiceNames(lang),
    default: suggested,
  });
}

function includesWorkflow(selection: InitWorkflowSelection, workflow: CometWorkflow): boolean {
  return selection === 'both' || selection === workflow;
}

type InstallStatus = 'installed' | 'skipped' | 'failed';
type ComponentAction = 'overwrite' | 'skip' | 'install' | 'reuse';
type BulkOverwriteChoice = 'overwrite-all' | 'skip-all' | 'choose';

interface PlatformResult {
  platform: Platform;
  openspec: InstallStatus;
  superpowers: InstallStatus;
  comet: InstallStatus;
  codegraph: InstallStatus;
  hook?: HookInstallResult;
  failures: InitFailureDetail[];
}

interface InitFailureDetail {
  platform: string;
  platformName: string;
  component: 'OpenSpec' | 'Superpowers' | 'Comet' | 'Rule' | 'Hook' | 'CodeGraph' | 'Finalization';
  reason: string;
}

type ComponentPlan = {
  osAction: ComponentAction;
  spAction: ComponentAction;
  cmAction: ComponentAction;
};

async function selectScope(options: InitOptions, lang: string): Promise<InstallScope> {
  if (options.scope) return options.scope;
  if (options.yes || options.json) return 'project';

  return select({
    message: t(lang, 'installScope'),
    choices: [
      { name: t(lang, 'scopeProject'), value: 'project' as const },
      { name: t(lang, 'scopeGlobal'), value: 'global' as const },
    ],
  });
}

async function selectLanguage(
  options: InitOptions,
  existingLanguage?: string,
): Promise<LanguageConfig> {
  if (options.language) {
    const language = LANGUAGES.find((l) => l.id === options.language);
    if (!language) throw new Error(`Unsupported language: ${options.language}`);
    return language;
  }
  const existing = LANGUAGES.find(
    (language) =>
      language.id === existingLanguage || language.artifactLanguage === existingLanguage,
  );
  if (existing) return existing;
  if (options.yes || options.json) return LANGUAGES[0];

  const langId = await select({
    message: t('en', 'languagePrompt'),
    choices: LANGUAGES.map((lang) => ({ name: lang.name, value: lang.id })),
  });

  return LANGUAGES.find((l) => l.id === langId) ?? LANGUAGES[0];
}

async function selectInstallMode(options: InitOptions, lang: string): Promise<InstallMode> {
  if (options.installMode) return options.installMode;
  if (options.yes || options.json) return 'copy';

  return select({
    message: t(lang, 'installMode'),
    choices: [
      { name: t(lang, 'installModeCopy'), value: 'copy' as const },
      { name: t(lang, 'installModeSymlink'), value: 'symlink' as const },
    ],
  });
}

async function selectPlatforms(
  detected: Set<string>,
  options: InitOptions,
  lang: string,
): Promise<string[]> {
  const choices = PLATFORMS.map((p) => ({
    name: `${p.name}${detected.has(p.id) ? ` (${t(lang, 'detected')})` : ''}`,
    summaryName: p.name,
    value: p.id,
    checked: detected.has(p.id),
  }));

  if (options.yes || options.json) {
    const selected = [...detected];
    return selected;
  }

  return platformSelectPrompt({
    message: t(lang, 'selectPlatforms'),
    choices,
    selectedLabel: t(lang, 'selectedPlatforms'),
    emptyLabel: t(lang, 'noneSelected'),
    requiredErrorLabel: t(lang, 'selectPlatformsRequired'),
    required: true,
  });
}

async function promptOverwriteChoice(
  componentName: string,
  platformName: string,
  lang: string,
): Promise<'overwrite' | 'skip'> {
  return select({
    message: `${componentName} ${t(lang, 'alreadyExists')} ${platformName}. ${t(lang, 'overwriteChoice')}`,
    choices: [
      { name: t(lang, 'overwrite'), value: 'overwrite' as const },
      { name: t(lang, 'skip'), value: 'skip' as const },
    ],
  });
}

async function promptBulkOverwriteChoice(
  platformName: string,
  components: string[],
  lang: string,
): Promise<BulkOverwriteChoice> {
  return select({
    message: `${platformName} ${t(lang, 'bulkOverwrite')} ${components.join(', ')}. ${t(lang, 'overwriteChoice')}`,
    choices: [
      { name: t(lang, 'overwriteAll'), value: 'overwrite-all' as const },
      { name: t(lang, 'skipAll'), value: 'skip-all' as const },
      { name: t(lang, 'choosePer'), value: 'choose' as const },
    ],
  });
}

function applyBulkOverwriteChoice<T extends ComponentPlan>(
  plan: T,
  choice: Exclude<BulkOverwriteChoice, 'choose'>,
  hasExisting?: { os?: boolean; sp?: boolean; cm?: boolean },
): T {
  const action = choice === 'overwrite-all' ? 'overwrite' : 'skip';
  const shouldApply = (actionState: ComponentAction, exists?: boolean) =>
    actionState === 'install' && (hasExisting === undefined || exists === true);
  return {
    ...plan,
    osAction: shouldApply(plan.osAction, hasExisting?.os) ? action : plan.osAction,
    spAction: shouldApply(plan.spAction, hasExisting?.sp) ? action : plan.spAction,
    cmAction: shouldApply(plan.cmAction, hasExisting?.cm) ? action : plan.cmAction,
  };
}

function resolveAction(
  hasExisting: boolean,
  options: InitOptions,
): 'overwrite' | 'skip' | 'install' {
  if (!hasExisting) return 'install';
  if (options.overwrite) return 'overwrite';
  if (options.skipExisting) return 'skip';
  if (options.yes || options.json) return 'skip';
  return 'install';
}

function resolveCometAction(hasExisting: boolean, options: InitOptions): ComponentAction {
  if (hasExisting && (options.yes || options.json) && !options.overwrite && !options.skipExisting)
    return 'reuse';
  return resolveAction(hasExisting, options);
}

type NpmDepId = 'openspec' | 'superpowers' | 'codegraph';

interface NpmDepState {
  id: NpmDepId;
  installed: boolean;
  required?: boolean;
}

async function selectNpmDeps(
  projectPath: string,
  spPlatformIds: string[],
  options: InitOptions,
  lang: string,
  workflowSelection: InitWorkflowSelection,
): Promise<Set<NpmDepId>> {
  const includesClassic = includesWorkflow(workflowSelection, 'classic');
  const openSpecInstalled = includesClassic && isCommandAvailable('openspec');
  const openSpecRequired = includesClassic && !isOpenSpecCliCompatible();
  const codegraphInstalled =
    hasCodegraphProjectIndex(projectPath) || resolveCodegraphCommand() !== null;
  const superpowersInstalled = spPlatformIds.length === 0 ? true : undefined;

  const states: NpmDepState[] = [
    ...(includesClassic
      ? [
          { id: 'openspec' as const, installed: openSpecInstalled, required: openSpecRequired },
          { id: 'superpowers' as const, installed: Boolean(superpowersInstalled) },
        ]
      : []),
    { id: 'codegraph', installed: codegraphInstalled },
  ];

  const depLabel: Record<NpmDepId, (installed: boolean) => string> = {
    openspec: (installed) =>
      installed ? t(lang, 'npmDepOpenSpecInstalled') : t(lang, 'npmDepOpenSpec'),
    superpowers: (installed) =>
      installed ? t(lang, 'npmDepSuperpowersInstalled') : t(lang, 'npmDepSuperpowers'),
    codegraph: (installed) =>
      installed ? t(lang, 'npmDepCodegraphInstalled') : t(lang, 'npmDepCodegraph'),
  };

  const depHint: Partial<Record<NpmDepId, string>> = {
    superpowers: t(lang, 'npmDepSuperpowersHint'),
  };

  const choices = states.map(({ id, installed, required }) => {
    const choice: {
      name: string;
      value: NpmDepId;
      checked: boolean;
      description?: string;
    } = {
      name: depLabel[id](installed),
      value: id,
      checked: id === 'openspec' ? Boolean(required) : !installed,
    };
    if (depHint[id]) {
      choice.description = depHint[id];
    }
    return choice;
  });

  if (options.yes || options.json) {
    return new Set(
      states.filter((state) => !state.installed || state.required).map((state) => state.id),
    );
  }

  const selected = await checkbox({
    message: t(lang, 'selectNpmDeps'),
    choices,
    validate: (values) =>
      openSpecRequired && !values.some((value) => value.value === 'openspec')
        ? t(lang, 'npmDepOpenSpecRequired')
        : true,
  });
  return new Set(selected as NpmDepId[]);
}

function hasFailure(r: PlatformResult): boolean {
  return (
    r.openspec === 'failed' ||
    r.superpowers === 'failed' ||
    r.comet === 'failed' ||
    r.codegraph === 'failed'
  );
}

function hasInstall(r: PlatformResult): boolean {
  return (
    r.openspec === 'installed' ||
    r.superpowers === 'installed' ||
    r.comet === 'installed' ||
    r.codegraph === 'installed'
  );
}

function isAllSkipped(r: PlatformResult): boolean {
  return (
    r.openspec === 'skipped' &&
    r.superpowers === 'skipped' &&
    r.comet === 'skipped' &&
    r.codegraph === 'skipped'
  );
}

function displaySummary(
  results: PlatformResult[],
  scope: InstallScope,
  lang: string,
  workflowSelection: InitWorkflowSelection,
  nativeArtifactRoot: string | null,
  classicArtifactLayout: 'legacy' | 'docs' | null,
): void {
  const scopeLabel = scope === 'global' ? os.homedir() : 'project';
  const componentStatuses: Array<[keyof Omit<PlatformResult, 'platform'>, string]> = [
    ['openspec', 'OpenSpec'],
    ['superpowers', 'Superpowers'],
    ['comet', 'Comet'],
    ['codegraph', 'CodeGraph'],
  ];
  const failedDetails = (result: PlatformResult) =>
    componentStatuses
      .filter(([key]) => result[key] === 'failed')
      .map(([, label]) => `${label} ${t(lang, 'failedStatus')}`)
      .join(', ');

  // A platform with both installed and failed components is shown as failed,
  // not both. Use priority: failed > installed > skipped.
  const failed = results.filter(hasFailure);
  const installed = results.filter((r) => !hasFailure(r) && hasInstall(r));
  const skipped = results.filter(isAllSkipped);
  const failures = results.flatMap((result) => result.failures);

  console.log(
    `\n  ${failures.length > 0 ? (lang === 'zh' ? 'Comet 设置未完成。' : 'Comet setup incomplete.') : t(lang, 'setupComplete')} (scope: ${scopeLabel})\n`,
  );

  if (installed.length > 0) {
    console.log(`  ${t(lang, 'installed')}`);
    for (const r of installed) {
      console.log(`    ${r.platform.name} -> ${getPlatformSkillsDir(r.platform, scope)}/skills/`);
    }
  }
  if (skipped.length > 0) {
    console.log(`  ${t(lang, 'skippedLabel')} ${skipped.map((r) => r.platform.name).join(', ')}`);
  }
  if (failed.length > 0) {
    console.log(`  ${t(lang, 'failedLabel')}`);
    for (const r of failed) {
      console.log(`    ${r.platform.name} (${failedDetails(r)})`);
      for (const failure of r.failures) {
        console.log(`      ${failure.component}: ${failure.reason}`);
      }
    }
  }

  const showNativeWorkspace =
    scope === 'project' &&
    includesWorkflow(workflowSelection, 'native') &&
    nativeArtifactRoot !== null;
  const showClassicWorkspace =
    scope === 'project' && includesWorkflow(workflowSelection, 'classic');
  if (showNativeWorkspace || showClassicWorkspace) {
    console.log(`\n  ${t(lang, 'workingDirs')}`);
    if (showNativeWorkspace) {
      const root = nativeArtifactRoot === '.' ? '' : `${nativeArtifactRoot}/`;
      console.log(`    ${t(lang, 'nativeWorkingDir')} ${root}comet/`);
    }
    if (showClassicWorkspace) {
      const openSpecRoot = classicArtifactLayout === 'docs' ? 'docs/openspec/' : 'openspec/';
      console.log(`    ${lang === 'zh' ? 'Classic：' : 'Classic: '}${openSpecRoot}`);
      console.log(
        '    Superpowers: docs/superpowers/specs/, docs/superpowers/plans/, docs/superpowers/reports/',
      );
    }
  }

  if (failures.length === 0) {
    console.log(`\n  ${t(lang, 'getStarted')}`);
    console.log(`    ${t(lang, 'getStartedComet')}`);
    if (includesWorkflow(workflowSelection, 'classic')) {
      console.log(`    ${t(lang, 'getStartedHotfix')}`);
      console.log(`    ${t(lang, 'getStartedTweak')}`);
    }
  }
  console.log();
}

export async function initCommand(
  targetPath: string,
  options: InitOptions = {},
): Promise<CommandExecutionResult> {
  const projectPath = path.resolve(targetPath);
  const log = options.json ? () => undefined : console.log;

  await printCometBanner({ enabled: !options.json });
  if (!options.json) {
    await printVersionInfo(log);
  }

  if (options.customPlatform && !options.platform)
    throw new Error('--custom-platform requires --platform');
  const scope = await selectScope(options, options.language ?? 'en');
  if (scope === 'global' && options.ambientResume) {
    throw new Error('--ambient-resume requires a project installation');
  }
  if (scope === 'global' && options.claudeInstructions) {
    throw new Error('--claude-instructions requires a project installation');
  }
  const explicitTarget = options.platform
    ? resolvePlatformTarget(options.platform, scope, { allowCustom: options.customPlatform })
    : null;
  const detected = await detectPlatforms(scope === 'global' ? os.homedir() : projectPath);
  if (scope === 'global' && options.codegraph === 'init') {
    throw new Error('--codegraph init is only valid for project-scope initialization');
  }
  if (scope === 'project') {
    await readProjectRegistry({ strict: true });
  }
  const initialProjectConfigSnapshot =
    scope === 'project'
      ? await readWorkflowProjectConfigSnapshot(projectPath, {
          allowPartialProject: true,
          allowMissingNativeFields: true,
        })
      : null;
  const initialGlobalConfig =
    scope === 'global'
      ? await readWorkflowGlobalConfigForLifecycle(getBaseDir(scope, projectPath))
      : null;
  const languageDocument = initialProjectConfigSnapshot?.document ?? initialGlobalConfig;
  const languageWorkflow =
    options.workflow === 'classic'
      ? 'classic'
      : options.workflow === 'native'
        ? 'native'
        : (initialProjectConfigSnapshot?.document?.config?.default_workflow ??
          initialGlobalConfig?.default_workflow);
  const configuredLanguage =
    (languageWorkflow ? languageDocument?.[languageWorkflow]?.language : undefined) ??
    languageDocument?.classic?.language ??
    languageDocument?.native?.language;
  const installed =
    !options.language && !configuredLanguage
      ? await detectInstalledCometTargets(projectPath, { scopes: [scope] })
      : [];
  const existingLanguage =
    configuredLanguage ??
    installed.find((target) => target.platform.id === explicitTarget?.platform.id)?.language ??
    (new Set(installed.map((target) => target.language)).size === 1
      ? installed[0]?.language
      : undefined);
  const language = await selectLanguage(options, existingLanguage);
  const lang = language.id;
  log(`  ${t(lang, 'settingUp')} ${projectPath}\n`);
  const suggestedWorkflowDecision =
    scope === 'project'
      ? await resolveInitWorkflow(
          projectPath,
          {
            workflow: options.workflow === 'both' ? 'native' : options.workflow,
            artifactRoot: options.artifactRoot,
          },
          initialProjectConfigSnapshot!,
        )
      : null;
  const configuredWorkflows =
    initialProjectConfigSnapshot?.document?.config?.workflows ??
    initialGlobalConfig?.workflows ??
    [];
  const suggestedWorkflowSelection: InitWorkflowSelection =
    options.workflow === undefined &&
    configuredWorkflows.includes('native') &&
    configuredWorkflows.includes('classic')
      ? 'both'
      : (suggestedWorkflowDecision?.workflow ?? initialGlobalConfig?.default_workflow ?? 'native');
  const workflowSelection = await selectWorkflow(options, lang, suggestedWorkflowSelection);
  if (
    scope === 'global' &&
    options.artifactRoot !== undefined &&
    !includesWorkflow(workflowSelection, 'native')
  ) {
    throw new Error('--root is only valid when the Native workflow is enabled');
  }
  const workflow: CometWorkflow = workflowSelection === 'both' ? 'native' : workflowSelection;
  const workflowDecision =
    scope === 'project'
      ? options.workflow === undefined && (options.yes || options.json)
        ? suggestedWorkflowDecision
        : await resolveInitWorkflow(
            projectPath,
            {
              workflow,
              artifactRoot: options.artifactRoot,
            },
            initialProjectConfigSnapshot!,
          )
      : null;
  const initialProjectConfigDocument = initialProjectConfigSnapshot?.document ?? null;
  const workflowSource = workflowDecision?.source ?? 'global-install';
  const installMode =
    workflowSelection === 'native' ? 'copy' : await selectInstallMode(options, lang);

  const selectedPlatformTargets: PlatformTargetResolution[] = explicitTarget
    ? [explicitTarget]
    : (await selectPlatforms(detected, options, lang)).map((platformId) => ({
        platform: PLATFORMS.find((platform) => platform.id === platformId)!,
        native: true,
      }));
  const selectedPlatformIds = selectedPlatformTargets.map((target) => target.platform.id);
  if (selectedPlatformTargets.length === 0) {
    if (options.json) {
      console.log(
        JSON.stringify(
          {
            projectPath,
            scope,
            language: language.id,
            workflow,
            initializedWorkflows:
              workflowSelection === 'both' ? ['native', 'classic'] : [workflowSelection],
            workflowSource,
            projectConfigCreated: false,
            projectConfigUpdated: false,
            nativeArtifactRoot: null,
            selectedPlatforms: [],
            status: 'incomplete',
            failures: [{ component: 'Comet', reason: 'no platforms selected' }],
            results: [],
            workingDirsCreated: false,
          },
          null,
          2,
        ),
      );
      return { status: 'incomplete' };
    }
    log(`\n  ${t(lang, 'noPlatforms')}\n`);
    return { status: 'incomplete' };
  }

  const selectedPlatforms = selectedPlatformTargets.map((target) => target.platform);
  const ambientResume =
    scope === 'project' &&
    (await projectAmbientResume(options, lang, initialProjectConfigDocument));
  const claudeInstructions =
    scope === 'project'
      ? await projectClaudeInstructions(options, lang, initialProjectConfigDocument, 'init', {
          ambientResume,
          platformIds: selectedPlatformIds,
        })
      : undefined;
  const baseDir = getBaseDir(scope, projectPath);

  type PlatformPlan = ComponentPlan & {
    platform: Platform;
    native: boolean;
    hasOS: boolean;
    hasSP: boolean;
    hasCM: boolean;
  };

  const plans: PlatformPlan[] = [];

  for (const target of selectedPlatformTargets) {
    const { platform, native } = target;
    const hasOS =
      native && includesWorkflow(workflowSelection, 'classic')
        ? await hasSkills(baseDir, platform, 'openspec', selectedPlatforms, scope)
        : false;
    const hasSP =
      native && includesWorkflow(workflowSelection, 'classic')
        ? await hasSkills(baseDir, platform, 'superpowers', selectedPlatforms, scope)
        : false;
    const hasCM = await hasSkills(baseDir, platform, 'comet', selectedPlatforms, scope, {
      includeGlobalFallback: false,
    });

    let osAction =
      native && includesWorkflow(workflowSelection, 'classic')
        ? resolveAction(hasOS, options)
        : 'skip';
    let spAction =
      native && includesWorkflow(workflowSelection, 'classic')
        ? resolveAction(hasSP, options)
        : 'skip';
    let cmAction =
      workflowSelection === 'classic'
        ? resolveCometAction(hasCM, options)
        : resolveAction(hasCM, options);
    if (
      includesWorkflow(workflowSelection, 'native') &&
      hasCM &&
      (options.yes || options.json) &&
      !options.skipExisting &&
      !options.overwrite
    ) {
      cmAction = 'install';
    }

    if (!options.yes && !options.json) {
      const existingComponents = [
        hasOS && osAction === 'install' ? 'OpenSpec' : null,
        hasSP && spAction === 'install' ? 'Superpowers' : null,
        hasCM && cmAction === 'install' ? 'Comet' : null,
      ].filter((component): component is string => Boolean(component));

      if (existingComponents.length > 1) {
        const bulkChoice = await promptBulkOverwriteChoice(platform.name, existingComponents, lang);
        if (bulkChoice !== 'choose') {
          ({ osAction, spAction, cmAction } = applyBulkOverwriteChoice(
            { osAction, spAction, cmAction },
            bulkChoice,
            { os: hasOS, sp: hasSP, cm: hasCM },
          ));
        }
      }

      if (osAction === 'install' && hasOS) {
        osAction = await promptOverwriteChoice('OpenSpec', platform.name, lang);
      }
      if (spAction === 'install' && hasSP) {
        spAction = await promptOverwriteChoice('Superpowers', platform.name, lang);
      }
      if (cmAction === 'install' && hasCM) {
        cmAction = await promptOverwriteChoice('Comet', platform.name, lang);
      }
    }

    plans.push({ platform, native, osAction, spAction, cmAction, hasOS, hasSP, hasCM });
  }

  await assertBundledAssetsComplete();
  for (const { platform, cmAction, osAction, spAction } of plans) {
    const retryHint =
      platform.hookFormat === 'zcode' && plans.length > 1
        ? 'From the project directory, retry for another platform with `comet init --platform <id> --scope project`.'
        : undefined;
    const installsComponents = cmAction !== 'skip' || osAction !== 'skip' || spAction !== 'skip';
    if (installsComponents) {
      await inspectZcodeProjectConfigPath(baseDir, platform, scope).catch((error) => {
        throwPlatformPreflightError(
          error,
          platform.name,
          retryHint,
          path.join(baseDir, getPlatformConfigDir(platform, scope), 'config.json'),
        );
      });
    }
    if (cmAction === 'skip') continue;
    try {
      if (installMode === 'symlink') {
        await preflightZcodeProjectSkillSymlinkRuntime(baseDir, platform, scope);
      } else {
        await preflightProjectHookRuntime(baseDir, platform, scope);
      }
    } catch (error) {
      throwPlatformPreflightError(error, platform.name, retryHint);
    }
  }

  if (includesWorkflow(workflowSelection, 'native')) {
    for (const plan of plans) {
      const action =
        plan.cmAction === 'overwrite' ? 'overwrite' : plan.cmAction === 'install' ? 'fill' : 'skip';
      await prepareNativeSkillInstallTarget(
        baseDir,
        plan.platform,
        scope,
        language.skillsDir,
        action,
      );
    }
  }

  const osToolIds = Array.from(
    new Set(plans.filter((p) => p.osAction !== 'skip').map((p) => p.platform.openspecToolId)),
  );

  const spPlatformIds = plans.filter((p) => p.spAction !== 'skip').map((p) => p.platform.id);

  const selectedPlatformIdsForOs = plans
    .filter((p) => p.osAction !== 'skip')
    .map((p) => p.platform.id);
  const mirrorPlatformIds = resolveOpenSpecMirrorPlatformIds(selectedPlatformIdsForOs);

  const selectedNpmDeps = await selectNpmDeps(
    projectPath,
    spPlatformIds,
    options,
    lang,
    workflowSelection,
  );
  const shouldInstallOpenSpecCli = selectedNpmDeps.has('openspec');
  const shouldInstallSuperpowers = selectedNpmDeps.has('superpowers');
  const shouldInstallCodegraphCli = selectedNpmDeps.has('codegraph');
  const requiresClassicArtifactRoot =
    scope === 'project' &&
    workflowDecision !== null &&
    includesWorkflow(workflowSelection, 'classic');

  let osGlobalStatus: InstallStatus = 'skipped';
  let osFailureReason: string | undefined;
  let classicOpenSpecRootReady = !requiresClassicArtifactRoot;
  let classicLayoutInitializationPermit: ClassicLayoutInitializationPermit | undefined;
  if (requiresClassicArtifactRoot) {
    try {
      let initialization = await assertClassicLayoutInitializationSafe(
        projectPath,
        workflowDecision!.classicArtifactLayout,
        undefined,
        initialProjectConfigSnapshot?.identity,
      );
      initialization = await beginClassicLayoutInitialization(projectPath, initialization);
      classicLayoutInitializationPermit = initialization.initializationPermit;
    } catch (error) {
      osGlobalStatus = 'failed';
      osFailureReason = (error as Error).message;
      log(`  Classic layout initialization: failed (${osFailureReason})`);
    }
  }
  const assertClassicProjectMutationAllowed =
    scope === 'project' &&
    workflowDecision &&
    classicLayoutInitializationPermit &&
    includesWorkflow(workflowSelection, 'classic')
      ? async () => {
          await assertClassicLayoutInitializationSafe(
            projectPath,
            workflowDecision.classicArtifactLayout,
            classicLayoutInitializationPermit,
          );
        }
      : undefined;
  if ((osToolIds.length > 0 || requiresClassicArtifactRoot) && !osFailureReason) {
    log(
      `\n  ${t(lang, 'installingOS')} ${
        osToolIds.length > 0 ? osToolIds.join(', ') : 'artifact root'
      }`,
    );
    try {
      osGlobalStatus = await installOpenSpec(projectPath, osToolIds, scope, {
        shouldInstallCli: shouldInstallOpenSpecCli,
        mirrorPlatformIds,
        artifactLayout: scope === 'project' ? workflowDecision?.classicArtifactLayout : 'legacy',
        projectMutationGuard: assertClassicProjectMutationAllowed,
        failureObserver: (error: Error) => {
          osFailureReason = error.message;
        },
        selectedPlatformIds: selectedPlatformIdsForOs,
      });
      if (osGlobalStatus === 'installed' && requiresClassicArtifactRoot) {
        await assertClassicProjectMutationAllowed?.();
        await assertClassicOpenSpecRootHealthy(
          projectPath,
          classicLayoutPaths(projectPath, workflowDecision!.classicArtifactLayout),
        );
        await assertClassicProjectMutationAllowed?.();
        if (classicLayoutInitializationPermit) {
          await checkpointClassicLayoutInitialization(
            projectPath,
            classicLayoutInitializationPermit,
          );
        }
        classicOpenSpecRootReady = true;
      } else if (requiresClassicArtifactRoot) {
        osFailureReason ??=
          osGlobalStatus === 'skipped'
            ? 'Classic OpenSpec artifact root initialization skipped because a compatible OpenSpec CLI is unavailable'
            : 'Classic OpenSpec artifact root initialization failed';
        osGlobalStatus = 'failed';
      }
    } catch (error) {
      osGlobalStatus = 'failed';
      osFailureReason = (error as Error).message;
      log(`  OpenSpec: failed (${osFailureReason})`);
    }
    if (osGlobalStatus === 'skipped' && !shouldInstallOpenSpecCli) {
      log(`  OpenSpec: ${t(lang, 'osSkippedNoCli')}`);
    } else {
      log(`  OpenSpec: ${osGlobalStatus}`);
    }
  } else {
    log(`\n  OpenSpec: ${t(lang, 'allSkipped')}`);
  }

  let spGlobalStatus: InstallStatus = 'skipped';

  if (spPlatformIds.length > 0) {
    if (!shouldInstallSuperpowers) {
      log(`\n  Superpowers: ${t(lang, 'spSkippedByUser')}`);
    } else {
      log(`\n  ${t(lang, 'installingSP')} ${spPlatformIds.join(', ')}`);
      spGlobalStatus = await installSuperpowersForPlatforms(
        projectPath,
        scope,
        spPlatformIds,
        true,
      );
      log(`  Superpowers: ${spGlobalStatus}`);
    }
  } else {
    log(`\n  Superpowers: ${t(lang, 'allSkipped')}`);
  }

  const results: PlatformResult[] = [];
  let projectRouterReady = false;

  for (const plan of plans) {
    const { platform, cmAction } = plan;
    const platformSkillsDir = getPlatformSkillsDir(platform, scope);
    const skillsPath =
      installMode === 'symlink'
        ? `via .comet/skills/ in ${platformSkillsDir}/skills/`
        : `${scope === 'global' ? '~/' : ''}${platformSkillsDir}/skills/`;

    let cmStatus: InstallStatus = 'skipped';
    let hook: HookInstallResult | undefined;
    const platformFailures: InitFailureDetail[] = [];
    let cometComponentInstalled = false;
    let skillFailed = false;
    if (cmAction !== 'skip') {
      const { copied, failed } = await copyCometSkillsForPlatform(
        baseDir,
        platform,
        cmAction === 'overwrite',
        language.skillsDir,
        scope,
        installMode,
        workflowSelection,
      );
      skillFailed = failed > 0;
      cmStatus = failed > 0 ? 'failed' : copied > 0 ? 'installed' : 'skipped';
      cometComponentInstalled = copied > 0;
      if (failed > 0) {
        platformFailures.push({
          platform: platform.id,
          platformName: platform.name,
          component: 'Comet',
          reason: `${failed} Skill file(s) failed to install`,
        });
      }
      if (cmAction === 'reuse' && copied === 0 && failed === 0) {
        log(`  Comet -> ${platform.name}: reused (${t(lang, 'alreadyExists')})`);
      } else {
        log(
          `  Comet -> ${platform.name}: ${cmStatus} (${copied} files${
            failed > 0 ? `, ${failed} failed` : ''
          }) -> ${skillsPath}`,
        );
      }
    } else {
      log(`  Comet -> ${platform.name}: skipped (${t(lang, 'alreadyExists')})`);
    }

    if (cmAction !== 'skip' && !skillFailed) {
      try {
        const { copied: ruleCopied, failed: ruleFailed } = await copyCometRulesForPlatform(
          baseDir,
          platform,
          cmAction === 'overwrite',
          language.id,
          scope,
          workflowSelection,
        );
        cometComponentInstalled ||= ruleCopied > 0;
        if (ruleCopied > 0) {
          log(`  Comet rules -> ${platform.name}: ${ruleCopied} ${t(lang, 'rulesInstalled')}`);
        }
        if (ruleFailed > 0) {
          cmStatus = 'failed';
          platformFailures.push({
            platform: platform.id,
            platformName: platform.name,
            component: 'Rule',
            reason: `${ruleFailed} Rule file(s) failed to install`,
          });
          log(`  Comet rules -> ${platform.name}: ${t(lang, 'rulesFailed')} (${ruleFailed})`);
        }
      } catch (err) {
        cmStatus = 'failed';
        platformFailures.push({
          platform: platform.id,
          platformName: platform.name,
          component: 'Rule',
          reason: (err as Error).message,
        });
        log(
          `  Comet rules -> ${platform.name}: ${t(lang, 'rulesFailed')} (${(err as Error).message})`,
        );
      }
    }

    if (cmAction !== 'skip' && !skillFailed) {
      try {
        hook =
          scope === 'project'
            ? await reconcileProjectCometHooksForPlatform(baseDir, platform, workflowSelection, {
                globalBaseDir: os.homedir(),
              })
            : await reconcileCometHooksForPlatform(baseDir, platform, scope, workflowSelection);
        const { status, reason, notice, cleanupFailed = 0 } = hook;
        if (notice) console.error(notice);
        cometComponentInstalled ||= status === 'installed';
        if (status === 'installed') {
          if (scope === 'project' && !platform.projectHookTrustMessage) {
            projectRouterReady = true;
          }
          log(`  Comet hooks -> ${platform.name}: ${t(lang, 'hooksInstalled')}`);
          if (reason) {
            log(`  Comet hooks -> ${platform.name}: ${reason}`);
          }
          if (cleanupFailed > 0) {
            cmStatus = 'failed';
            platformFailures.push({
              platform: platform.id,
              platformName: platform.name,
              component: 'Hook',
              reason: reason ?? `legacy Hook cleanup failed (${cleanupFailed})`,
            });
            log(`  Comet hooks -> ${platform.name}: ${reason}`);
          }
        } else if (status === 'failed') {
          cmStatus = 'failed';
          platformFailures.push({
            platform: platform.id,
            platformName: platform.name,
            component: 'Hook',
            reason: reason ?? 'Hook installation failed',
          });
          log(`  Comet hooks -> ${platform.name}: ${t(lang, 'hooksFailed')} (${reason})`);
        } else if (reason && platform.supportsHooks) {
          log(`  Comet hooks -> ${platform.name}: ${t(lang, 'hooksSkipped')} (${reason})`);
        }
      } catch (err) {
        cmStatus = 'failed';
        platformFailures.push({
          platform: platform.id,
          platformName: platform.name,
          component: 'Hook',
          reason: (err as Error).message,
        });
        log(
          `  Comet hooks -> ${platform.name}: ${t(lang, 'hooksFailed')} (${(err as Error).message})`,
        );
      }
    }

    if (cmAction !== 'skip' && cmStatus !== 'failed') {
      cmStatus = cometComponentInstalled ? 'installed' : 'skipped';
    }

    results.push({
      platform,
      openspec:
        osToolIds.includes(platform.openspecToolId) || requiresClassicArtifactRoot
          ? osGlobalStatus
          : 'skipped',
      superpowers: plan.spAction !== 'skip' ? spGlobalStatus : 'skipped',
      comet: cmStatus,
      codegraph: 'skipped',
      hook,
      failures: [
        ...((osToolIds.includes(platform.openspecToolId) || requiresClassicArtifactRoot) &&
        osGlobalStatus === 'failed'
          ? [
              {
                platform: platform.id,
                platformName: platform.name,
                component: 'OpenSpec' as const,
                reason:
                  osFailureReason ??
                  'OpenSpec installation failed; see the preceding diagnostic for details',
              },
            ]
          : []),
        ...(plan.spAction !== 'skip' && spGlobalStatus === 'failed'
          ? [
              {
                platform: platform.id,
                platformName: platform.name,
                component: 'Superpowers' as const,
                reason: 'Superpowers installation failed; see the preceding diagnostic for details',
              },
            ]
          : []),
        ...platformFailures,
      ],
    });
  }

  const codegraphAlreadyIndexed = hasCodegraphProjectIndex(projectPath);

  const shouldInstallCodegraph =
    options.codegraph === 'init' ||
    (options.codegraph === undefined &&
      !options.json &&
      !codegraphAlreadyIndexed &&
      shouldInstallCodegraphCli);

  if (shouldInstallCodegraph) {
    log(`\n  ${t(lang, 'installingCG')}`);
    const cgGlobalStatus =
      options.codegraph === 'init'
        ? await initializeCodegraphProject(projectPath, true, options.json === true)
        : await installCodegraph(projectPath, scope, true, options.json === true);
    if (!options.json) {
      log(
        `  CodeGraph CLI: ${
          cgGlobalStatus === 'failed' ? 'failed' : 'installed or already available'
        }`,
      );
      log(
        `  CodeGraph MCP: ${
          options.codegraph === 'init'
            ? lang === 'zh'
              ? '未修改（仅初始化项目索引）'
              : 'unchanged (project index only)'
            : lang === 'zh'
              ? `已执行自动检测 Agent，范围：${scope}`
              : `auto-detected Agents, scope: ${scope}`
        }`,
      );
    }
    for (const r of results) {
      r.codegraph = cgGlobalStatus;
      if (cgGlobalStatus === 'failed') {
        r.failures.push({
          platform: r.platform.id,
          platformName: r.platform.name,
          component: 'CodeGraph',
          reason: 'CodeGraph installation failed; see the preceding diagnostic for details',
        });
      }
    }
  } else if (!options.json && options.codegraph !== 'skip' && codegraphAlreadyIndexed) {
    log('\n  CodeGraph: skipped (existing .codegraph index detected)');
  } else if (!options.json) {
    log(`\n  CodeGraph: ${t(lang, 'cgSkippedByUser')}`);
  }

  const codegraph =
    options.codegraph === 'skip'
      ? {
          requested: 'skip' as const,
          status: 'skipped' as const,
          cliStatus: 'skipped' as const,
          indexStatus: 'skipped' as const,
          mcpStatus: 'not_detected' as const,
          agents: [],
          effectiveForAgent: {},
          repairable: false,
          remediation: null,
          detail: 'CodeGraph setup explicitly skipped',
        }
      : {
          requested: options.codegraph ?? ('auto' as const),
          ...inspectCodegraphIntegration(projectPath, scope),
        };

  if (!options.json && options.codegraph !== 'skip') {
    const agentSummary =
      codegraph.agents.length === 0
        ? lang === 'zh'
          ? '未检测到受支持的 Agent 配置'
          : 'no supported Agent configuration detected'
        : codegraph.agents
            .map(
              (agent) =>
                `${agent.name}: ${agent.registered ? 'registered' : 'not registered'} (${agent.scope})`,
            )
            .join('; ');
    log(`  CodeGraph CLI: ${codegraph.cliStatus}`);
    log(`  CodeGraph project index: ${codegraph.indexStatus}`);
    log(`  CodeGraph MCP: ${codegraph.mcpStatus} — ${agentSummary}`);
  }

  let projectConfigCreated = false;
  let projectConfigUpdated = false;
  let nativeArtifactRoot: string | null = null;
  let workingDirsCreated = false;
  let finalizationFailure: string | undefined;
  const cometInstallComplete =
    results.length > 0 && results.every((result) => result.comet !== 'failed');
  const projectInitializationComplete = cometInstallComplete && classicOpenSpecRootReady;
  const globalWorkflowConfigReady =
    scope !== 'global' ||
    !includesWorkflow(workflowSelection, 'classic') ||
    osGlobalStatus === 'installed';

  if (
    scope === 'project' &&
    projectRouterReady &&
    projectInitializationComplete &&
    includesWorkflow(workflowSelection, 'classic')
  ) {
    if (await migrateLegacyClassicSelection(projectPath)) {
      log('  Comet current selection -> migrated Classic v1 to shared v2');
    }
  }

  try {
    if (scope === 'project' && workflowDecision && projectInitializationComplete) {
      if (includesWorkflow(workflowSelection, 'native')) {
        const paths = await nativeProjectPaths(projectPath, workflowDecision.artifactRoot);
        await ensureNativeDirectories(paths);
        nativeArtifactRoot = workflowDecision.artifactRoot;
      }
      if (includesWorkflow(workflowSelection, 'classic')) {
        await createWorkingDirs(
          projectPath,
          workflowDecision.classicArtifactLayout,
          classicLayoutInitializationPermit,
        );
      }
      workingDirsCreated = true;

      await syncCometProjectInstructions(
        projectPath,
        language.id,
        ambientResume,
        selectedPlatformIds,
        claudeInstructions,
      );

      const successfulCometPlatforms = new Set(
        results
          .filter(
            (result) =>
              result.comet !== 'failed' &&
              plans.some(
                (plan) => plan.platform.id === result.platform.id && plan.cmAction !== 'skip',
              ),
          )
          .map((result) => result.platform.id),
      );
      const completeProjectTargets = options.platform
        ? (
            await Promise.all(
              plans
                .filter(
                  (plan) =>
                    plan.cmAction !== 'skip' && successfulCometPlatforms.has(plan.platform.id),
                )
                .map(async (plan) => {
                  if (plan.cmAction !== 'reuse') {
                    return {
                      platform: plan.platform,
                      language: language.id,
                    };
                  }
                  const existing = (
                    await detectInstalledCometTargets(projectPath, {
                      scopes: ['project'],
                    })
                  ).find((target) => target.platform.id === plan.platform.id);
                  return existing
                    ? {
                        platform: plan.platform,
                        language: existing.language,
                      }
                    : null;
                }),
            )
          ).filter((target): target is { platform: Platform; language: 'en' | 'zh' } =>
            Boolean(target),
          )
        : (
            await detectInstalledCometTargets(projectPath, {
              scopes: ['project'],
            })
          ).filter((target) => successfulCometPlatforms.has(target.platform.id));
      if (completeProjectTargets.length > 0) {
        await upsertProjectInstallation(
          projectPath,
          completeProjectTargets.map((target) => ({
            platform: target.platform.id,
            language: target.language,
          })),
          'init',
        );
      }

      // The project config activates the selected workflow. Commit it only after
      // every required project artifact has been written successfully so a
      // partial initialization cannot route later commands into Native.
      const existingDocument = await readWorkflowProjectConfigDocument(projectPath, {
        allowPartialProject: true,
        allowMissingNativeFields: true,
      });
      const existing = existingDocument?.config ?? null;
      const selectedWorkflows =
        workflowSelection === 'both' ? (['native', 'classic'] as const) : [workflowSelection];
      {
        const defaults = defaultProjectConfig(
          workflowDecision.artifactRoot,
          language.artifactLanguage,
        );
        const config: WorkflowProjectConfig = existing
          ? {
              ...existing,
              ambient_resume: ambientResume,
              ...(claudeInstructions ? { claude_instructions: claudeInstructions } : {}),
              ...(existing.native ? { native: { ...existing.native } } : {}),
              ...(existing.classic ? { classic: { ...existing.classic } } : {}),
            }
          : {
              schema: 'comet.project.v1',
              default_workflow: workflowDecision.workflow,
              ambient_resume: ambientResume,
              ...(claudeInstructions ? { claude_instructions: claudeInstructions } : {}),
              change_walkthrough: existingDocument?.change_walkthrough ?? true,
              ...(existingDocument?.classic ? { classic: { ...existingDocument.classic } } : {}),
            };
        if (includesWorkflow(workflowSelection, 'native') && !config.native) {
          config.native = defaults.native;
        }
        config.default_workflow = workflowDecision.workflow;
        config.workflows = [...selectedWorkflows];
        if (includesWorkflow(workflowSelection, 'classic')) {
          config.classic = {
            ...config.classic,
            artifact_layout: workflowDecision.classicArtifactLayout,
            language: options.language
              ? language.artifactLanguage
              : (config.classic?.language ?? language.artifactLanguage),
            context_compression: config.classic?.context_compression ?? 'off',
            review_mode: config.classic?.review_mode ?? 'standard',
            auto_transition: config.classic?.auto_transition ?? true,
          };
          await assertClassicLayoutInitializationSafe(
            projectPath,
            workflowDecision.classicArtifactLayout,
            classicLayoutInitializationPermit,
          );
        }
        await ensureCometProjectGitignore(projectPath);
        await writeWorkflowProjectConfig(projectPath, config, {
          expectedIdentity: initialProjectConfigSnapshot?.identity,
        });
        if (classicLayoutInitializationPermit) {
          await completeClassicLayoutInitialization(projectPath, classicLayoutInitializationPermit);
        }
        projectConfigCreated = initialProjectConfigDocument === null;
        projectConfigUpdated = initialProjectConfigDocument !== null;
      }
    } else if (scope === 'global' && globalWorkflowConfigReady) {
      const defaults = defaultProjectConfig(
        options.artifactRoot ?? 'docs',
        language.artifactLanguage,
      );
      const existingGlobalConfig = await readWorkflowGlobalConfigForLifecycle(baseDir);
      const selectedWorkflows =
        workflowSelection === 'both' ? (['native', 'classic'] as const) : [workflowSelection];
      const config: WorkflowGlobalConfig = {
        ...existingGlobalConfig,
        schema: 'comet.global.v1',
        default_workflow:
          options.workflow === undefined &&
          existingGlobalConfig &&
          selectedWorkflows.includes(existingGlobalConfig.default_workflow)
            ? existingGlobalConfig.default_workflow
            : workflow,
        workflows: [...selectedWorkflows],
        ambient_resume: existingGlobalConfig?.ambient_resume ?? true,
        ...(includesWorkflow(workflowSelection, 'native')
          ? {
              native: existingGlobalConfig?.native
                ? { ...existingGlobalConfig.native }
                : defaults.native,
            }
          : { native: undefined }),
        ...(includesWorkflow(workflowSelection, 'classic')
          ? {
              classic: {
                artifact_layout: 'docs',
                language: language.artifactLanguage,
                context_compression: 'off',
                review_mode: 'standard',
                auto_transition: true,
                ...existingGlobalConfig?.classic,
              },
            }
          : { classic: undefined }),
      };
      await writeWorkflowGlobalConfig(baseDir, config);
    }
  } catch (error) {
    finalizationFailure = (error as Error).message;
    const target = results[0];
    if (target) {
      target.comet = 'failed';
      target.failures.push({
        platform: target.platform.id,
        platformName: target.platform.name,
        component: 'Finalization',
        reason: finalizationFailure,
      });
    }
    log(`  Comet finalization failed: ${finalizationFailure}`);
  }

  const failures = results.flatMap((result) => result.failures);
  const completionStatus = failures.length > 0 || finalizationFailure ? 'incomplete' : 'complete';

  if (options.json) {
    console.log(
      JSON.stringify(
        {
          status: completionStatus,
          failures,
          projectPath,
          scope,
          language: language.id,
          workflow,
          initializedWorkflows:
            workflowSelection === 'both' ? ['native', 'classic'] : [workflowSelection],
          workflowSource,
          projectConfigCreated,
          projectConfigUpdated,
          nativeArtifactRoot,
          classicArtifactLayout: workflowDecision?.classicArtifactLayout ?? null,
          selectedPlatforms: selectedPlatformIds,
          codegraph,
          results: results.map((result) => ({
            platform: result.platform.id,
            platformName: result.platform.name,
            openspec: result.openspec,
            superpowers: result.superpowers,
            comet: result.comet,
            codegraph: result.codegraph,
            hook: result.hook,
          })),
          workingDirsCreated,
        },
        null,
        2,
      ),
    );
    return { status: completionStatus };
  }

  displaySummary(
    results,
    scope,
    lang,
    workflowSelection,
    nativeArtifactRoot,
    workflowDecision?.classicArtifactLayout ?? null,
  );
  return { status: completionStatus };
}

export { applyBulkOverwriteChoice, workflowChoiceNames };
export type { TranslationKey };
