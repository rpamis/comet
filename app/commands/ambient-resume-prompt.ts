import { select } from '@inquirer/prompts';
import type {
  ParsedWorkflowProjectConfigDocument,
  WorkflowClaudeInstructions,
} from '../../domains/workflow-contract/types.js';
import { t } from './i18n.js';
import type { ProjectScopeMode } from './project-scope-selection.js';

export type AmbientResumeMode = 'on' | 'off';
type AmbientResumeOptions = { ambientResume?: AmbientResumeMode; yes?: boolean; json?: boolean };

export async function projectAmbientResume(
  options: AmbientResumeOptions,
  lang: string,
  document: ParsedWorkflowProjectConfigDocument | null,
  scope: ProjectScopeMode | 'init' = 'init',
): Promise<boolean> {
  // The runtime reader supplies true for legacy documents without an explicit choice.
  const configured = document?.value.ambient_resume !== undefined && document.ambient_resume;
  const mode =
    scope === 'all-projects'
      ? options.ambientResume
      : await selectAmbientResume(options, lang, scope, configured);
  return mode === undefined ? configured : mode === 'on';
}

export async function selectAmbientResume(
  options: AmbientResumeOptions,
  lang: string,
  scope: ProjectScopeMode | 'init',
  enabled = false,
): Promise<AmbientResumeMode | undefined> {
  if (options.ambientResume || options.yes || options.json) return options.ambientResume;

  const all = scope === 'all-projects';
  const offLabel = scope === 'init' && !enabled ? 'ambientResumeOff' : 'ambientResumeRemove';
  console.log(t(lang, 'ambientResumeDescription'));
  const mode = await select<AmbientResumeMode | 'keep'>({
    message: t(lang, all ? 'ambientResumeAllPrompt' : 'ambientResumePrompt'),
    choices: [
      ...(all ? [{ name: t(lang, 'ambientResumeKeep'), value: 'keep' as const }] : []),
      { name: t(lang, offLabel), value: 'off' },
      { name: t(lang, 'ambientResumeOn'), value: 'on' },
    ],
    default: all ? 'keep' : enabled ? 'on' : 'off',
  });
  return mode === 'keep' ? undefined : mode;
}

type ClaudeInstructionsOptions = AmbientResumeOptions & {
  claudeInstructions?: WorkflowClaudeInstructions;
};

/**
 * Asks only right after the interactive Ambient Resume question. Undefined means no file
 * choice was saved or made; callers then use claude_md.
 */
export async function projectClaudeInstructions(
  options: ClaudeInstructionsOptions,
  lang: string,
  document: ParsedWorkflowProjectConfigDocument | null,
  scope: ProjectScopeMode | 'init',
  target: { ambientResume: boolean; platformIds: readonly string[] },
): Promise<WorkflowClaudeInstructions | undefined> {
  const configured = document?.claude_instructions;
  if (options.claudeInstructions) return options.claudeInstructions;
  if (
    scope === 'all-projects' ||
    options.ambientResume ||
    options.yes ||
    options.json ||
    !target.ambientResume ||
    !target.platformIds.includes('claude')
  ) {
    return configured;
  }
  return select<WorkflowClaudeInstructions>({
    message: t(lang, 'claudeInstructionsPrompt'),
    choices: [
      { name: t(lang, 'claudeInstructionsClaudeMd'), value: 'claude_md' },
      { name: t(lang, 'claudeInstructionsAgentsMd'), value: 'agents_md' },
    ],
    default: configured ?? 'claude_md',
  });
}
