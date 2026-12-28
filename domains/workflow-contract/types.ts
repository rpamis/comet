export type WorkflowKind = 'comet-five-phase-overlay' | 'comet-native' | 'workflow-kernel';

export type CometProjectWorkflow = 'native' | 'classic';
export type ClassicArtifactLayout = 'legacy' | 'docs';
export type ProjectConfigLanguage = 'en' | 'zh-CN';
export type WorkflowNativeClarificationMode = 'sequential' | 'batch';
export type WorkflowNativeArchiveConfirmation = 'automatic' | 'required';
export type WorkflowNativeDocumentWrites = 'allow' | 'revert';
export type WorkflowClassicDocumentEvidence = 'neutral' | 'strict';
export type WorkflowNativeRootMoveCleanupKind =
  'forward-source' | 'restart-staging' | 'rollback-destination' | 'rollback-staging';

export interface WorkflowNativeRootMoveCleanup {
  kind: WorkflowNativeRootMoveCleanupKind;
  state: 'prepared' | 'quarantined' | 'deleting';
  manifestHash: string;
}

export interface WorkflowNativePendingRootMove {
  id: string;
  fromArtifactRoot: string;
  toArtifactRoot: string;
  stage: 'copying' | 'ready' | 'switched';
  cleanup?: WorkflowNativeRootMoveCleanup;
}

export interface WorkflowNativePullRequestFinishConfig {
  provider: 'repository-command';
  command: string[];
  timeout_ms: number;
}

export interface WorkflowNativeFinishConfig {
  pull_request?: WorkflowNativePullRequestFinishConfig;
}

export interface WorkflowHookProjectConfig {
  allow_paths: string[];
}

export interface WorkflowMemoryProjectConfig {
  retrieval: boolean;
}

export type WorkflowKnowledgeProvider = 'local' | 'remote';

export interface WorkflowKnowledgeRemoteConfig {
  endpoint: string;
  token_env?: string;
  scope?: string;
  timeout_ms: number;
}

export interface WorkflowKnowledgeLocalConfig {
  include: string[];
  max_file_mb?: number;
  max_total_mb?: number;
}

export interface WorkflowKnowledgeProjectConfig {
  provider: WorkflowKnowledgeProvider;
  local?: WorkflowKnowledgeLocalConfig;
  remote?: WorkflowKnowledgeRemoteConfig;
}

export interface WorkflowNativeProjectConfig {
  artifact_root: string;
  language: ProjectConfigLanguage;
  clarification_mode: WorkflowNativeClarificationMode;
  archive_confirmation: WorkflowNativeArchiveConfirmation;
  max_verify_failures: number;
  max_parallel_children?: number;
  document_writes?: WorkflowNativeDocumentWrites;
  finish?: WorkflowNativeFinishConfig;
  pending_root_move?: WorkflowNativePendingRootMove;
}

export interface WorkflowClassicProjectConfig {
  artifact_layout?: ClassicArtifactLayout;
  language?: ProjectConfigLanguage;
  context_compression?: 'off' | 'beta';
  review_mode?: 'off' | 'standard' | 'thorough';
  auto_transition?: boolean;
  document_evidence?: WorkflowClassicDocumentEvidence;
  check_timeout_ms?: number;
}

/** Project instruction file that carries Comet's managed blocks for Claude Code. */
export type WorkflowClaudeInstructions = 'claude_md' | 'agents_md';

export interface WorkflowProjectConfig {
  task_context?: { timeout_ms: number };
  schema: 'comet.project.v1';
  default_workflow: CometProjectWorkflow;
  workflows?: CometProjectWorkflow[];
  ambient_resume: boolean;
  claude_instructions?: WorkflowClaudeInstructions;
  change_walkthrough?: boolean;
  git?: { provider: 'auto' | 'github' | 'gitlab' | 'gitcode' };
  hook?: WorkflowHookProjectConfig;
  memory?: WorkflowMemoryProjectConfig;
  knowledge?: WorkflowKnowledgeProjectConfig;
  native?: WorkflowNativeProjectConfig;
  classic?: WorkflowClassicProjectConfig;
}

export interface WorkflowGlobalConfig extends Omit<
  WorkflowProjectConfig,
  'schema' | 'change_walkthrough' | 'claude_instructions'
> {
  schema: 'comet.global.v1';
}

export interface WorkflowNativeEnabledProjectConfig extends WorkflowProjectConfig {
  native: WorkflowNativeProjectConfig;
}

/**
 * A strict YAML document plus its normalized managed projection. `value`
 * retains unknown extension fields for lossless read-modify-write updates.
 */
export interface ParsedWorkflowProjectConfigDocument {
  value: Record<string, unknown>;
  git?: WorkflowProjectConfig['git'];
  config: WorkflowProjectConfig | null;
  ambient_resume: boolean;
  claude_instructions?: WorkflowClaudeInstructions;
  change_walkthrough: boolean;
  memory?: WorkflowMemoryProjectConfig;
  knowledge?: WorkflowKnowledgeProjectConfig;
  native?: WorkflowNativeProjectConfig;
  classic?: WorkflowClassicProjectConfig;
}

