import { it, expect, vi } from 'vitest';
import {
  hostingRepository,
  hostingRequestNumber,
  findHostingRequests,
  readHostingRequest,
  createHostingRequest,
} from '../../../platform/process/git-hosting.js';

const sha = 'a'.repeat(40);

it('identifies explicit Git hosting repositories without guessing unknown hosts', () => {
  expect(hostingRepository('git@GitHub.com:Owner/Repo.git')).toEqual({
    provider: 'github',
    host: 'github.com',
    path: 'Owner/Repo',
  });
  const gitcode = hostingRepository('git@gitcode.com:example/project.git')!;
  expect(gitcode.provider).toBe('gitcode');
  expect(
    hostingRequestNumber('https://gitcode.com/example/project/-/merge_requests/17', gitcode),
  ).toBe(17);
  expect(hostingRequestNumber('https://gitcode.com/example/project/pull/17', gitcode)).toBe(17);
  expect(hostingRequestNumber('https://gitcode.com/other/project/pull/17', gitcode)).toBeNull();
  expect(hostingRepository('https://git.company.com/group/nested/repo.git')).toBeNull();
  const gitlab = hostingRepository('git@git.company.com:group/nested/repo.git', 'gitlab')!;
  expect(
    hostingRequestNumber('https://git.company.com/group/nested/repo/-/merge_requests/17', gitlab),
  ).toBe(17);
  expect(hostingRepository('https://user:token@gitcode.com/example/project.git')).toBeNull();
});

it('finds the GitCode request by repository number across pages and rejects foreign sources', () => {
  const repo = hostingRepository('https://gitcode.com/example/project.git')!;
  const row = (number: number, source: string) => ({
    id: 999999,
    number,
    html_url: 'https://gitcode.com/example/project/pull/' + number,
    state: 'open',
    head: { ref: 'change', sha, repo: { full_name: source } },
    base: { ref: 'main', repo: { full_name: 'example/project' } },
  });
  vi.stubEnv('GITCODE_TOKEN', 'test-only');
  try {
    const run = vi.fn((_command: string, args: readonly string[]) => {
      expect(args.join(' ')).not.toContain('test-only');
      const url = args.at(-1)!;
      return JSON.stringify(
        url.includes('page=1&')
          ? Array.from({ length: 100 }, (_, i) => row(i + 100, 'foreign/project'))
          : url.endsWith('/17')
            ? row(17, 'example/project')
            : [row(17, 'example/project')],
      );
    });
    expect(findHostingRequests('/tmp', repo, 'change', 'main', run)).toMatchObject([
      { number: 17, headRefOid: sha },
    ]);
    expect(readHostingRequest('/tmp', repo, 17, run)).toMatchObject({ number: 17 });
    expect(run).toHaveBeenCalledTimes(3);
  } finally {
    vi.unstubAllEnvs();
  }
});

it('does not let an unrelated locked GitCode request hide the matching request', () => {
  const repo = hostingRepository('https://gitcode.com/example/project.git')!;
  const row = (number: number, state: string, head: string) => ({
    number,
    html_url: 'https://gitcode.com/example/project/pull/' + number,
    state,
    head: { ref: head, sha, repo: { full_name: 'example/project' } },
    base: { ref: 'main', repo: { full_name: 'example/project' } },
  });
  vi.stubEnv('GITCODE_TOKEN', 'test-only');
  try {
    const run = vi.fn(() =>
      JSON.stringify([row(17, 'locked', 'unrelated'), row(18, 'open', 'change')]),
    );
    expect(findHostingRequests('/tmp', repo, 'change', 'main', run)).toMatchObject([
      { number: 18, headRefOid: sha, state: 'OPEN' },
    ]);
    expect(run).toHaveBeenCalledTimes(1);
  } finally {
    vi.unstubAllEnvs();
  }
});

it('verifies GitLab project and request identity without passing credentials to an unknown host', () => {
  const repo = hostingRepository('git@git.example.com:group/sub/repo.git', 'gitlab')!;
  const row = {
    iid: 17,
    web_url: 'https://git.example.com/group/sub/repo/-/merge_requests/17',
    state: 'opened',
    source_project_id: 3,
    target_project_id: 3,
    source_branch: 'change',
    target_branch: 'main',
    sha,
  };
  const run = vi.fn((_command: string, args: readonly string[]) => {
    expect(args[2]).toBe('git.example.com');
    return JSON.stringify(
      args.at(-1)?.includes('merge_requests')
        ? row
        : { id: 3, path_with_namespace: 'group/sub/repo' },
    );
  });
  expect(readHostingRequest('/tmp', repo, 17, run)).toMatchObject({ number: 17, headRefOid: sha });
  expect(() => readHostingRequest('/tmp', repo, 18, run)).toThrow('number mismatch');
  expect(() =>
    findHostingRequests('/tmp', repo, 'change', 'main', () => {
      throw new Error('offline');
    }),
  ).toThrow('verification unavailable');
});

it('creates a GitCode request with exactly one POST and keeps the token out of command arguments', () => {
  const repo = hostingRepository('https://gitcode.com/example/project.git')!;
  vi.stubEnv('GITCODE_TOKEN', 'test-only');
  try {
    const run = vi.fn((_command: string, args: readonly string[], options) => {
      expect(args).toContain('POST');
      expect(args.join(' ')).not.toContain('test-only');
      expect(options.input).toContain('Authorization: Bearer test-only');
      expect(args).toContain('Content-Type: application/json');
      expect(options.input).toContain(
        'data = ' +
          JSON.stringify(JSON.stringify({ head: 'change', base: 'main', title: 'Example' })),
      );
      return JSON.stringify({
        number: 17,
        html_url: 'https://gitcode.com/example/project/pull/17',
        state: 'open',
        head: { ref: 'change', sha, repo: { full_name: 'example/project' } },
        base: { ref: 'main', repo: { full_name: 'example/project' } },
      });
    });
    expect(createHostingRequest('/tmp', repo, 'change', 'main', 'Example', run)).toMatchObject({
      number: 17,
    });
    expect(run).toHaveBeenCalledTimes(1);
  } finally {
    vi.unstubAllEnvs();
  }
});
