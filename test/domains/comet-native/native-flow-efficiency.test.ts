import { fixtureAcceptanceReview } from '../../helpers/native-builder-acceptance-review.js';
import { fillNativeEnumPlaceholders } from '../../helpers/native-enum-template.js';
import { describe, expect, it } from 'vitest';

import { buildNativePortableAcceptance } from '../../../domains/comet-native/native-portable-acceptance.js';
import { nativePortableContinuation } from '../../../domains/comet-native/native-portable-continuation.js';
import { projectNativeSupervisorTask } from '../../../domains/comet-native/native-supervisor-model.js';
import {
  applyNativeVerifierEnvelope,
  confirmNativePortableAcceptance,
  prepareNativePortableShapeConfirmation,
  reserveNativeVerifierAttempt,
  submitNativeBuilderCandidate,
} from '../../../domains/comet-native/native-loop-runtime.js';
import { createNativePortableState } from '../../../domains/comet-native/native-portable-state.js';
import {
  createNativeRunnerChannel,
  type NativeTrustedVerifierEnvelope,
} from '../../../domains/comet-native/native-runner-protocol.js';
import { parseNativeRunnerInput } from '../../../domains/comet-native/native-runner-input.js';
import {
  NATIVE_ACCEPTANCE_REVIEW_STATUSES,
  NATIVE_BUILDER_CHECK_RESULTS,
  NATIVE_VERIFIER_ACCEPTANCE_RESULTS,
  NATIVE_VERIFIER_VERDICTS,
  nativeEnumPlaceholder,
} from '../../../domains/comet-native/native-input-enum.js';
import type { NativePortableState } from '../../../domains/comet-native/native-portable-types.js';

function confirmedState(name: string, ids = ['A1', 'A2']): NativePortableState {
  const acceptance = ids.map((id) => ({
    id,
    source: 'brief.md',
    text: `${id} behavior works.`,
  }));
  const shape = prepareNativePortableShapeConfirmation({
    state: createNativePortableState({ name, language: 'en' }),
    acceptance,
  });
  return confirmNativePortableAcceptance({ state: shape, acceptance });
}

function builderCandidate(
  state: NativePortableState,
  runner: ReturnType<typeof createNativeRunnerChannel>,
  review: object | null = {
    status: 'passed',
    summary: 'A separate read-only review passed.',
    reviewerExecutionRef: 'reviewer-1',
  },
): NativePortableState {
  return submitNativeBuilderCandidate({
    state,
    input: {
      identity: runner.captureExecutionIdentity({
        identityProvider: 'test-host',
        executionRef: `builder-${state.loop.iteration}`,
      }),
      candidateId: `candidate-${state.loop.iteration}`,
      summary: 'Implemented the candidate.',
      addressedAcceptanceIds: state.acceptance.map(({ id }) => id),
      acceptanceReview: fixtureAcceptanceReview(state.acceptance.map(({ id }) => id)),
      review: review as never,
    },
  });
}

function verifierEnvelope(
  runner: ReturnType<typeof createNativeRunnerChannel>,
  state: NativePortableState,
  verdict: 'pass' | 'fail',
  failedIds: string[] = [],
): NativeTrustedVerifierEnvelope<unknown> {
  return runner.envelopeVerifierResponse({
    candidateId: state.builder_handoff!.candidate_id,
    identity: runner.captureExecutionIdentity({
      identityProvider: 'test-host',
      executionRef: `verifier-${state.loop.iteration}-${state.loop.attempt}`,
    }),
    payload: {
      kind: 'final-result',
      result: {
        iteration: state.loop.iteration,
        attempt: state.loop.attempt,
        verdict,
        acceptance: state.acceptance
          .filter(({ result }) => result === 'pending')
          .map(({ id }) => ({
            id,
            result: failedIds.includes(id) ? 'failed' : 'passed',
            reason: failedIds.includes(id)
              ? 'The behavior is missing.'
              : 'The behavior was observed.',
          })),
        risks: [],
        summary: verdict === 'pass' ? 'All behavior passed.' : 'A behavior is missing.',
      },
    },
  });
}

