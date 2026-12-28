import {
  hostingRepository,
  hostingRequestNumber,
  readHostingRequest,
  findHostingRequests,
  createHostingRequest,
  gitCodeTokenAvailable,
  type HostingRepository,
} from '../../platform/process/git-hosting.js';
import { gitProviderSetting } from '../workflow-contract/git-hosting-config.js';
import { runExternalCommand } from '../../platform/process/external-command.js';
import type { WorkflowNativePullRequestFinishConfig } from '../workflow-contract/types.js';

const GH_TIMEOUT_MS = 60_000;

export interface NativePullRequestRecord {
  number: number;
  url: string;
  baseBranch: string;
  headBranch: string;
  headSha: string;
  state: 'OPEN';
}

export interface NativePullRequestFinishOutcome {
  provider: 'github-fill' | 'gitlab' | 'gitcode' | 'repository-command';
  disposition: 'created' | 'reused';
  pullRequest: NativePullRequestRecord;
  remoteVerified: true;
}

export class NativePullRequestFinishError extends Error {
  constructor(
    message: string,
    readonly pullRequest: NativePullRequestRecord | null,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'NativePullRequestFinishError';
  }
}

interface ProviderPullRequestRecord {
  number: number;
  url: string;
  baseBranch: string;
  headBranch: string;
  headSha: string;
}

interface RepositoryCommandProviderOutput {
  schema: 'comet.native.pull-request-finish-result.v1';
  disposition: 'created' | 'reused';
  remoteVerified: true;
  pullRequest: ProviderPullRequestRecord;
}

function runGh(projectRoot: string, args: readonly string[]): string {
  try {
    return runExternalCommand('gh', args, { cwd: projectRoot, timeoutMs: GH_TIMEOUT_MS }).trim();
  } catch (error) {
    throw new Error(`gh ${args.join(' ')} failed: ${(error as Error).message}`, { cause: error });
  }
}

