import {
  hostingRepository,
  hostingRequestNumber,
  readHostingRequest,
} from '../../platform/process/git-hosting.js';
import { gitProviderSetting } from '../workflow-contract/git-hosting-config.js';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';

function remoteUrl(projectRoot: string, remote: string, push: boolean): string {
  const value = execFileSync(
    'git',
    ['remote', 'get-url', ...(push ? ['--push', '--all'] : []), remote],
    {
      cwd: projectRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  ).trim();
  if (!value) throw new Error('Classic delivery remote URL is empty');
  let parsed: URL | null = null;
  try {
    parsed = new URL(value);
  } catch {
    // SCP-style SSH and local paths are valid Git remote forms.
  }
  if (
    parsed &&
    (parsed.password ||
      parsed.search ||
      parsed.hash ||
      (['http:', 'https:'].includes(parsed.protocol) && parsed.username))
  ) {
    throw new Error('Classic delivery remote must not contain credentials');
  }
  return value;
}

/** Reuse the existing Git remote identity; proposal summary is hash-bound by SDK v2.
 * A reserved final line avoids changing the persisted workflow definition or old Run receipts.
 */
const CLASSIC_GIT_BINDING_MARKER = '[comet-git-delivery] ';
interface ClassicSdkGitBinding {
  remoteIdentity: string;
  hostingIdentity: string | null;
}
export function currentClassicSdkGitBinding(
  projectRoot: string,
  remote: string,
): ClassicSdkGitBinding {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/u.test(remote))
    throw new Error('Classic delivery remote must be a configured remote name');
  const fetch = remoteUrl(projectRoot, remote, false);
  const push = remoteUrl(projectRoot, remote, true);
  if (fetch !== push) throw new Error('Classic delivery remote has different fetch and push URLs');
  const host = hostingRepository(fetch, gitProviderSetting(projectRoot));
  return {
    remoteIdentity: createHash('sha256').update(fetch).digest('hex'),
    hostingIdentity: host ? `${host.provider}:${host.host}/${host.path}` : null,
  };
}
export function classicSdkRemoteIdentity(projectRoot: string, remote: string): string {
  return currentClassicSdkGitBinding(projectRoot, remote).remoteIdentity;
}
export function bindClassicSdkArchiveSummary(
  projectRoot: string,
  summary: string,
  remote?: string,
): string {
  if (summary.includes(CLASSIC_GIT_BINDING_MARKER))
    throw new Error('Classic Archive summary contains a reserved delivery binding marker');
  return remote
    ? `${summary.trim()}\n${CLASSIC_GIT_BINDING_MARKER}${JSON.stringify(currentClassicSdkGitBinding(projectRoot, remote))}`
    : summary.trim();
}
function readClassicSdkArchiveBinding(summary: unknown): ClassicSdkGitBinding | null {
  if (typeof summary !== 'string' || !summary.includes(CLASSIC_GIT_BINDING_MARKER)) return null;
  const lines = summary.split('\n');
  const last = lines.at(-1)!;
  if (
    !last.startsWith(CLASSIC_GIT_BINDING_MARKER) ||
    lines.slice(0, -1).some((line) => line.includes(CLASSIC_GIT_BINDING_MARKER))
  )
    throw new Error('Invalid Classic Git delivery binding');
  const binding = JSON.parse(last.slice(CLASSIC_GIT_BINDING_MARKER.length)) as ClassicSdkGitBinding;
  if (
    !binding ||
    Object.keys(binding).length !== 2 ||
    typeof binding.remoteIdentity !== 'string' ||
    !/^[a-f0-9]{64}$/u.test(binding.remoteIdentity) ||
    !(
      binding.hostingIdentity === null ||
      (typeof binding.hostingIdentity === 'string' &&
        /^(github|gitlab|gitcode):[a-zA-Z0-9.-]+\/[a-zA-Z0-9_./-]+$/u.test(binding.hostingIdentity))
    )
  )
    throw new Error('Invalid Classic Git delivery binding');
  return binding;
}
export function assertClassicSdkArchiveBinding(
  projectRoot: string,
  remote: string,
  summary: unknown,
  action: 'push' | 'pr',
  options: { readOnlyLegacyIdentity?: string; approvedRepairHost?: string } = {},
): ClassicSdkGitBinding {
  const actual = currentClassicSdkGitBinding(projectRoot, remote);
  const approved = readClassicSdkArchiveBinding(summary);
  if (!approved) {
    // An already-archived old Run may still submit independently verified evidence
    // for its recorded public GitHub destination; never use this exception to authorize new writes.
    if (
      options.readOnlyLegacyIdentity === actual.remoteIdentity &&
      (action === 'push' ||
        actual.hostingIdentity?.startsWith('github:github.com/') ||
        (actual.hostingIdentity && options.approvedRepairHost === actual.hostingIdentity))
    )
      return actual;
    throw new Error(
      'Classic archive delivery binding is missing; renewed approval is required (choose reverify for a new proposal)',
    );
  }
  if (
    approved.remoteIdentity !== actual.remoteIdentity ||
    approved.hostingIdentity !== actual.hostingIdentity
  )
    throw new Error(
      'Classic delivery remote or hosting provider changed; renewed approval is required',
    );
  if (action === 'pr' && !approved.hostingIdentity)
    throw new Error(
      'Unknown Git hosting provider; select a provider or approve push-only/local delivery',
    );
  return actual;
}

