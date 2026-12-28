import { runExternalCommand } from './external-command.js';

export type GitProvider = 'github' | 'gitlab' | 'gitcode';
export type GitProviderSetting = GitProvider | 'auto';

export interface HostingRepository {
  provider: GitProvider;
  host: string;
  sshPort?: string;
  path: string;
}

export interface HostingRequest {
  number: number;
  isCrossRepository: false;
  url: string;
  baseRefName: string;
  headRefName: string;
  headRefOid: string;
  state: 'OPEN' | 'MERGED' | 'CLOSED';
}

export function hostingRepository(
  remote: string,
  setting: GitProviderSetting = 'auto',
): HostingRepository | null {
  try {
    const scp = /^git@([^:/]+):(.+)$/u.exec(remote);
    const url = new URL(scp ? `ssh://git@${scp[1]}/${scp[2]}` : remote);
    if (
      !['https:', 'ssh:'].includes(url.protocol) ||
      url.password ||
      url.search ||
      url.hash ||
      (url.protocol === 'https:' && url.username) ||
      (url.port && url.protocol === 'https:')
    )
      return null;
    const host = url.hostname.toLowerCase();
    const detected =
      host === 'github.com'
        ? 'github'
        : host === 'gitlab.com'
          ? 'gitlab'
          : host === 'gitcode.com'
            ? 'gitcode'
            : null;
    const provider = setting === 'auto' ? detected : setting;
    if (
      !provider ||
      (detected && detected !== provider) ||
      (provider === 'gitcode' && host !== 'gitcode.com')
    )
      return null;
    const parts = url.pathname
      .replace(/\.git\/?$/u, '')
      .replace(/\/$/u, '')
      .split('/')
      .slice(1);
    if (
      parts.length < 2 ||
      (provider !== 'gitlab' && parts.length !== 2) ||
      parts.some((p) => !/^[a-zA-Z0-9_.-]+$/u.test(p) || p === '.' || p === '..')
    )
      return null;
    return { provider, host, ...(url.port ? { sshPort: url.port } : {}), path: parts.join('/') };
  } catch {
    return null;
  }
}

