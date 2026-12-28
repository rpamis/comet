import {
  findHostingRequests,
  hostingRequestNumber,
  readHostingRequest,
  type HostingRequest,
} from '../../platform/process/git-hosting.js';
import { runExternalCommand } from '../../platform/process/external-command.js';
import { readWorkflowProjectConfig } from '../workflow-contract/project-config-reader.js';
import {
  assertNativePriorPush,
  finishNativePullRequest,
  nativeHosting,
  nativeHostingIdentity,
} from './native-pull-request-finish.js';

export type SdkGitDeliveryOperation = 'inspect' | 'find' | 'verify' | 'push' | 'create';

export interface SdkGitDeliveryInput {
  operation: SdkGitDeliveryOperation;
  workflow?: 'native' | 'classic';
  projectRoot: string;
  configRoot: string;
  remote: string;
  baseBranch: string;
  headBranch: string;
  headSha: string;
  expectedTarget?: string;
  confirmed?: boolean;
  url?: string;
  changeName?: string;
}

function assertDeliveryBranch(projectRoot: string, branch: string) {
  if (!branch || branch.startsWith('-')) throw new Error('A Git delivery branch is required');
  runExternalCommand('git', ['check-ref-format', `refs/heads/${branch}`], { cwd: projectRoot });
}

/**
 * SDK Git delivery is separate from completed Archive receipts. The Agent owns
 * user approval; this entry resolves, observes and verifies the exact approved
 * provider, repository and refs. Push and create require separate explicit authorization.
 */
export async function sdkGitDelivery(input: SdkGitDeliveryInput) {
  const { operation, projectRoot, configRoot, remote, baseBranch, headBranch } = input;
  const workflow = input.workflow ?? 'native';
  if (workflow !== 'native' && workflow !== 'classic') throw new Error('Invalid delivery workflow');
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/u.test(remote))
    throw new Error('Select a configured Git remote name');
  for (const branch of [baseBranch, headBranch]) assertDeliveryBranch(projectRoot, branch);
  if (baseBranch === headBranch) throw new Error('Source and target branches must differ');
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/iu.test(input.headSha))
    throw new Error('The exact delivery head commit SHA is required');
  const headSha = input.headSha.toLowerCase();
  const config = await readWorkflowProjectConfig(configRoot);
  if (!config) throw new Error('The owning Comet project configuration is missing');
  const repo = nativeHosting({ projectRoot, configRoot, remote });
  const hostingIdentity = nativeHostingIdentity(repo);
  const approvalTarget = JSON.stringify([
    workflow,
    remote,
    hostingIdentity,
    baseBranch,
    headBranch,
    headSha,
  ]);
  const target = {
    workflow,
    remote,
    provider: repo.provider,
    hostingIdentity,
    host: repo.host,
    repository: repo.path,
    baseBranch,
    headBranch,
    headSha,
    approvalTarget,
  };
  if (operation === 'inspect') return target;
  if (input.expectedTarget !== approvalTarget)
    throw new Error(
      'Git delivery target changed or was not inspected; review the destination again',
    );
  const options = {
    projectRoot,
    configRoot,
    remote,
    hostingIdentity,
    baseBranch,
    headBranch,
    headSha,
  };
  if (operation === 'push') {
    if (!input.confirmed) throw new Error('Pushing requires explicit user confirmation');
    const ref = `refs/heads/${headBranch}`;
    const local = runExternalCommand('git', ['rev-parse', '--verify', ref], {
      cwd: projectRoot,
    }).trim();
    if (local !== headSha)
      throw new Error('Local source branch changed; review the delivery again');
    const protocol = [
      '-c',
      'protocol.allow=never',
      '-c',
      'protocol.https.allow=always',
      '-c',
      'protocol.ssh.allow=always',
    ];
    const gitOptions = {
      cwd: projectRoot,
      timeoutMs: 30_000,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    };
    const remoteRef = runExternalCommand(
      'git',
      [...protocol, 'ls-remote', '--refs', remote, ref],
      gitOptions,
    ).trim();
    if (remoteRef === `${headSha}\t${ref}`)
      return { ...target, disposition: 'reused' as const, remoteVerified: true };
    if (remoteRef) {
      const [remoteSha, remoteBranch, ...extra] = remoteRef.split('\t');
      if (
        !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(remoteSha ?? '') ||
        remoteBranch !== ref ||
        extra.length
      )
        throw new Error('Remote source branch response could not be verified');
    }
    nativeHosting(options);
    runExternalCommand(
      'git',
      [
        ...protocol,
        'push',
        '--no-follow-tags',
        '--recurse-submodules=check',
        '--porcelain',
        remote,
        `${headSha}:${ref}`,
      ],
      {
        ...gitOptions,
        timeoutMs: 60_000,
      },
    );
    assertNativePriorPush(options);
    return { ...target, disposition: 'pushed' as const, remoteVerified: true };
  }
  const verify = (number: number): HostingRequest => {
    // Recheck the local binding at the independent read boundary.
    const current = nativeHosting(options);
    const request = readHostingRequest(projectRoot, current, number);
    if (
      !request ||
      request.headRefName !== headBranch ||
      request.baseRefName !== baseBranch ||
      request.headRefOid !== headSha ||
      (request.state !== 'OPEN' && request.state !== 'MERGED')
    )
      throw new Error(
        'Request repository, source/target, head commit or state does not match the approved target',
      );
    return request;
  };
  if (operation === 'verify') {
    const number = input.url && hostingRequestNumber(input.url, repo);
    if (!number) throw new Error('Request URL does not belong to the selected hosting repository');
    return { ...target, pullRequest: verify(number), remoteVerified: true };
  }
  if (operation === 'create' && (!input.confirmed || !input.changeName?.trim()))
    throw new Error('Creating a request requires explicit user confirmation and a change name');
  const matches = findHostingRequests(
    projectRoot,
    nativeHosting(options),
    headBranch,
    baseBranch,
  ).filter(
    (request) =>
      request.state === 'OPEN' || (request.state === 'MERGED' && request.headRefOid === headSha),
  );
  if (matches.length > 1)
    throw new Error(
      'Multiple requests match the source and target; inspect them without creating another',
    );
  if (matches.length === 1) {
    const pullRequest = verify(matches[0]!.number);
    return {
      ...target,
      ...(operation === 'create' ? { disposition: 'reused' as const } : {}),
      pullRequest,
      remoteVerified: true,
    };
  }
  if (operation === 'find') return { ...target, pullRequest: null };
  // Never push or let a hosting provider implicitly choose a different head.
  assertNativePriorPush(options);
  const result = finishNativePullRequest({
    ...options,
    changeName: input.changeName!.trim(),
    transactionId: `sdk:${input.changeName!.trim()}:${headSha}`,
    config: workflow === 'native' ? (config.native?.finish?.pull_request ?? null) : null,
  });
  const record = result.pullRequest;
  const pullRequest: HostingRequest = {
    number: record.number,
    url: record.url,
    isCrossRepository: false,
    baseRefName: record.baseBranch,
    headRefName: record.headBranch,
    headRefOid: record.headSha,
    state: record.state,
  };
  return { ...target, disposition: result.disposition, pullRequest, remoteVerified: true };
}