describe('Native flow efficiency plan', () => {
  it.each(['builder', 'verifier'] as const)(
    'keeps %s child context in its own worktree and phase',
    (role) => {
      const task = {
        role,
        child: 'api',
        projectRoot: '/fixture/child',
        baseCommit: 'a'.repeat(40),
        runId: 'child-run',
      };
      const view = projectNativeSupervisorTask(task, 'parent', '/fixture/parent');
      expect(view.contextRequest.phase).toBe(role === 'verifier' ? 'verify' : 'build');
      expect(view.contextRequest.operation).toBe(role === 'verifier' ? 'verify' : 'edit');
      expect(view.contextRequest.instruction).toContain('conditions');
      expect(view.contextRequest.instruction).toContain('disabled');
      expect(view.contextRequest.commandArgs).toContain('/fixture/child');
      expect(view.contextRequest.commandArgs).not.toContain('/fixture/parent');
      expect(task).not.toHaveProperty('contextRequest');
    },
  );

  it('provides a snapshot request for Build and independent Verify without changing state', () => {
    const state = confirmedState('stage-context');
    const before = structuredClone(state);
    const build = nativePortableContinuation(state);
    expect(build.contextRequest).toMatchObject({ phase: 'build', contextMode: 'snapshot' });
    expect(build.contextRequest?.commandArgs).toEqual([
      'comet',
      'task',
      '.',
      '--task',
      '<original-task>',
      '--phase',
      'build',
      '--session',
      '<receiving-session-id>',
      '--context-mode',
      'snapshot',
      '--workflow',
      'native',
      '--change',
      'stage-context',
      '--json',
    ]);
    expect(state).toEqual(before);
    const verify = nativePortableContinuation(builderCandidate(state, createNativeRunnerChannel()));
    expect(verify.contextRequest).toMatchObject({ phase: 'verify', contextMode: 'snapshot' });
  });

  it('allows an ordinary Builder candidate without a mandatory pre-review', () => {
    const runner = createNativeRunnerChannel();
    const state = builderCandidate(confirmedState('no-pre-review'), runner, null);

    expect(state.phase).toBe('verify');
    expect(state.builder_handoff?.review).toBeNull();
    expect(reserveNativeVerifierAttempt(state).loop.next_action).toBe('await-verifier-result');
  });

  it('does not emit a review placeholder in the Builder input template', () => {
    const state = confirmedState('template-without-review', ['A1']);
    const continuation = nativePortableContinuation(state);
    const template = continuation.inputOptions[0]?.template as Record<string, unknown>;

    expect(template).toBeTruthy();
    expect(template).not.toHaveProperty('review');
  });

  it('prefills unchanged Builder evidence and highlights the repair scope', () => {
    const runner = createNativeRunnerChannel();
    const state = reserveNativeVerifierAttempt(
      builderCandidate(confirmedState('repair-template'), runner),
    );
    const failed = applyNativeVerifierEnvelope({
      state,
      envelope: verifierEnvelope(runner, state, 'fail', ['A1']),
      checks: [],
      maxVerifyFailures: 3,
    });
    const template = nativePortableContinuation(failed.state).inputOptions[0].template as {
      acceptance_review: Array<{ id: string; status: string; evidence: string[] }>;
    };
    expect(template.acceptance_review.find(({ id }) => id === 'A2')).toMatchObject({
      status: 'implemented-with-evidence',
      evidence: fixtureAcceptanceReview(['A2'])[0].evidence,
    });
    expect(template.acceptance_review.find(({ id }) => id === 'A1')?.status).toBe(
      'implemented-no-evidence',
    );
  });

  it('offers acceptance and workspace delivery in one bound decision', () => {
    const runner = createNativeRunnerChannel();
    const state = reserveNativeVerifierAttempt(
      builderCandidate(confirmedState('combined-delivery'), runner),
    );
    state.workspace = {
      isolation: 'branch',
      change_branch: 'fix/tiny',
      target_branch: 'master',
      finish: null,
    };
    const passed = applyNativeVerifierEnvelope({
      state,
      envelope: verifierEnvelope(runner, state, 'pass'),
      checks: [],
      maxVerifyFailures: 3,
    });
    const continuation = nativePortableContinuation(passed.state);
    const keep = continuation.commandAlternatives?.find(
      ({ name }) => name === 'accept-result-keep',
    );
    expect(keep?.commandArgs).toEqual(
      expect.arrayContaining([
        '--accept-result',
        '--finish',
        'keep',
        '--expected-state-version',
        String(passed.state.state_version),
      ]),
    );
    expect(continuation.userCommunication.message).toMatch(/keep|保留/iu);
  });

  it('pauses a fully blocked Supervisor instead of emitting a self-retrying next command', () => {
    const state = confirmedState('blocked-supervisor', ['A1']);
    const continuation = nativePortableContinuation(state, {
      schema: 'comet.native.children.v2',
      contractHash: 'contract-hash',
      confirmed: true,
      parentBranch: 'main',
      children: [
        {
          name: 'child-a',
          summary: 'Child A',
          dependsOn: [],
          covers: ['A1'],
          status: 'blocked',
          phase: null,
          projectRoot: null,
          message: 'Workspace preparation failed',
        },
      ],
      readyChildren: [],
      allDone: false,
      supervisorStateVersion: 4,
    });

    expect(continuation).toMatchObject({
      disposition: 'blocked',
      action: 'advance-children',
      commandArgs: null,
      requiredInputs: [],
      userCommunication: { required: true },
    });
  });

  it('keeps a needs-reverify child dispatchable instead of treating it as a hard blocker', () => {
    const state = confirmedState('reverify-supervisor', ['A1']);
    const continuation = nativePortableContinuation(state, {
      schema: 'comet.native.children.v2',
      contractHash: 'contract-hash',
      confirmed: true,
      parentBranch: 'main',
      children: [
        {
          name: 'child-a',
          summary: 'Child A',
          dependsOn: [],
          covers: ['A1'],
          status: 'needs-reverify',
          phase: null,
          projectRoot: null,
          message: 'Verifier was interrupted',
        },
      ],
      readyChildren: [],
      allDone: false,
      supervisorStateVersion: 5,
    });

    expect(continuation).toMatchObject({
      disposition: 'continue',
      commandArgs: ['comet', 'native', 'next', 'reverify-supervisor', '--summary', '<summary>'],
    });
  });

  it('emits a final Verifier response template listing every legal enum value', () => {
    const runner = createNativeRunnerChannel();
    const state = reserveNativeVerifierAttempt(
      builderCandidate(confirmedState('verifier-final-template'), runner),
    );
    const continuation = nativePortableContinuation(state);
    const option = continuation.inputOptions.find((candidate) => {
      const template = candidate.template as Record<string, unknown>;
      const response = template.response as Record<string, unknown> | undefined;
      return response?.kind === 'final-result';
    });

    expect(option).toBeDefined();
    const template = option!.template as {
      response: { result: { verdict: string; acceptance: Array<{ result: string }> } };
    };
    expect(template.response.result.verdict).toBe(nativeEnumPlaceholder(NATIVE_VERIFIER_VERDICTS));
    expect(template.response.result.acceptance[0].result).toBe(
      nativeEnumPlaceholder(NATIVE_VERIFIER_ACCEPTANCE_RESULTS),
    );
    expect(() =>
      parseNativeRunnerInput(fillNativeEnumPlaceholders(option!.template)),
    ).not.toThrow();
  });

  it('emits a Builder handoff template listing every legal enum value', () => {
    const continuation = nativePortableContinuation(confirmedState('builder-template'));
    const option = continuation.inputOptions.find((candidate) => {
      const template = candidate.template as Record<string, unknown> | null;
      return template?.kind === 'builder-handoff';
    });

    expect(option).toBeDefined();
    const template = option!.template as {
      checks: Array<{ result: string }>;
      acceptance_review: Array<{ status: string }>;
    };
    expect(template.checks[0].result).toBe(nativeEnumPlaceholder(NATIVE_BUILDER_CHECK_RESULTS));
    expect(template.acceptance_review[0].status).toBe(
      nativeEnumPlaceholder(NATIVE_ACCEPTANCE_REVIEW_STATUSES),
    );
  });

  it('rejects the same acceptance criterion duplicated across brief and Spec sources', () => {
    expect(() =>
      buildNativePortableAcceptance({
        briefMarkdown: '# Acceptance examples\n- shared\n',
        specs: [
          {
            capability: 'shared',
            source: 'specs/shared/spec.md',
            markdown: '### Scenario: shared\n',
          },
        ],
      }),
    ).toThrow('duplicate criterion');
  });

  it('finishes after one complete Verifier pass on a repaired candidate', () => {
    const runner = createNativeRunnerChannel();
    let state = reserveNativeVerifierAttempt(
      builderCandidate(confirmedState('repair-pass'), runner),
    );
    const failed = applyNativeVerifierEnvelope({
      state,
      envelope: verifierEnvelope(runner, state, 'fail', ['A1']),
      checks: [],
      maxVerifyFailures: 3,
    });
    state = reserveNativeVerifierAttempt(builderCandidate(failed.state, runner, null));
    const passed = applyNativeVerifierEnvelope({
      state,
      envelope: verifierEnvelope(runner, state, 'pass'),
      checks: [],
      maxVerifyFailures: 3,
    });

    expect(passed.state.phase).toBe('verify');
    expect(passed.state.verification_result).toBe('pass');
    expect(passed.state.loop.next_action).toBe('confirm-skill-coordinated-pass');
    expect(passed.state.acceptance.every(({ result }) => result === 'passed')).toBe(true);
  });

  it('keeps validate-only runner parsing side-effect free and leaves verdict fields absent', () => {
    const parsed = parseNativeRunnerInput({
      kind: 'builder-handoff',
      summary: 'Candidate summary.',
      addressed_acceptance_ids: ['A1'],
      acceptance_review: fixtureAcceptanceReview(['A1']),
      checks: [],
      known_limits: [],
      review: null,
    });

    expect(parsed).toMatchObject({ kind: 'builder-handoff', review: null });
  });
});