export function hostingRequestNumber(value: string, repo: HostingRepository): number | null {
  try {
    const url = new URL(value);
    if (
      url.protocol !== 'https:' ||
      url.hostname !== repo.host ||
      url.username ||
      url.password ||
      url.port ||
      url.search ||
      url.hash
    )
      return null;
    const pathname = url.pathname.replace(/\/$/u, '');
    const prefix = '/' + repo.path;
    const pathMatches =
      repo.provider === 'gitlab'
        ? pathname.startsWith(prefix + '/')
        : pathname.toLowerCase().startsWith(prefix.toLowerCase() + '/');
    if (!pathMatches) return null;
    const suffix = pathname.slice(prefix.length);
    const match = (
      repo.provider === 'github'
        ? /^\/pull\/([1-9]\d*)$/u
        : repo.provider === 'gitlab'
          ? /^\/-\/merge_requests\/([1-9]\d*)$/u
          : /^\/(?:pull|-\/merge_requests)\/([1-9]\d*)$/u
    ).exec(suffix);
    const number = Number(match?.[1]);
    return Number.isSafeInteger(number) && number > 0 ? number : null;
  } catch {
    return null;
  }
}
type Command = typeof runExternalCommand;
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Invalid hosting response');
  return value as Record<string, unknown>;
}
function string(value: unknown): string {
  if (typeof value !== 'string' || !value) throw new Error('Invalid hosting response');
  return value;
}
export function gitCodeTokenAvailable(): boolean {
  return /^[a-zA-Z0-9._~-]+$/u.test(process.env.GITCODE_TOKEN ?? '');
}
function json(
  cwd: string,
  repo: HostingRepository,
  endpoint: string,
  run: Command,
  fields?: Record<string, string>,
): unknown {
  try {
    if (repo.provider === 'gitlab') {
      return JSON.parse(
        run(
          'glab',
          [
            'api',
            '--hostname',
            repo.host,
            ...(fields
              ? [
                  '--method',
                  'POST',
                  ...Object.entries(fields).flatMap(([key, value]) => [
                    '--raw-field',
                    key + '=' + value,
                  ]),
                ]
              : []),
            endpoint,
          ],
          { cwd, timeoutMs: 30_000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } },
        ),
      );
    }
    if (repo.provider !== 'gitcode') throw new Error('Unsupported hosting API');
    const token = process.env.GITCODE_TOKEN;
    if (!gitCodeTokenAvailable()) throw new Error('GitCode requires GITCODE_TOKEN');
    return JSON.parse(
      run(
        'curl',
        [
          '--disable',
          '--fail',
          '--silent',
          '--show-error',
          '--max-time',
          '30',
          '--config',
          '-',
          ...(fields ? ['--request', 'POST', '--header', 'Content-Type: application/json'] : []),
          'https://api.gitcode.com/api/v5/' + endpoint,
        ],
        {
          cwd,
          timeoutMs: 35_000,
          input:
            `header = "Authorization: Bearer ${token}"\n` +
            (fields ? `data = ${JSON.stringify(JSON.stringify(fields))}\n` : ''),
        },
      ),
    );
  } catch {
    throw new Error(`${repo.provider} request verification unavailable`);
  }
}
function requestPath(repo: HostingRepository) {
  return repo.provider === 'gitlab'
    ? `projects/${encodeURIComponent(repo.path)}/merge_requests`
    : `repos/${repo.path}/pulls`;
}
function normalize(
  value: unknown,
  repo: HostingRepository,
  projectId?: unknown,
  selection?: { head: string; base?: string },
): HostingRequest | null {
  const r = record(value);
  const gitlab = repo.provider === 'gitlab';
  const number = gitlab ? r.iid : r.number;
  const url = string(gitlab ? r.web_url : r.html_url);
  if (hostingRequestNumber(url, repo) !== number)
    throw new Error('Hosting response request identity mismatch');
  let headRefName: string, baseRefName: string, headRefOid: string;
  if (gitlab) {
    if (!Number.isSafeInteger(r.source_project_id) || !Number.isSafeInteger(r.target_project_id))
      throw new Error('Missing GitLab repository evidence');
    if (r.source_project_id !== projectId || r.target_project_id !== projectId) return null;
    headRefName = string(r.source_branch);
    baseRefName = string(r.target_branch);
    headRefOid = string(r.sha);
  } else {
    const head = record(r.head),
      base = record(r.base);
    if (
      string(record(head.repo).full_name).toLowerCase() !== repo.path.toLowerCase() ||
      string(record(base.repo).full_name).toLowerCase() !== repo.path.toLowerCase()
    )
      return null;
    headRefName = string(head.ref);
    baseRefName = string(base.ref);
    headRefOid = string(head.sha);
  }
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(headRefOid))
    throw new Error('Invalid hosting head SHA');
  // A request outside the selected branches is not a recovery candidate.
  // In particular, GitCode lists locked requests under state=all.
  if (
    selection &&
    (headRefName !== selection.head || (selection.base && baseRefName !== selection.base))
  )
    return null;
  if (r.state === 'locked')
    throw new Error('Hosting request is locked; delivery verification remains pending');
  const state =
    r.state === 'open' || r.state === 'opened'
      ? 'OPEN'
      : r.state === 'merged' || r.merged === true
        ? 'MERGED'
        : r.state === 'closed'
          ? 'CLOSED'
          : null;
  if (!state) throw new Error('Unknown hosting request state');
  return {
    number: number as number,
    isCrossRepository: false,
    url,
    baseRefName,
    headRefName,
    headRefOid,
    state,
  };
}
function projectId(cwd: string, repo: HostingRepository, run: Command) {
  if (repo.provider !== 'gitlab') return undefined;
  const project = record(json(cwd, repo, `projects/${encodeURIComponent(repo.path)}`, run));
  if (!Number.isSafeInteger(project.id) || project.path_with_namespace !== repo.path)
    throw new Error('GitLab project identity mismatch');
  return project.id;
}
const GITHUB_REQUEST_FIELDS =
  'number,url,baseRefName,headRefName,headRefOid,state,isCrossRepository';