export type WorkflowNodeKind = 'control' | 'producer' | 'action' | 'handoff' | 'guardrail';

export type WorkflowNodeOperation = 'require' | 'augment' | 'override' | 'disable';

export type WorkflowBindingOperation = 'default' | WorkflowNodeOperation;

export type WorkflowEnforcementLevel = 'guarded' | 'handoff-guarded' | 'evidence-only' | 'advisory';

export type OutputValidationKind =
  'evidence-only' | 'artifact-exists' | 'artifact-structured' | 'semantic' | 'state-transition';

export interface WorkflowArtifactSchema {
  id: string;
  kind: 'file' | 'directory' | 'state' | 'report';
  required: boolean;
  paths: string[];
  pathBase?: 'project' | 'native-root' | 'classic-openspec-root' | 'classic-superpowers-root';
  validations: OutputValidationKind[];
}

export interface WorkflowEvidenceSchema {
  id: string;
  required: boolean;
}

export interface WorkflowOutputSchema {
  id: string;
  description: string;
  artifacts: WorkflowArtifactSchema[];
  evidence: WorkflowEvidenceSchema[];
}

export interface WorkflowSkillBindingInput {
  skill: string;
  operation?: WorkflowBindingOperation;
  reason?: string;
  scope?: 'main' | 'handoff' | 'review';
  enforcement?: WorkflowEnforcementLevel;
}

export interface WorkflowSkillBinding {
  skill: string;
  operation: WorkflowBindingOperation;
  reason?: string;
  scope: 'main' | 'handoff' | 'review';
  enforcement: WorkflowEnforcementLevel;
}

export interface WorkflowGuardrail {
  id: string;
  label: string;
  validation: OutputValidationKind;
}

export interface WorkflowNodeTemplate {
  id: string;
  label: string;
  kind: WorkflowNodeKind;
  responsibility: string;
  optional?: boolean;
  implementation: WorkflowSkillBindingInput & {
    operation: WorkflowBindingOperation;
    scope: 'main' | 'handoff' | 'review';
  };
  requiredSkillCalls?: WorkflowSkillBindingInput[];
  augmentations?: WorkflowSkillBindingInput[];
  satisfies?: string[];
  disabled?: boolean;
  operations: WorkflowNodeOperation[];
  outputSchemas: string[];
  guardrails: WorkflowGuardrail[];
}

export interface WorkflowNodePatch {
  implementation?: WorkflowSkillBindingInput;
  requiredSkillCalls?: WorkflowSkillBindingInput[];
  augmentations?: WorkflowSkillBindingInput[];
  outputSchemas?: string[];
  satisfies?: string[];
  disabled?: boolean;
}

export interface WorkflowDefinitionInput {
  kind: WorkflowKind;
  name: string;
  goal: string;
  nodes?: Record<string, WorkflowNodePatch>;
  customNodes?: WorkflowNodeTemplate[];
  outputSchemas?: WorkflowOutputSchema[];
}

export interface WorkflowNodeProtocol extends WorkflowNodeTemplate {
  implementation: WorkflowSkillBinding;
  requiredSkillCalls: WorkflowSkillBinding[];
  augmentations: WorkflowSkillBinding[];
  satisfies: string[];
  disabled: boolean;
}

export interface WorkflowEdge {
  from: string;
  to: string | null;
  condition: 'success' | 'failure' | 'pause';
}

export interface WorkflowStateSpec {
  kind: 'comet-overlay' | 'native-change' | 'workflow-run';
  statePath: string;
  pathBase?: 'project' | 'native-root' | 'classic-openspec-root' | 'classic-superpowers-root';
  currentNodeField: string;
  completedNodesField: string;
  evidenceField: string;
}

export interface WorkflowEvalSpec {
  id: string;
  expectedNodeOrder: string[];
  requiredOutputSchemas: string[];
}

export interface WorkflowProtocol {
  schemaVersion: 1;
  kind: WorkflowKind;
  name: string;
  goal: string;
  nodes: WorkflowNodeProtocol[];
  edges: WorkflowEdge[];
  outputSchemas: WorkflowOutputSchema[];
  state: WorkflowStateSpec;
  evals: WorkflowEvalSpec[];
}

export interface NormalizedWorkflowDefinition {
  input: WorkflowDefinitionInput;
  protocol: WorkflowProtocol;
  requiredSkills: string[];
  sourceSkills: string[];
}

export interface WorkflowValidationFinding {
  code:
    | 'unknown-node'
    | 'unsupported-operation'
    | 'control-node-override'
    | 'producer-missing-output-schema'
    | 'missing-output-schema'
    | 'orphan-output-schema'
    | 'duplicate-node'
    | 'disabled-required-node';
  message: string;
  nodeId?: string;
  skill?: string;
}

export interface WorkflowValidationResult {
  valid: boolean;
  findings: WorkflowValidationFinding[];
}
