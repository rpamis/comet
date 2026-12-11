import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { AgentWorkflowLink } from '../comet-agent/index.js';
import { readClassicSdkRunRecord } from '../comet-classic/classic-sdk-state-store.js';
import { loadOwnedNativeSdkRuntime } from '../comet-native/native-runtime-ownership.js';
import { readNativeSdkRunRecord } from '../comet-native/native-sdk-state-store.js';
import {
  createRuntime,
  RuntimeProtocolError,
  type RuntimeWait,
  type WorkflowRun,
} from '../engine/runtime.js';
import { loadWorkflowApplication } from '../workflow-application/index.js';
import { readWorkflowApplicationRunRecord } from '../workflow-application/application-run-record.js';
import { readSdkChangeOwner, SDK_APPLICATIONS } from '../workflow-contract/change-runtime-owner.js';
import { sanitizeApplicationObservation } from './application-observation-values.js';
import { sameDashboardPath } from './workspace.js';

export class DashboardAgentRequestError extends Error {
  constructor(
    readonly statusCode: number,
    message: string,
  ) {
    super(message);
  }
}

export function requiredAgentString(input: Record<string, unknown>, field: string): string {
  const value = input[field];
  if (typeof value !== 'string' || !value.trim())
    throw new DashboardAgentRequestError(400, `Invalid Agent ${field}`);
  return value;
}

export function readAgentWorkflowLink(input: Record<string, unknown>): AgentWorkflowLink {
  const { workflow } = input;
  const runId = requiredAgentString(input, 'runId');
  if (runId !== runId.trim() || runId.includes('\0'))
    throw new DashboardAgentRequestError(400, 'Invalid Agent Run ID');
  if (workflow === 'native' || workflow === 'classic') return { workflow, runId };
  if (workflow === 'application') {
    const applicationId = requiredAgentString(input, 'applicationId');
    if (!/^[a-z][a-z\d]*(?:[.-][a-z\d]+)*$/u.test(applicationId))
      throw new DashboardAgentRequestError(400, 'Invalid Agent application ID');
    return { workflow, runId, applicationId };
  }
  throw new DashboardAgentRequestError(400, 'Select a Comet workflow.');
}

async function observeRun(projectRoot: string, link: AgentWorkflowLink) {
  const { workflow, runId } = link;
  try {
    if (workflow === 'application') {
      const record = await readWorkflowApplicationRunRecord(projectRoot, link.applicationId, runId);
      if (record && sameDashboardPath(record.application.projectRoot, projectRoot))
        return { run: record.run, application: record.application };
    } else {
      const owner = await readSdkChangeOwner(projectRoot, workflow, runId, { readOnly: true });
      if (owner?.runId === runId) {
        if (!SDK_APPLICATIONS.includes(owner.application as (typeof SDK_APPLICATIONS)[number])) {
          const record = await readWorkflowApplicationRunRecord(
            projectRoot,
            owner.application,
            runId,
          );
          if (record && sameDashboardPath(record.application.projectRoot, projectRoot))
            return { run: record.run, application: record.application };
        } else {
          const record = await (workflow === 'native'
            ? readNativeSdkRunRecord(projectRoot, runId)
            : readClassicSdkRunRecord(projectRoot, runId));
          if (record)
            return { run: record, nativeOwner: workflow === 'native' ? owner : undefined };
        }
      }
    }
  } catch (error) {
    if (error instanceof RuntimeProtocolError && error.code === 'INVALID_REQUEST')
      throw new DashboardAgentRequestError(400, 'Invalid Comet Run identity.');
    throw new DashboardAgentRequestError(409, 'The original Comet Run could not be verified.');
  }
  throw new DashboardAgentRequestError(
    404,
    'The original Comet Run was not found in this workspace.',
  );
}

type ObservedRun = Awaited<ReturnType<typeof observeRun>>;

function canDecide(observed: ObservedRun, wait: RuntimeWait) {
  // Other built-in waits can require command-specific preflight or recovery.
  return (
    observed.application?.base === 'standalone' ||
    Boolean(
      observed.nativeOwner && ['shape.confirm', 'supervisor.shape.confirm'].includes(wait.stepId),
    )
  );
}

function observeOnly(run: WorkflowRun) {
  return (
    run.actions.some(({ status }) => status === 'running' || status === 'unknown') ||
    !['waiting', 'running'].includes(run.status)
  );
}

function workflowView(link: AgentWorkflowLink, observed: ObservedRun) {
  const { run } = observed;
  const blocked = observeOnly(run);
  return {
    workflow: link,
    status: run.status,
    revision: run.revision,
    observeOnly: blocked,
    waits: run.waits.map((wait) => ({
      id: wait.id,
      stepId: wait.stepId,
      status: wait.status,
      proposal: sanitizeApplicationObservation(wait.proposal),
      proposalHash: wait.proposalHash,
      choices: wait.choices,
      canDecide: !blocked && wait.status === 'pending' && canDecide(observed, wait),
      decision: wait.decision && { choice: wait.decision.choice },
    })),
  };
}

export async function readAgentWorkflow(projectRoot: string, link: AgentWorkflowLink) {
  return workflowView(link, await observeRun(projectRoot, link));
}

export async function decideAgentWorkflow(
  projectRoot: string,
  link: AgentWorkflowLink,
  input: Record<string, unknown>,
) {
  const waitId = requiredAgentString(input, 'waitId');
  const proposalHash = requiredAgentString(input, 'proposalHash');
  const choice = requiredAgentString(input, 'choice');
  const { revision } = input;
  if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0)
    throw new DashboardAgentRequestError(400, 'Invalid Comet Run revision.');
  const observed = await observeRun(projectRoot, link);
  const { run } = observed;
  const wait = run.waits.find(({ id }) => id === waitId);
  if (wait?.decision?.proposalHash === proposalHash && wait.decision.choice === choice)
    return workflowView(link, observed);
  if (
    !wait ||
    wait.status !== 'pending' ||
    wait.proposalHash !== proposalHash ||
    !wait.choices.includes(choice) ||
    revision !== run.revision ||
    observeOnly(run) ||
    !canDecide(observed, wait)
  )
    throw new DashboardAgentRequestError(
      409,
      'This decision cannot be submitted to the original Comet Wait. Recheck the Run.',
    );
  try {
    let runtime;
    if (observed.application) {
      const application = await loadWorkflowApplication({
        file: path.join(observed.application.packageRoot, 'application.json'),
        projectRoot,
        runId: run.runId,
        expectedIdentity: observed.application,
      });
      runtime = createRuntime({ ...application.implementation, store: application.store });
    } else {
      ({ runtime } = await loadOwnedNativeSdkRuntime(projectRoot, link.runId, {
        owner: observed.nativeOwner,
      }));
    }
    const updated = await runtime.resolveWait({
      runId: run.runId,
      waitId,
      proposalHash,
      expectedRevision: revision,
      choice,
      decisionId: randomUUID(),
    });
    return workflowView(link, { ...observed, run: updated });
  } catch {
    // Read the original receipt before reporting an ambiguous response. Never resubmit the decision.
    const current = await observeRun(projectRoot, link);
    const decision = current.run.waits.find(({ id }) => id === waitId)?.decision;
    if (decision?.proposalHash === proposalHash && decision.choice === choice)
      return workflowView(link, current);
    throw new DashboardAgentRequestError(
      409,
      'The original Comet Wait has no matching decision receipt. Recheck the Run.',
    );
  }
}
