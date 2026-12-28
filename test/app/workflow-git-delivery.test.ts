import '../helpers/isolated-agent-home.js';
import { execFileSync } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const external = vi.hoisted(() => ({ runExternalCommand: vi.fn() }));
vi.mock('../../platform/process/external-command.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../platform/process/external-command.js')>()),
  runExternalCommand: external.runExternalCommand,
}));
import { Command } from 'commander';
import { registerWorkflowGitDelivery } from '../../app/commands/workflow-git-delivery.js';

const headSha = 'a'.repeat(40);
const source = 'change';
const base = 'main';
const url = 'https://git.example.test/group/sub/project/-/merge_requests/17';
let root: string;
let checkout: string;
let rows: Record<string, unknown>[];
let unavailable: boolean;
let posted: number;
let ref: string;
let localRef: string;
let pushed: number;

function mr(state = 'opened', sha = headSha) {
  return {
    iid: 17,
    web_url: url,
    state,
    source_project_id: 42,
    target_project_id: 42,
    source_branch: source,
    target_branch: base,
    sha,
  };
}

function git(...args: string[]) {
  return execFileSync('git', args, { cwd: checkout, encoding: 'utf8' }).trim();
}

async function config(provider: string) {
  await fs.writeFile(
    path.join(root, '.comet/config.yaml'),
    `schema: comet.project.v1\ndefault_workflow: native\nworkflows: [native]\ngit:\n  provider: ${provider}\nnative:\n  artifact_root: docs\n`,
  );
}

async function invoke(operation: string, more: string[] = []) {
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  try {
    const program = new Command();
    registerWorkflowGitDelivery(program.command('workflow'));
    await program.parseAsync(
      [
        'workflow',
        'git-delivery',
        operation,
        '--project-root',
        root,
        '--repository',
        checkout,
        '--remote',
        'origin',
        '--base',
        base,
        '--head',
        source,
        '--head-sha',
        headSha,
        '--json',
        ...more,
      ],
      { from: 'user' },
    );
    return JSON.parse(String(log.mock.calls.at(-1)?.[0]));
  } finally {
    log.mockRestore();
  }
}

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'sdk-delivery-'));
  checkout = path.join(root, 'implementation');
  await fs.mkdir(checkout);
  await fs.mkdir(path.join(root, '.comet'));
  await config('gitlab');
  git('init', '-b', 'main');
  git('remote', 'add', 'origin', 'https://git.example.test/group/sub/project.git');
  rows = [];
  unavailable = false;
  posted = 0;
  ref = headSha;
  localRef = headSha;
  pushed = 0;
  external.runExternalCommand.mockReset();
  external.runExternalCommand.mockImplementation(
    (command: string, args: readonly string[], options: { cwd?: string }) => {
      if (command === 'git') {
        if (args.includes('ls-remote')) return `${ref}\trefs/heads/${source}`;
        if (args[0] === 'rev-parse') return localRef;
        if (args.includes('push')) {
          expect(args).not.toContain('--force');
          expect(args.at(-1)).toBe(`${headSha}:refs/heads/${source}`);
          pushed += 1;
          ref = headSha;
          return '';
        }

        return execFileSync('git', args, { cwd: options.cwd, encoding: 'utf8' }).trim();
      }
      expect(command).toBe('glab');
      expect(args[args.indexOf('--hostname') + 1]).toBe('git.example.test');
      if (unavailable) throw new Error('network unavailable');
      const endpoint = args.at(-1)!;
      if (args.includes('POST')) {
        posted += 1;
        rows = [mr()];
        return JSON.stringify(rows[0]);
      }
      if (endpoint.includes('merge_requests?')) return JSON.stringify(rows);
      if (endpoint.includes('merge_requests/17')) return JSON.stringify(rows[0]);
      return JSON.stringify({ id: 42, path_with_namespace: 'group/sub/project' });
    },
  );
});
afterEach(async () => {
  vi.restoreAllMocks();
  await fs.rm(root, { recursive: true, force: true });
});