function githubRequest(value: unknown, repo: HostingRepository): HostingRequest | null {
  const r = record(value);
  if (r.isCrossRepository === true) return null;
  if (r.isCrossRepository !== false) throw new Error('Missing GitHub cross-repository evidence');
  const number = r.number;
  const url = string(r.url);
  const headRefOid = string(r.headRefOid);
  if (
    typeof number !== 'number' ||
    hostingRequestNumber(url, repo) !== number ||
    !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(headRefOid) ||
    (r.state !== 'OPEN' && r.state !== 'MERGED' && r.state !== 'CLOSED')
  )
    throw new Error('Invalid GitHub request identity or state');
  return {
    number,
    url,
    isCrossRepository: false,
    baseRefName: string(r.baseRefName),
    headRefName: string(r.headRefName),
    headRefOid,
    state: r.state,
  };
}

function githubRead(cwd: string, repo: HostingRepository, args: string[], run: Command) {
  try {
    return JSON.parse(
      run(
        'gh',
        ['pr', ...args, '--repo', repo.host + '/' + repo.path, '--json', GITHUB_REQUEST_FIELDS],
        { cwd, timeoutMs: 30_000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } },
      ),
    );
  } catch {
    throw new Error('github request verification unavailable');
  }
}

export function readHostingRequest(
  cwd: string,
  repo: HostingRepository,
  number: number,
  run: Command = runExternalCommand,
): HostingRequest | null {
  if (repo.provider === 'github') {
    const result = githubRequest(githubRead(cwd, repo, ['view', String(number)], run), repo);
    if (result && result.number !== number) throw new Error('Hosting request number mismatch');
    return result;
  }
  const result = normalize(
    json(cwd, repo, `${requestPath(repo)}/${number}`, run),
    repo,
    projectId(cwd, repo, run),
  );
  if (result && result.number !== number) throw new Error('Hosting request number mismatch');
  return result;
}
export function findHostingRequests(
  cwd: string,
  repo: HostingRepository,
  head: string,
  base?: string,
  run: Command = runExternalCommand,
): HostingRequest[] {
  if (repo.provider === 'github') {
    const rows = githubRead(
      cwd,
      repo,
      [
        'list',
        '--state',
        'all',
        '--head',
        head,
        ...(base ? ['--base', base] : []),
        '--limit',
        '1000',
      ],
      run,
    );
    if (!Array.isArray(rows) || rows.length >= 1000)
      throw new Error('Incomplete hosting discovery');
    const matches: HostingRequest[] = [];
    const seen = new Set<number>();
    for (const row of rows) {
      const request = githubRequest(row, repo);
      if (!request || request.headRefName !== head || (base && request.baseRefName !== base))
        continue;
      if (seen.has(request.number)) throw new Error('Incomplete hosting discovery');
      seen.add(request.number);
      matches.push(request);
    }
    return matches;
  }
  const id = projectId(cwd, repo, run);
  const matches: HostingRequest[] = [];
  const seen = new Set<number>();
  for (let page = 1; page <= 100; page++) {
    const params = new URLSearchParams({ state: 'all', page: String(page), per_page: '100' });
    if (repo.provider === 'gitlab') params.set('source_branch', head);
    if (base) params.set(repo.provider === 'gitlab' ? 'target_branch' : 'base', base);
    const rows = json(cwd, repo, `${requestPath(repo)}?${params}`, run);
    if (!Array.isArray(rows) || rows.length > 100) throw new Error('Invalid hosting listing');
    for (const row of rows) {
      // A foreign or deleted source does not prove a request belongs to this repository.
      const request = normalize(row, repo, id, { head, base });
      if (!request) continue;
      if (seen.has(request.number)) throw new Error('Incomplete hosting discovery');
      seen.add(request.number);
      matches.push(request);
    }
    if (rows.length < 100) return matches;
  }
  throw new Error('Incomplete hosting discovery');
}

/** Exactly one authorized write. Unknown results are never retried automatically. */
export function createHostingRequest(
  cwd: string,
  repo: HostingRepository,
  head: string,
  base: string,
  title: string,
  run: Command = runExternalCommand,
): HostingRequest {
  const id = projectId(cwd, repo, run);
  const fields: Record<string, string> =
    repo.provider === 'gitlab'
      ? { source_branch: head, target_branch: base, title }
      : { head, base, title };
  const result = normalize(json(cwd, repo, requestPath(repo), run, fields), repo, id);
  if (
    !result ||
    result.headRefName !== head ||
    result.baseRefName !== base ||
    result.state !== 'OPEN'
  )
    throw new Error('Created hosting request does not match authorized branches');
  return result;
}