/** A read-only remote check; a missing or unavailable ref never authorizes another push. */
export function classicSdkRemoteBranchHead(
  projectRoot: string,
  remote: string,
  targetBranch: string,
): string | null {
  const ref = `refs/heads/${targetBranch}`;
  const output = execFileSync(
    'git',
    [
      '-c',
      'protocol.allow=never',
      '-c',
      'protocol.https.allow=always',
      '-c',
      'protocol.ssh.allow=always',
      '-c',
      'protocol.file.allow=always',
      'ls-remote',
      '--refs',
      remote,
      ref,
    ],
    {
      cwd: projectRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 30_000,
    },
  ).trim();
  const match = /^([a-f0-9]{40}|[a-f0-9]{64})\t(.+)$/u.exec(output);
  return match?.[2] === ref ? match[1] : null;
}

function repositoryFromRemote(value: string): string | null {
  const scp = /^git@([^:/]+):([^/]+\/[^/]+)$/u.exec(value);
  try {
    const url = new URL(scp ? `ssh://git@${scp[1]}/${scp[2]}` : value);
    if (
      !['https:', 'ssh:'].includes(url.protocol) ||
      url.password ||
      url.search ||
      url.hash ||
      url.port ||
      (url.protocol === 'https:' && url.username)
    ) {
      return null;
    }
    const segments = url.pathname
      .replace(/\.git\/?$/u, '')
      .replace(/\/$/u, '')
      .split('/')
      .filter(Boolean);
    if (segments.length !== 2 || segments.some((part) => !/^[a-zA-Z0-9_.-]+$/u.test(part))) {
      return null;
    }
    return `${url.hostname}/${segments.join('/')}`.toLowerCase();
  } catch {
    return null;
  }
}

function verifiedPrUrl(value: string, repository: string): string | null {
  try {
    const url = new URL(value);
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.port ||
      url.search ||
      url.hash
    ) {
      return null;
    }
    const match = /^\/([^/]+)\/([^/]+)\/pull\/([1-9]\d*)\/?$/u.exec(url.pathname);
    return match && `${url.hostname}/${match[1]}/${match[2]}`.toLowerCase() === repository
      ? `https://${url.hostname}/${match[1]}/${match[2]}/pull/${match[3]}`
      : null;
  } catch {
    return null;
  }
}

/** Query the hosting provider; a caller-provided PR URL alone is never delivery evidence. */
export function classicSdkPullRequestMatches(input: {
  projectRoot: string;
  remote: string;
  prUrl: string;
  targetBranch: string;
  commit: string;
  baseBranch: string;
}): boolean {
  const remote = remoteUrl(input.projectRoot, input.remote, false);
  const host = hostingRepository(remote, gitProviderSetting(input.projectRoot));
  if (!host) return false;
  if (host.provider !== 'github') {
    const number = hostingRequestNumber(input.prUrl, host);
    const record = number && readHostingRequest(input.projectRoot, host, number);
    return Boolean(
      record &&
      record.headRefName === input.targetBranch &&
      record.headRefOid === input.commit &&
      record.baseRefName === input.baseBranch &&
      ['OPEN', 'MERGED'].includes(record.state),
    );
  }
  const repository = repositoryFromRemote(remote);
  const canonicalUrl = repository && verifiedPrUrl(input.prUrl, repository);
  if (!repository || !canonicalUrl) return false;
  const result = execFileSync(
    'gh',
    [
      'pr',
      'view',
      canonicalUrl,
      '--repo',
      repository,
      '--json',
      'url,headRefName,headRefOid,baseRefName,state,isCrossRepository',
    ],
    {
      cwd: input.projectRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 30_000,
      env: { ...process.env, GH_PROMPT_DISABLED: '1', GIT_TERMINAL_PROMPT: '0' },
    },
  );
  const pr = JSON.parse(result) as Record<string, unknown>;
  return (
    typeof pr.url === 'string' &&
    verifiedPrUrl(pr.url, repository) === canonicalUrl &&
    pr.isCrossRepository === false &&
    pr.headRefName === input.targetBranch &&
    pr.headRefOid === input.commit &&
    pr.baseRefName === input.baseBranch &&
    (pr.state === 'OPEN' || pr.state === 'MERGED')
  );
}