describe('SDK Git delivery public command', () => {
  it('blocks extra push destinations added after inspection before contacting any remote', async () => {
    const { approvalTarget } = await invoke('inspect');
    ref = '';
    git('remote', 'set-url', '--add', '--push', 'origin', git('remote', 'get-url', 'origin'));
    git(
      'remote',
      'set-url',
      '--add',
      '--push',
      'origin',
      'https://git.example.test/other/mirror.git',
    );
    await expect(
      invoke('push', ['--expected-target', approvalTarget, '--confirmed']),
    ).rejects.toThrow(/destination|one .*remote/iu);
    expect(pushed).toBe(0);
    expect(
      external.runExternalCommand.mock.calls.some(([, args]) => args.includes('ls-remote')),
    ).toBe(false);
  });

  it('binds a self-hosted SSH port to the inspected approval target', async () => {
    git('remote', 'set-url', 'origin', 'ssh://git@git.example.test:2222/group/sub/project.git');
    const { approvalTarget } = await invoke('inspect');
    git('remote', 'set-url', 'origin', 'ssh://git@git.example.test:3333/group/sub/project.git');
    await expect(
      invoke('push', ['--expected-target', approvalTarget, '--confirmed']),
    ).rejects.toThrow(/target changed/iu);
    expect(pushed).toBe(0);
  });

  it('routes comet workflow git-delivery through the installed CLI namespace', async () => {
    const argv = process.argv;
    const exitCode = process.exitCode;
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      process.exitCode = undefined;
      process.argv = [
        process.execPath,
        'comet',
        'workflow',
        'git-delivery',
        'inspect',
        '--project-root',
        root,
        '--repository',
        checkout,
        '--remote',
        'origin',
        '--base',
        base,
        '--head',
        source,
        '--head-sha',
        headSha,
        '--json',
      ];
      await import('../../app/cli/index.js');
      expect(process.exitCode).toBeUndefined();
      expect(JSON.parse(String(log.mock.calls.at(-1)?.[0]))).toMatchObject({
        provider: 'gitlab',
        repository: 'group/sub/project',
        workflow: 'native',
      });
    } finally {
      process.argv = argv;
      process.exitCode = exitCode;
      log.mockRestore();
    }
  });

  it.each(['github', 'gitcode'] as const)(
    'verifies existing %s SDK delivery using its actual hosting API',
    async (provider) => {
      await config('auto');
      const host = provider + '.com';
      const requestUrl = `https://${host}/group/project/${provider === 'gitcode' ? '-/merge_requests' : 'pull'}/17`;
      git('remote', 'set-url', 'origin', `https://${host}/group/project.git`);
      const github = {
        number: 17,
        url: requestUrl,
        baseRefName: base,
        headRefName: source,
        headRefOid: headSha,
        state: 'MERGED',
        isCrossRepository: false,
      };
      const gitcode = {
        number: 17,
        html_url: requestUrl,
        state: 'merged',
        head: { ref: source, sha: headSha, repo: { full_name: 'group/project' } },
        base: { ref: base, repo: { full_name: 'group/project' } },
      };
      vi.stubEnv('GITCODE_TOKEN', 'fixture-token');
      try {
        external.runExternalCommand.mockImplementation(
          (command: string, args: readonly string[], options: { cwd?: string; input?: string }) => {
            if (command === 'git')
              return execFileSync('git', args, { cwd: options.cwd, encoding: 'utf8' }).trim();
            if (provider === 'github') {
              expect(command).toBe('gh');
              expect(args).toContain('github.com/group/project');
              return JSON.stringify(args.includes('list') ? [github] : github);
            }
            expect(command).toBe('curl');
            expect(args.join(' ')).not.toContain('fixture-token');
            expect(options.input).toContain('Authorization: Bearer fixture-token');
            expect(args).not.toContain('--request');
            return JSON.stringify(args.at(-1)?.includes('?') ? [gitcode] : gitcode);
          },
        );
        const { approvalTarget } = await invoke('inspect', ['--workflow', 'classic']);
        expect(
          await invoke('find', ['--workflow', 'classic', '--expected-target', approvalTarget]),
        ).toMatchObject({
          provider,
          remoteVerified: true,
          pullRequest: { url: requestUrl, state: 'MERGED' },
        });
        expect(
          await invoke('verify', [
            '--workflow',
            'classic',
            '--expected-target',
            approvalTarget,
            '--url',
            requestUrl,
          ]),
        ).toMatchObject({ provider, remoteVerified: true });
        await expect(
          invoke('verify', ['--expected-target', approvalTarget, '--url', requestUrl]),
        ).rejects.toThrow(/target changed/i);
      } finally {
        vi.unstubAllEnvs();
      }
    },
  );

  it('keeps a matching locked GitCode request pending and never creates another', async () => {
    await config('auto');
    git('remote', 'set-url', 'origin', 'https://gitcode.com/group/project.git');
    const locked = {
      number: 17,
      html_url: 'https://gitcode.com/group/project/-/merge_requests/17',
      state: 'locked',
      head: { ref: source, sha: headSha, repo: { full_name: 'group/project' } },
      base: { ref: base, repo: { full_name: 'group/project' } },
    };
    vi.stubEnv('GITCODE_TOKEN', 'fixture-token');
    try {
      external.runExternalCommand.mockImplementation(
        (command: string, args: readonly string[], options: { cwd?: string }) => {
          if (command === 'git')
            return execFileSync('git', args, { cwd: options.cwd, encoding: 'utf8' }).trim();
          expect(command).toBe('curl');
          expect(args).not.toContain('POST');
          if (args.at(-1)?.includes('?')) return JSON.stringify([locked]);
          return JSON.stringify(locked);
        },
      );
      const { approvalTarget } = await invoke('inspect');
      await expect(invoke('find', ['--expected-target', approvalTarget])).rejects.toThrow(
        /locked/i,
      );
      await expect(
        invoke('verify', ['--expected-target', approvalTarget, '--url', locked.html_url]),
      ).rejects.toThrow(/locked/i);
      await expect(
        invoke('create', ['--expected-target', approvalTarget, '--confirmed', '--change', 'demo']),
      ).rejects.toThrow(/locked/i);
      expect(external.runExternalCommand.mock.calls.some(([, args]) => args.includes('POST'))).toBe(
        false,
      );
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('resolves the owning project provider and blocks changed targets without remote calls', async () => {
    const inspected = await invoke('inspect');
    expect(inspected).toMatchObject({
      provider: 'gitlab',
      host: 'git.example.test',
      repository: 'group/sub/project',
      remote: 'origin',
      baseBranch: base,
      headBranch: source,
      headSha,
    });
    expect(external.runExternalCommand.mock.calls.every(([command]) => command === 'git')).toBe(
      true,
    );
    expect(inspected.approvalTarget).not.toContain('://');
    // Changing project config or the actual remote never reuses an old approval.
    await config('github');
    await expect(
      invoke('create', [
        '--expected-target',
        inspected.approvalTarget,
        '--confirmed',
        '--change',
        'demo',
      ]),
    ).rejects.toThrow();
    await config('gitlab');
    git('remote', 'set-url', 'origin', 'https://git.example.test/other/project.git');
    await expect(invoke('find', ['--expected-target', inspected.approvalTarget])).rejects.toThrow(
      /target changed/i,
    );
    expect(external.runExternalCommand.mock.calls.every(([command]) => command === 'git')).toBe(
      true,
    );
    expect(posted).toBe(0);
  });

  it('finds and independently verifies existing GitLab MR, including merged, without writes', async () => {
    const { approvalTarget } = await invoke('inspect');
    rows = [mr('merged')];
    expect(await invoke('find', ['--expected-target', approvalTarget])).toMatchObject({
      remoteVerified: true,
      pullRequest: { url, state: 'MERGED' },
    });
    expect(
      await invoke('verify', ['--expected-target', approvalTarget, '--url', url]),
    ).toMatchObject({ remoteVerified: true });
    rows = [mr('closed')];
    await expect(
      invoke('verify', ['--expected-target', approvalTarget, '--url', url]),
    ).rejects.toThrow(/state/);
    rows = [mr('opened', 'b'.repeat(40))];
    await expect(invoke('find', ['--expected-target', approvalTarget])).rejects.toThrow(
      /head commit/,
    );
    rows = [mr()];
    await expect(
      invoke('verify', [
        '--expected-target',
        approvalTarget,
        '--url',
        'https://git.example.test/other/project/-/merge_requests/17',
      ]),
    ).rejects.toThrow(/does not belong/);
    expect(posted).toBe(0);
  });

  it('pushes the exact approved SDK commit once and rejects target or source drift', async () => {
    git('config', 'push.followTags', 'true');
    git('config', 'push.recurseSubmodules', 'on-demand');
    const { approvalTarget } = await invoke('inspect');
    const args = ['--expected-target', approvalTarget];
    ref = 'b'.repeat(40);
    await expect(invoke('push', args)).rejects.toThrow(/explicit user confirmation/);
    localRef = 'b'.repeat(40);
    await expect(invoke('push', [...args, '--confirmed'])).rejects.toThrow(/source branch changed/);
    localRef = headSha;
    expect(await invoke('push', [...args, '--confirmed'])).toMatchObject({
      disposition: 'pushed',
      remoteVerified: true,
    });
    expect(await invoke('push', [...args, '--confirmed'])).toMatchObject({
      disposition: 'reused',
      remoteVerified: true,
    });
    git('remote', 'set-url', 'origin', 'https://git.example.test/other/project.git');
    await expect(invoke('push', [...args, '--confirmed'])).rejects.toThrow(/target changed/);
    expect(pushed).toBe(1);
    expect(
      external.runExternalCommand.mock.calls.find(([, args]) => args.includes('push'))?.[1],
    ).toEqual(expect.arrayContaining(['--no-follow-tags', '--recurse-submodules=check']));
  });

  it('creates only an explicitly approved missing MR for the exact pushed head, then reuses it', async () => {
    const { approvalTarget } = await invoke('inspect');
    const options = ['--expected-target', approvalTarget, '--change', 'demo'];
    await expect(invoke('create', options)).rejects.toThrow(/explicit user confirmation/);
    ref = 'b'.repeat(40);
    await expect(invoke('create', [...options, '--confirmed'])).rejects.toThrow(/remote head/);
    expect(posted).toBe(0);
    ref = headSha;
    unavailable = true;
    await expect(invoke('create', [...options, '--confirmed'])).rejects.toThrow(/unavailable/);
    unavailable = false;
    expect(posted).toBe(0);
    expect(await invoke('create', [...options, '--confirmed'])).toMatchObject({
      disposition: 'created',
      pullRequest: { url },
      remoteVerified: true,
    });
    expect(await invoke('create', [...options, '--confirmed'])).toMatchObject({
      disposition: 'reused',
      pullRequest: { url },
      remoteVerified: true,
    });
    expect(posted).toBe(1);
    expect(
      external.runExternalCommand.mock.calls.some(
        ([command, args]) => command === 'git' && args.includes('push'),
      ),
    ).toBe(false);
  });
});