function jsonRecord(value: unknown, label: string): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${label} must be a JSON object`);
  }
  return value as Record<string, unknown>;
}

function parseJson(source: string, label: string): unknown {
  try {
    return JSON.parse(source) as unknown;
  } catch (error) {
    throw new Error(`${label} must be valid JSON`, { cause: error });
  }
}

function positiveInteger(value: unknown, label: string): number {
  if (!Number.isSafeInteger(value) || (value as number) < 1) {
    throw new Error(`${label} must be a positive integer`);
  }
  return value as number;
}

function nonEmptyString(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`${label} must be a non-empty string`);
  }
  return value;
}

function pullRequestUrl(value: unknown, label: string): string {
  const url = nonEmptyString(value, label);
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch (error) {
    throw new Error(`${label} must be an absolute HTTP URL`, { cause: error });
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error(`${label} must be an absolute HTTP URL`);
  }
  return url;
}

function gitObjectId(value: unknown, label: string): string {
  const objectId = nonEmptyString(value, label);
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/iu.test(objectId)) {
    throw new Error(`${label} must be a Git object ID`);
  }
  return objectId.toLowerCase();
}

function ghPullRequestRecord(value: unknown, label: string): NativePullRequestRecord {
  const record = jsonRecord(value, label);
  if (record.isCrossRepository !== false)
    throw new Error('Cross-repository pull request is not authorized');
  const state = nonEmptyString(record.state, `${label}.state`);
  if (state !== 'OPEN') throw new Error(`${label}.state must be OPEN`);
  return {
    number: positiveInteger(record.number, `${label}.number`),
    url: pullRequestUrl(record.url, `${label}.url`),
    baseBranch: nonEmptyString(record.baseRefName, `${label}.baseRefName`),
    headBranch: nonEmptyString(record.headRefName, `${label}.headRefName`),
    headSha: gitObjectId(record.headRefOid, `${label}.headRefOid`),
    state: 'OPEN',
  };
}

function providerPullRequestRecord(value: unknown): ProviderPullRequestRecord {
  const record = jsonRecord(value, 'pull request finish provider output.pullRequest');
  return {
    number: positiveInteger(
      record.number,
      'pull request finish provider output.pullRequest.number',
    ),
    url: pullRequestUrl(record.url, 'pull request finish provider output.pullRequest.url'),
    baseBranch: nonEmptyString(
      record.baseBranch,
      'pull request finish provider output.pullRequest.baseBranch',
    ),
    headBranch: nonEmptyString(
      record.headBranch,
      'pull request finish provider output.pullRequest.headBranch',
    ),
    headSha: gitObjectId(record.headSha, 'pull request finish provider output.pullRequest.headSha'),
  };
}

function parseRepositoryCommandOutput(source: string): RepositoryCommandProviderOutput {
  const output = jsonRecord(
    parseJson(source, 'pull request finish provider output'),
    'pull request finish provider output',
  );
  if (output.schema !== 'comet.native.pull-request-finish-result.v1') {
    throw new Error(
      'pull request finish provider output.schema must be comet.native.pull-request-finish-result.v1',
    );
  }
  if (output.disposition !== 'created' && output.disposition !== 'reused') {
    throw new Error('pull request finish provider output.disposition must be created or reused');
  }
  if (output.remoteVerified !== true) {
    throw new Error(
      'pull request finish provider did not confirm repository-owned remote verification',
    );
  }
  const pullRequest = providerPullRequestRecord(output.pullRequest);
  return {
    schema: 'comet.native.pull-request-finish-result.v1',
    disposition: output.disposition,
    remoteVerified: true,
    pullRequest,
  };
}

export function nativeHosting(options: {
  projectRoot: string;
  configRoot?: string;
  remote?: string;
  hostingIdentity?: string;
}): HostingRepository {
  const remote = options.remote ?? 'origin';
  const value = runExternalCommand('git', ['remote', 'get-url', remote], {
    cwd: options.projectRoot,
    timeoutMs: GH_TIMEOUT_MS,
  }).trim();
  const push = runExternalCommand('git', ['remote', 'get-url', '--push', '--all', remote], {
    cwd: options.projectRoot,
    timeoutMs: GH_TIMEOUT_MS,
  }).trim();
  if (push !== value) throw new Error('Git delivery remote fetch and push destinations differ');
  const repository = hostingRepository(
    value,
    gitProviderSetting(options.configRoot ?? options.projectRoot),
  );
  if (!repository) throw new Error('Unsupported or unknown Git hosting provider');
  if (options.hostingIdentity && options.hostingIdentity !== nativeHostingIdentity(repository))
    throw new Error('Approved Native Git hosting remote identity changed');
  return repository;
}

export function nativeHostingIdentity(repo: HostingRepository): string {
  const port = repo.sshPort ? `:${repo.sshPort}` : '';
  return `${repo.provider}:${repo.host}${port}/${repo.path}`;
}
export function assertNativePullRequestRemote(
  projectRoot: string,
  remote: string,
  hostingIdentity?: string,
  configRoot?: string,
): void {
  if (!hostingIdentity)
    throw new Error(
      'Native pull request requires a recorded Git hosting identity and renewed authorization',
    );
  nativeHosting({ projectRoot, remote, hostingIdentity, configRoot });
}
export function assertNativePullRequestHostingAvailable(
  projectRoot: string,
  remote: string,
): string {
  const repo = nativeHosting({ projectRoot, remote });
  const command = repo.provider === 'github' ? 'gh' : repo.provider === 'gitlab' ? 'glab' : 'curl';
  try {
    runExternalCommand(command, ['--version'], { timeoutMs: 10_000 });
  } catch (error) {
    throw new Error(`${command} is required for the selected Native workspace finish`, {
      cause: error,
    });
  }
  if (repo.provider === 'gitcode' && !gitCodeTokenAvailable()) {
    throw new Error('GitCode requires a valid GITCODE_TOKEN before workspace finish');
  }
  return nativeHostingIdentity(repo);
}

function nativeRequest(
  record: NonNullable<ReturnType<typeof readHostingRequest>>,
): NativePullRequestRecord {
  if (record.state !== 'OPEN') throw new Error('Native pull request must be OPEN');
  return {
    number: record.number,
    url: record.url,
    baseBranch: record.baseRefName,
    headBranch: record.headRefName,
    headSha: record.headRefOid,
    state: 'OPEN',
  };
}

export function observeNativePullRequest(options: {
  projectRoot: string;
  configRoot?: string;
  hostingIdentity?: string;
  remote?: string;
  baseBranch: string;
  headBranch: string;
}): NativePullRequestRecord | null {
  const repo = nativeHosting(options);
  if (repo.provider !== 'github') {
    const matches = findHostingRequests(
      options.projectRoot,
      repo,
      options.headBranch,
      options.baseBranch,
    ).filter((r) => r.state === 'OPEN');
    if (matches.length > 1)
      throw new Error('Multiple open pull requests match authorized branches');
    return matches.length === 0 ? null : nativeRequest(matches[0]);
  }
  const output = runGh(options.projectRoot, [
    'pr',
    'list',
    '--repo',
    repo.host + '/' + repo.path,
    '--state',
    'open',
    '--base',
    options.baseBranch,
    '--head',
    options.headBranch,
    '--limit',
    '2',
    '--json',
    'number,url,baseRefName,headRefName,headRefOid,state,isCrossRepository',
  ]);
  const parsed = parseJson(output, 'gh pr list output');
  if (!Array.isArray(parsed)) throw new Error('gh pr list output must be a JSON array');
  if (parsed.length > 1) {
    throw new Error(
      `Multiple open pull requests match ${options.headBranch} -> ${options.baseBranch}`,
    );
  }
  return parsed.length === 0 ? null : ghPullRequestRecord(parsed[0], 'gh pr list output[0]');
}

function verifyNativePullRequest(options: {
  projectRoot: string;
  configRoot?: string;
  hostingIdentity?: string;
  remote?: string;
  pullRequest: ProviderPullRequestRecord | NativePullRequestRecord;
  baseBranch: string;
  headBranch: string;
  headSha: string;
}): NativePullRequestRecord {
  const repo = nativeHosting(options);
  const expectedNumber = hostingRequestNumber(options.pullRequest.url, repo);
  if (expectedNumber !== options.pullRequest.number)
    throw new Error('Pull request does not belong to authorized repository');
  const output =
    repo.provider === 'github'
      ? runGh(options.projectRoot, [
          'pr',
          'view',
          '--repo',
          repo.host + '/' + repo.path,
          String(options.pullRequest.number),
          '--json',
          'number,url,baseRefName,headRefName,headRefOid,state,isCrossRepository',
        ])
      : null;
  const remote =
    output !== null
      ? ghPullRequestRecord(parseJson(output, 'gh pr view output'), 'gh pr view output')
      : nativeRequest(
          readHostingRequest(options.projectRoot, repo, expectedNumber!) ??
            (() => {
              throw new Error('Request repository mismatch');
            })(),
        );
  const expectedSha = gitObjectId(options.headSha, 'Native Archive head SHA');
  if (
    remote.number !== options.pullRequest.number ||
    hostingRequestNumber(remote.url, repo) !== expectedNumber
  ) {
    throw new NativePullRequestFinishError(
      'Pull request provider result does not match the remotely observed pull request',
      remote,
    );
  }
  if (remote.baseBranch !== options.baseBranch) {
    throw new NativePullRequestFinishError(
      `Pull request base branch mismatch: expected ${options.baseBranch}, got ${remote.baseBranch}`,
      remote,
    );
  }
  if (remote.headBranch !== options.headBranch) {
    throw new NativePullRequestFinishError(
      `Pull request head branch mismatch: expected ${options.headBranch}, got ${remote.headBranch}`,
      remote,
    );
  }
  if (remote.headSha !== expectedSha) {
    throw new NativePullRequestFinishError(
      `Pull request head SHA mismatch: expected ${expectedSha}, got ${remote.headSha}`,
      remote,
    );
  }
  return remote;
}

function bestEffortObserve(options: {
  projectRoot: string;
  remote?: string;
  baseBranch: string;
  headBranch: string;
}): NativePullRequestRecord | null {
  try {
    return observeNativePullRequest(options);
  } catch {
    return null;
  }
}

function providerInput(options: {
  projectRoot: string;
  changeName: string;
  transactionId: string;
  remote: string;
  baseBranch: string;
  headBranch: string;
  headSha: string;
  existingPullRequest: NativePullRequestRecord | null;
}): string {
  return JSON.stringify(
    {
      schema: 'comet.native.pull-request-finish-input.v1',
      projectRoot: options.projectRoot,
      change: {
        name: options.changeName,
        branch: options.headBranch,
        headSha: options.headSha,
      },
      target: { branch: options.baseBranch },
      remote: options.remote,
      transactionId: options.transactionId,
      existingPullRequest: options.existingPullRequest,
    },
    null,
    2,
  );
}

function createWithGithubFill(options: {
  projectRoot: string;
  remote?: string;
  baseBranch: string;
  headBranch: string;
  headSha: string;
  existingPullRequest: NativePullRequestRecord | null;
}): NativePullRequestFinishOutcome {
  let pullRequest = options.existingPullRequest;
  let disposition: 'created' | 'reused' = pullRequest ? 'reused' : 'created';
  if (!pullRequest) {
    try {
      const output = runGh(options.projectRoot, [
        'pr',
        'create',
        '--repo',
        nativeHosting(options).host + '/' + nativeHosting(options).path,
        '--base',
        options.baseBranch,
        '--head',
        options.headBranch,
        '--fill',
      ]);
      const url = output
        .split(/\r?\n/u)
        .map((line) => line.trim())
        .find((line) => /^https?:\/\//u.test(line));
      if (!url) throw new Error('GitHub CLI did not return a pull request URL');
      pullRequest = observeNativePullRequest(options);
      if (!pullRequest) {
        throw new Error('GitHub CLI created a pull request that could not be observed uniquely');
      }
      if (pullRequest.url !== url) {
        throw new NativePullRequestFinishError(
          'GitHub CLI returned a pull request URL that does not match the remotely observed pull request',
          pullRequest,
        );
      }
    } catch (error) {
      if (error instanceof NativePullRequestFinishError) throw error;
      const recovered = bestEffortObserve(options);
      if (!recovered) {
        throw new NativePullRequestFinishError((error as Error).message, null, { cause: error });
      }
      pullRequest = recovered;
      disposition = 'reused';
    }
  }
  let verified: NativePullRequestRecord;
  try {
    verified = verifyNativePullRequest({ ...options, pullRequest });
  } catch (error) {
    if (error instanceof NativePullRequestFinishError) throw error;
    throw new NativePullRequestFinishError(
      `Final GitHub pull request verification failed: ${(error as Error).message}`,
      pullRequest,
      { cause: error },
    );
  }
  return {
    provider: 'github-fill',
    disposition,
    pullRequest: verified,
    remoteVerified: true,
  };
}

function createWithRepositoryCommand(options: {
  projectRoot: string;
  changeName: string;
  transactionId: string;
  remote: string;
  baseBranch: string;
  headBranch: string;
  headSha: string;
  existingPullRequest: NativePullRequestRecord | null;
  config: WorkflowNativePullRequestFinishConfig;
}): NativePullRequestFinishOutcome {
  const [command, ...args] = options.config.command;
  let output: RepositoryCommandProviderOutput;
  try {
    const stdout = runExternalCommand(command, args, {
      cwd: options.projectRoot,
      timeoutMs: options.config.timeout_ms,
      input: `${providerInput(options)}\n`,
    }).trim();
    output = parseRepositoryCommandOutput(stdout);
  } catch (error) {
    if (error instanceof NativePullRequestFinishError) throw error;
    const recovered = bestEffortObserve(options) ?? options.existingPullRequest;
    throw new NativePullRequestFinishError(
      `Repository pull request finish provider failed: ${(error as Error).message}`,
      recovered,
      { cause: error },
    );
  }
  const providerRecord = { ...output.pullRequest, state: 'OPEN' as const };
  if (
    providerRecord.baseBranch !== options.baseBranch ||
    providerRecord.headBranch !== options.headBranch ||
    providerRecord.headSha !== gitObjectId(options.headSha, 'Native Archive head SHA')
  ) {
    const recovered = bestEffortObserve(options) ?? options.existingPullRequest;
    throw new NativePullRequestFinishError(
      'Repository pull request finish provider returned a pull request outside the authorized base, head, or head SHA',
      recovered,
    );
  }
  let verified: NativePullRequestRecord;
  try {
    verified = verifyNativePullRequest({ ...options, pullRequest: providerRecord });
  } catch (error) {
    if (error instanceof NativePullRequestFinishError) throw error;
    const recovered = bestEffortObserve(options) ?? options.existingPullRequest ?? providerRecord;
    throw new NativePullRequestFinishError(
      `Final repository pull request verification failed: ${(error as Error).message}`,
      recovered,
      { cause: error },
    );
  }
  return {
    provider: 'repository-command',
    disposition: output.disposition,
    pullRequest: verified,
    remoteVerified: true,
  };
}

export function finishNativePullRequest(options: {
  projectRoot: string;
  configRoot?: string;
  changeName: string;
  transactionId: string;
  remote: string;
  baseBranch: string;
  headBranch: string;
  headSha: string;
  config: WorkflowNativePullRequestFinishConfig | null;
  hostingIdentity?: string;
  recoveryOnly?: boolean;
  priorPullRequestUrl?: string | null;
}): NativePullRequestFinishOutcome {
  const existingPullRequest = observeNativePullRequest(options);
  if (options.recoveryOnly) {
    const repo = nativeHosting(options);
    if (
      !existingPullRequest ||
      (options.priorPullRequestUrl &&
        hostingRequestNumber(options.priorPullRequestUrl, repo) !== existingPullRequest.number)
    )
      throw new NativePullRequestFinishError(
        'Previous Native pull request creation is uncertain; renewed explicit authorization is required before another write',
        null,
      );
    return {
      provider: options.config
        ? 'repository-command'
        : repo.provider === 'github'
          ? 'github-fill'
          : repo.provider,
      disposition: 'reused',
      pullRequest: verifyNativePullRequest({ ...options, pullRequest: existingPullRequest }),
      remoteVerified: true,
    };
  }
  if (!options.config) {
    const repo = nativeHosting(options);
    if (repo.provider !== 'github') {
      let pullRequest = existingPullRequest;
      try {
        if (!pullRequest) {
          pullRequest = nativeRequest(
            createHostingRequest(
              options.projectRoot,
              repo,
              options.headBranch,
              options.baseBranch,
              options.changeName,
            ),
          );
        }
        return {
          provider: repo.provider,
          disposition: existingPullRequest ? 'reused' : 'created',
          pullRequest: verifyNativePullRequest({ ...options, pullRequest }),
          remoteVerified: true,
        };
      } catch (error) {
        if (error instanceof NativePullRequestFinishError) throw error;
        // Preserve the failure even if a later read observes a request. Never replay a POST.
        throw new NativePullRequestFinishError(
          `${repo.provider} pull request creation or verification uncertain: ${(error as Error).message}`,
          pullRequest ?? bestEffortObserve(options),
          { cause: error },
        );
      }
    }
    return createWithGithubFill({ ...options, existingPullRequest });
  }
  return createWithRepositoryCommand({ ...options, existingPullRequest, config: options.config });
}

/** Recovery from a recorded push is read-only. Never push again to recover an uncertain PR. */
export function assertNativePriorPush(options: {
  projectRoot: string;
  configRoot?: string;
  remote: string;
  hostingIdentity: string;
  headBranch: string;
  headSha: string;
}): void {
  assertNativePullRequestRemote(
    options.projectRoot,
    options.remote,
    options.hostingIdentity,
    options.configRoot,
  );
  const ref = `refs/heads/${options.headBranch}`;
  const output = runExternalCommand(
    'git',
    [
      '-c',
      'protocol.allow=never',
      '-c',
      'protocol.https.allow=always',
      '-c',
      'protocol.ssh.allow=always',
      'ls-remote',
      '--refs',
      options.remote,
      ref,
    ],
    {
      cwd: options.projectRoot,
      timeoutMs: 30_000,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    },
  ).trim();
  if (output !== `${options.headSha}\t${ref}`)
    throw new Error(
      'Recorded Native push no longer matches the exact remote head; renewed explicit authorization is required',
    );
}
