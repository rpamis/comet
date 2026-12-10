import type { AgentContextVerification, AgentLearningState } from './types.js';

export type ProjectPolicyKind =
  'decision' | 'pattern' | 'procedure' | 'constraint' | 'failure-resolution';

export type ProjectPolicyActivation =
  | { readonly kind: 'context' }
  | { readonly kind: 'verification'; readonly commands: readonly AgentContextVerification[] }
  | { readonly kind: 'skill-candidate'; readonly reason: string };

export interface CompilableProjectPolicy {
  readonly kind: ProjectPolicyKind;
  readonly state: AgentLearningState;
  readonly verification: readonly AgentContextVerification[];
}

export function compileProjectPolicy(policy: CompilableProjectPolicy): ProjectPolicyActivation {
  if (
    policy.kind === 'constraint' &&
    policy.state === 'enforced' &&
    policy.verification.length > 0
  ) {
    return { kind: 'verification', commands: [...policy.verification] };
  }
  return { kind: 'context' };
}
