import type { RuntimeValue } from '../engine/runtime.js';
import type { ClassicWorkflowApplication } from './classic-sdk-application.js';
import {
  prepareChild,
  buildChild,
  verifyChild,
  integrateChild,
  archiveChild,
  startClassicChildren,
  nextClassicChildren,
  allClassicChildrenIntegrated,
} from './classic-supervisor-model.js';
import { classicSupervisorRevisionValidator } from './classic-supervisor-plan.js';
import {
  classicSupervisorValidator,
  classicSupervisorParentValidator,
} from './classic-supervisor-evidence.js';

/** Opt-in only. The definition for existing full, hotfix and tweak Runs remains unchanged. */
export function withClassicSupervisor(
  base: ClassicWorkflowApplication,
): ClassicWorkflowApplication {
  const verify = base.workflow.steps['full.verify.run'];
  const schema = verify.outputSchema as { properties: Record<string, RuntimeValue> };
  const validator = {
    id: classicSupervisorValidator.id,
    version: classicSupervisorValidator.version,
  };
  return {
    ...base,
    validators: [...base.validators, classicSupervisorValidator, classicSupervisorParentValidator],
    workflow: {
      ...base.workflow,
      commands: {
        ...base.workflow.commands,
        'revise-supervisor': {
          stepId: 'full.open',
          validator: {
            id: classicSupervisorRevisionValidator.id,
            version: classicSupervisorRevisionValidator.version,
          },
        },
      },
      steps: {
        ...base.workflow.steps,
        'full.verify.run': {
          ...verify,
          validator: {
            id: classicSupervisorParentValidator.id,
            version: classicSupervisorParentValidator.version,
          },
          outputSchema: {
            ...schema,
            properties: { ...schema.properties, supervisor: { type: 'object' } },
          },
        },
        [prepareChild]: { type: 'call_tool', ref: 'classic-supervisor-prepare', validator },
        [buildChild]: { type: 'handoff', ref: 'classic-supervisor-builder', validator },
        [verifyChild]: { type: 'handoff', ref: 'classic-supervisor-verifier', validator },
        [integrateChild]: { type: 'handoff', ref: 'classic-supervisor-integrate', validator },
        [archiveChild]: { type: 'call_tool', ref: 'classic-supervisor-child-archive', validator },
      },
      transitions: [
        ...(base.workflow.transitions ?? []),
        { from: 'full.build.plan.evidence', to: prepareChild },
        { from: prepareChild, to: buildChild },
        { from: buildChild, to: buildChild },
        { from: buildChild, to: verifyChild },
        { from: verifyChild, to: verifyChild },
        { from: verifyChild, to: buildChild },
        { from: verifyChild, to: integrateChild },
        { from: integrateChild, to: integrateChild },
        { from: integrateChild, to: archiveChild },
        { from: archiveChild, to: integrateChild },
        { from: archiveChild, to: prepareChild },
        { from: archiveChild, to: 'full.build.execute' },
      ],
    },
    transitionHandler: {
      ...base.transitionHandler,
      apply({ run, event }) {
        if (event.kind === 'action-outcome' && event.stepId.startsWith('supervisor.child.')) {
          if (event.outcome.status !== 'succeeded')
            throw new Error('Classic Supervisor requires an explicit Child report');
          return { state: run.state!, next: nextClassicChildren(run, event) };
        }
        const result = base.transitionHandler.apply({ run, event });
        if (
          event.stepId === 'full.build.plan.evidence' &&
          result.next.includes('full.build.execute') &&
          !allClassicChildrenIntegrated(run)
        )
          return { state: result.state, next: startClassicChildren(run) };
        return result;
      },
    },
  };
}
