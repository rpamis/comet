import path from 'path';
import {
  COMET_RESUME_PROBE_SCHEMA_VERSION,
  resolveCometEntryResumeProbe,
  type CometEntryResumeProbeInput,
  type CometEntryResumeProbeResult,
} from '../../domains/comet-entry/resume-probe.js';
import { readWorkflowProjectConfigDocument } from '../../domains/workflow-contract/project-config-reader.js';
import { formatCliCommandArgs } from '../../domains/workflow-contract/output-envelope.js';

interface ResumeProbeOptions {
  utterance?: string;
  stdin?: boolean;
  json?: boolean;
  nonTrivialWork?: boolean;
  workflowWork?: boolean;
  alreadyInCometFlow?: boolean;
}

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
  }
  return Buffer.concat(chunks).toString('utf8');
}

function formatText(result: CometEntryResumeProbeResult): string {
  const lines = [
    `action: ${result.action}`,
    `confidence: ${result.confidence}`,
    `reason: ${result.reason}`,
  ];
  if (result.projectRoot) lines.push(`project: ${result.projectRoot}`);
  if (result.workflow) lines.push(`workflow: ${result.workflow}`);
  if (result.skill) lines.push(`skill: ${result.skill}`);
  if (result.entrySource) lines.push(`entry_source: ${result.entrySource}`);
  if (result.changeName) lines.push(`change: ${result.changeName}`);
  if (result.phase) lines.push(`phase: ${result.phase}`);
  if (result.nextCommand) lines.push(`next: ${result.nextCommand}`);
  if (result.resume) {
    const { projectRoot, kind, stepId, question, choices, instruction, commandArgs, skill } =
      result.resume;
    lines.push(`worktree: ${projectRoot}`, `resume: ${kind}`);
    if (stepId) lines.push(`step: ${stepId}`);
    if (question) lines.push(`ask user: ${question}`);
    if (choices?.length) lines.push(`options: ${choices.join(', ')}`);
    if (instruction) lines.push(instruction);
    if (skill) lines.push(`current skill: ${skill}`);
    if (commandArgs) lines.push(`continue with: ${formatCliCommandArgs(commandArgs)}`);
  }
  return `${lines.join('\n')}\n`;
}

async function resolveUtterance(options: ResumeProbeOptions): Promise<string> {
  if (options.stdin) return readStdin();
  return options.utterance ?? '';
}

export async function resolveProjectLanguage(projectPath: string): Promise<string> {
  try {
    const document = await readWorkflowProjectConfigDocument(projectPath, {
      allowPartialProject: true,
    });
    if (!document) return 'unknown';
    const language =
      document.config?.default_workflow === 'classic'
        ? document.classic?.language
        : (document.native?.language ?? document.classic?.language);
    return typeof language === 'string' && language.trim() ? language.trim() : 'unknown';
  } catch {
    return 'unknown';
  }
}

export async function resumeProbeCommand(
  targetPath: string,
  options: ResumeProbeOptions = {},
): Promise<void> {
  const projectPath = path.resolve(targetPath);
  const utterance = await resolveUtterance(options);
  const workflowWork = options.workflowWork !== false && options.nonTrivialWork !== false;
  const input: CometEntryResumeProbeInput = {
    schema_version: COMET_RESUME_PROBE_SCHEMA_VERSION,
    utterance,
    locale: await resolveProjectLanguage(projectPath),
    agent_context: {
      non_trivial_work: workflowWork,
      already_in_comet_flow: options.alreadyInCometFlow === true,
    },
  };
  const result = await resolveCometEntryResumeProbe(projectPath, input);
  process.stdout.write(options.json ? `${JSON.stringify(result, null, 2)}\n` : formatText(result));
}
