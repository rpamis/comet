import path from 'node:path';
import {
  readClassicSupervisorPlan,
  classicSupervisorRevisionValidator,
} from './classic-supervisor-plan.js';

import {
  createRuntime,
  RuntimeProtocolError,
  type RuntimeStore,
  type WorkflowRun,
} from '../engine/runtime.js';
import {
  COMET_CHANGE_OWNER_SCHEMA,
  readSdkChangeOwner,
  registerSdkChangeOwner,
} from '../workflow-contract/change-runtime-owner.js';
import { defineClassicAgentWorkflowApplication } from './classic-sdk-application.js';
import { createClassicSdkStateStore } from './classic-sdk-state-store.js';
import type { ClassicProfile, ClassicState } from './classic-state.js';
import { bindClassicSdkWorkspaceBaseline } from './classic-sdk-delivery-inputs.js';

/** Caller holds the Classic per-change ownership lock. */
export async function createClassicSdkRun(options: {
  projectRoot: string;
  name: string;
  profile: ClassicProfile;
  changeDir: string;
  initialState: ClassicState;
  recoverySourceHash?: string;
  recoverySource?: string;
  supervisorMode?: string;
}): Promise<WorkflowRun> {
  const changeDir = path.relative(options.projectRoot, options.changeDir).replaceAll('\\', '/');
  const supervisor = options.supervisorMode
    ? await readClassicSupervisorPlan(options.projectRoot, changeDir, options.supervisorMode)
    : undefined;
  const initialInput = {
    change: options.name,
    changeDir,
    ...(supervisor ? { supervisor } : {}),
    ...(options.recoverySourceHash ? { recoverySourceHash: options.recoverySourceHash } : {}),
    ...(options.recoverySource ? { recoverySource: options.recoverySource } : {}),
  };
  const input = options.recoverySourceHash
    ? initialInput
    : await bindClassicSdkWorkspaceBaseline(options.projectRoot, initialInput);
  const application = defineClassicAgentWorkflowApplication(options.profile, Boolean(supervisor));
  const persistentStore = createClassicSdkStateStore(options.projectRoot);
  const store: RuntimeStore<WorkflowRun> = {
    async read(runId) {
      const current = await persistentStore.read(runId);
      if (current && !(await readSdkChangeOwner(options.projectRoot, 'classic', runId))) {
        throw new RuntimeProtocolError(
          'RUN_OWNER_MISSING',
          `Classic SDK Run ${runId} 缺少归属记录`,
        );
      }
      return current;
    },
    async compareAndSwap(runId, expectedRevision, next) {
      if (expectedRevision === null) {
        if (runId !== options.name) throw new Error('Classic SDK Run ID and change name differ');
        await registerSdkChangeOwner(
          options.projectRoot,
          {
            schema: COMET_CHANGE_OWNER_SCHEMA,
            workflow: 'classic',
            change: options.name,
            format: 'sdk',
            application: `classic-${options.profile}`,
            runId,
          },
          { canonical: true },
        );
      }
      return persistentStore.compareAndSwap(runId, expectedRevision, next);
    },
  };
  const runtime = createRuntime({
    store,
    workflows: [application.workflow],
    transitionHandlers: [application.transitionHandler],
    evidenceValidators: application.evidenceValidators,
    validators: application.validators,
    commandValidators: supervisor ? [classicSupervisorRevisionValidator] : [],
  });
  return runtime.start({
    runId: options.name,
    workflow: { id: application.workflow.id, version: application.workflow.version },
    input,
    initialState: options.initialState,
  });
}
