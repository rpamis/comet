import { promises as fs } from 'node:fs';
import { runInNewContext } from 'node:vm';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { assertCoreRegressionReport } from '../../scripts/lint/core-regressions.mjs';

async function readWorkflow(name: string): Promise<string> {
  return (await fs.readFile(`.github/workflows/${name}`, 'utf8')).replace(/\r\n/g, '\n');
}

type IssueTriageResult = {
  selectedArea: string;
  targetArea?: string;
};

async function readIssueClassifier(): Promise<string> {
  const workflow = parse(await readWorkflow('issue-triage.yml')) as {
    jobs?: {
      triage?: {
        steps?: Array<{ with?: { script?: string } }>;
      };
    };
  };
  const script = workflow.jobs?.triage?.steps?.[0]?.with?.script;
  if (typeof script !== 'string') throw new Error('Issue triage script is missing.');

  const startMarker = 'const classifyIssueArea = (issue) => {';
  const endMarker = 'const { areaRules, selectedArea, targetArea } = classifyIssueArea(issue);';
  const start = script.indexOf(startMarker);
  const end = script.indexOf(endMarker);
  if (start < 0 || end <= start) throw new Error('Issue classifier markers are missing.');
  return script.slice(start, end);
}

function classifyIssue(
  classifier: string,
  issue: { title: string; body: string },
): IssueTriageResult {
  return runInNewContext(`${classifier}\nclassifyIssueArea(issue);`, {
    issue,
  }) as IssueTriageResult;
}

describe('CI workflows', () => {
  it('keeps Linux and Windows independent when the macOS runner is unavailable', async () => {
    const { jobs } = parse(await readWorkflow('ci.yml'));
    const required = jobs['ci-required'];
    expect(required.if).toBe('always()');
    expect(required.needs.slice().sort()).toEqual(
      Object.keys(jobs)
        .filter((id) => id !== 'ci-required')
        .sort(),
    );
    for (const [os, ids] of [
      [
        'ubuntu-latest',
        [
          'quality',
          'node-compatibility',
          'eval-static',
          'runtime-linux',
          'package-linux',
          'sdk-linux',
        ],
      ],
      ['windows-latest', ['core-regressions', 'runtime-smoke', 'package-e2e', 'sdk-contracts']],
    ] as const) {
      for (const id of ids) {
        const job = jobs[id];
        expect(job.needs, id).toEqual([os === 'ubuntu-latest' ? 'build-linux' : 'build-windows']);
        const build = jobs[job.needs[0]];
        expect(build.needs, id).toBeUndefined();
        expect(build['runs-on'], id).toBe(os);
        expect(job['runs-on'], id).toBe(os);
      }
    }
    const check = required.steps.find(
      (step: { env?: { NEEDS_CONTEXT?: string } }) => step.env?.NEEDS_CONTEXT,
    );
    expect(check.env.NEEDS_CONTEXT).toBe('${{ toJson(needs) }}');
    const script = check.run.trim().match(/^node -e "(.+)"$/u)?.[1];
    expect(script).toBeDefined();
    for (const result of ['success', 'failure', 'cancelled', 'skipped']) {
      const needs = Object.fromEntries(
        required.needs.map((key: string) => [
          key,
          { result: key === 'macos' ? result : 'success' },
        ]),
      );
      let exitCode = 0;
      runInNewContext(script, {
        process: {
          env: { NEEDS_CONTEXT: JSON.stringify(needs) },
          exit: (code: number) => {
            exitCode = code;
          },
        },
        console: { error() {} },
      });
      expect(exitCode, result).toBe(result === 'success' ? 0 : 1);
    }
  });

  it('runs all macOS checks on one runner without downloading a previous build', async () => {
    const { jobs } = parse(await readWorkflow('ci.yml'));
    const hosts = Object.keys(jobs).filter(
      (id) =>
        jobs[id]['runs-on'] === 'macos-latest' ||
        JSON.stringify(jobs[id].strategy ?? {}).includes('macos-latest'),
    );
    expect(hosts).toEqual(['macos']);
    const mac = jobs.macos;
    expect(mac['runs-on']).toBe('macos-latest');
    expect(mac.strategy).toBeUndefined();
    expect(mac.needs).toBeUndefined();
    expect(mac.if).toBeUndefined();
    expect(mac['continue-on-error']).toBeUndefined();
    expect(
      mac.steps.some((s: { uses?: string }) => s.uses?.startsWith('actions/download-artifact@')),
    ).toBe(false);
    const commands = mac.steps.map((s: { run?: string }) => s.run ?? '');
    expect(commands).toContain('pnpm build');
    for (const command of [
      'pnpm package:desktop --dir',
      'pnpm test:runtime-smoke',
      'pnpm test:package-e2e',
      'pnpm test:sdk ',
      'pnpm check:badcase-registration',
      'pnpm test:core-regressions --shard=1/1',
    ]) {
      const index = commands.findIndex((run: string) => run.startsWith(command));
      expect(index, command).toBeGreaterThan(commands.indexOf('pnpm build'));
      expect(mac.steps[index].if, command).toBeUndefined();
      expect(mac.steps[index]['continue-on-error'], command).toBeUndefined();
    }
  });

  it('uses ad-hoc signing only in the macOS desktop packaging step on PRs', async () => {
    const { jobs } = parse(await readWorkflow('ci.yml'));
    const steps = jobs.macos.steps.filter(
      (step: { env?: Record<string, string> }) => step.env?.CSC_FOR_PULL_REQUEST,
    );
    expect(steps).toEqual([
      expect.objectContaining({
        run: 'pnpm package:desktop --dir',
        env: { CSC_FOR_PULL_REQUEST: 'true', CSC_NAME: '-', CSC_IDENTITY_AUTO_DISCOVERY: 'false' },
      }),
    ]);
    for (const id of ['build-linux', 'build-windows']) {
      expect(JSON.stringify(jobs[id])).not.toContain('CSC_FOR_PULL_REQUEST');
    }
  });

  it('retains shared builds for seven days for delayed CI retries', async () => {
    const { jobs } = parse(await readWorkflow('ci.yml'));
    for (const id of ['build-linux', 'build-windows']) {
      const upload = jobs[id].steps.find(
        (step: { with?: { path?: string } }) => step.with?.path === 'dist/',
      );
      expect(upload.with['retention-days'], id).toBe(7);
    }
  });

  it('builds once per operating system and shares complete outputs with test shards', async () => {
    const ci = parse(await readWorkflow('ci.yml'));
    for (const [name, version] of [
      ['build-linux', '22.16.0'],
      ['build-windows', 24],
      ['macos', 24],
    ] as const) {
      const build = ci.jobs[name];
      const commands = build.steps.map((step: { run?: string }) => step.run);
      expect(commands.filter((run: string) => run === 'pnpm build')).toHaveLength(1);
      expect(commands.indexOf('pnpm package:desktop --dir')).toBeGreaterThan(
        commands.indexOf('pnpm build'),
      );
      expect(
        build.steps.find((step: { uses?: string }) => step.uses?.startsWith('actions/setup-node@'))
          .with['node-version'],
      ).toBe(version);
      if (name === 'macos') continue;
      const upload = build.steps.find((step: { uses?: string }) =>
        step.uses?.startsWith('actions/upload-artifact@'),
      );
      expect(upload.with).toMatchObject({
        name: 'build-' + build['runs-on'],
        path: 'dist/',
        'if-no-files-found': 'error',
      });
    }
    for (const name of Object.keys(ci.jobs)) {
      const job = ci.jobs[name];
      if (!['build-linux', 'build-windows'].includes(job.needs?.[0]) || name === 'ci-required')
        continue;
      expect(
        job.steps.some(
          (step: { run?: string }) =>
            step.run === 'pnpm build' || step.run === 'pnpm exec tsc --pretty false',
        ),
        name,
      ).toBe(false);
      const download = job.steps.find((step: { uses?: string }) =>
        step.uses?.startsWith('actions/download-artifact@'),
      );
      expect(download?.with, name).toEqual({ name: 'build-' + job['runs-on'], path: 'dist' });
      expect(download?.if, name).toBeUndefined();
      expect(download?.['continue-on-error'], name).toBeUndefined();
    }
  });
  it('runs all Windows badcase shards with separate evidence and the original deadline', async () => {
    const workflow = parse(await readWorkflow('ci.yml'));
    const core = workflow.jobs['core-regressions'];
    expect(core['timeout-minutes']).toBe(180);
    expect(core.strategy['fail-fast']).toBe(false);
    const matrix = core.strategy.matrix.include;
    expect(matrix.filter((item: { os: string }) => item.os === 'windows-latest')).toEqual(
      [1, 2, 3, 4].map((shard) => ({ os: 'windows-latest', shard, shards: 4 })),
    );
    expect(matrix).toHaveLength(4);
    const mac = workflow.jobs.macos;
    expect(mac.steps.find((step: { id?: string }) => step.id === 'core-tests').run).toBe(
      'pnpm test:core-regressions --shard=1/1',
    );
    const evidence = mac.steps.find(
      (step: { name?: string }) => step.name === 'Preserve core regression evidence',
    );
    expect(evidence.with.name).toBe('core-regressions-macos-latest-1');
    expect(evidence.with.path).toBe('coverage/core-regressions/');
    for (const job of [core, mac]) {
      const upload = job.steps.find(
        (step: { name?: string }) => step.name === 'Preserve core regression evidence',
      );
      expect(upload.if).toBe("always() && steps.core-tests.outcome != 'skipped'");
    }
    const linux = workflow.jobs['core-regression-report'];
    expect(linux.needs).toBe('quality');
    expect(
      linux.steps.some(
        (step: { run?: string }) =>
          step.run === 'pnpm test:core-regressions --verify-report coverage/vitest-results.json',
      ),
    ).toBe(true);
    expect(
      linux.steps.some((step: { uses?: string }) =>
        step.uses?.startsWith('actions/download-artifact@'),
      ),
    ).toBe(true);
    expect(workflow.jobs['ci-required'].needs).toContain('core-regression-report');
    expect(
      core.steps.some(
        (step: { run?: string }) =>
          step.run ===
          'pnpm test:core-regressions --shard=${{ matrix.shard }}/${{ matrix.shards }}',
      ),
    ).toBe(true);
    expect(
      core.steps.find((step: { uses?: string }) =>
        step.uses?.startsWith('actions/upload-artifact@'),
      ).with.name,
    ).toBe('core-regressions-${{ matrix.os }}-${{ matrix.shard }}');
    expect(workflow.jobs['ci-required'].needs).toContain('core-regressions');
  });
  it('prepares locked Python dependencies before Node regression jobs invoke the Eval harness', async () => {
    const workflow = parse(await readWorkflow('ci.yml'));
    for (const name of ['quality', 'core-regressions', 'macos', 'node-compatibility']) {
      const steps = workflow.jobs[name].steps;
      const python = steps.findIndex((step: { uses?: string }) =>
        step.uses?.startsWith('actions/setup-python@'),
      );
      const uv = steps.findIndex((step: { uses?: string }) =>
        step.uses?.startsWith('astral-sh/setup-uv@'),
      );
      const sync = steps.findIndex(
        (step: { run?: string }) => step.run === 'uv sync --locked --extra dev --extra langsmith',
      );
      expect(python).toBeGreaterThanOrEqual(0);
      expect(uv).toBeGreaterThan(python);
      expect(sync).toBeGreaterThan(uv);
      expect(steps[sync]['working-directory']).toBe('eval');
    }
  });
  it('runs complete CI for pull requests and manual requests without replaying it after merges', async () => {
    for (const name of ['ci.yml', 'security.yml']) {
      const workflow = parse(await readWorkflow(name));
      expect(workflow.on).not.toHaveProperty('push');
      expect(workflow.on).toHaveProperty('pull_request');
      expect(workflow.on).not.toHaveProperty('paths');
      expect(workflow.on.pull_request?.paths).toBeUndefined();
      expect(workflow.concurrency['cancel-in-progress']).toBe(true);
    }
    const ci = parse(await readWorkflow('ci.yml'));
    const security = parse(await readWorkflow('security.yml'));
    expect(ci.on).toHaveProperty('workflow_dispatch');
    expect(security.on.schedule).toEqual([{ cron: '31 2 * * 4' }]);
  });

  it('publishes only a successful PR coverage report for the exact merged master tree', async () => {
    const ci = parse(await readWorkflow('ci.yml'));
    const workflow = parse(await readWorkflow('master-coverage.yml'));
    expect(workflow.on).toEqual({ push: { branches: ['master'] } });
    expect(workflow.permissions).toEqual({
      actions: 'read',
      contents: 'read',
      'pull-requests': 'read',
    });
    expect(Object.keys(workflow.jobs)).toEqual(['publish']);
    const quality = ci.jobs.quality.steps;
    const recordCoverage = quality.findIndex(
      (step: { name?: string }) => step.name === 'Record tested PR and Git tree',
    );
    expect(recordCoverage).toBeGreaterThan(
      quality.findIndex((step: { id?: string }) => step.id === 'tests'),
    );
    expect(recordCoverage).toBeLessThan(
      quality.findIndex((step: { name?: string }) => step.name === 'Upload coverage report'),
    );
    expect(quality[recordCoverage].if).toContain("steps.tests.outcome == 'success'");
    expect(quality[recordCoverage].run).toContain("git rev-parse 'HEAD^{tree}'");
    expect(
      quality.find((step: { name?: string }) => step.name === 'Upload coverage to Codecov').if,
    ).toContain("github.ref == 'refs/heads/master'");
    const steps = workflow.jobs.publish.steps;
    const checkout = steps.find((step: { uses?: string }) =>
      step.uses?.startsWith('actions/checkout@'),
    );
    expect(checkout.with['persist-credentials']).toBe(false);
    const download = steps.find((step: { uses?: string }) =>
      step.uses?.startsWith('actions/download-artifact@'),
    );
    expect(download.with).toMatchObject({
      name: 'coverage',
      'run-id': '${{ steps.source.outputs.run_id }}',
    });
    const matchTree = steps.findIndex(
      (step: { name?: string }) => step.name === 'Verify coverage source',
    );
    const upload = steps.findIndex((step: { uses?: string }) =>
      step.uses?.startsWith('codecov/codecov-action@'),
    );
    expect(matchTree).toBeGreaterThan(steps.indexOf(download));
    expect(matchTree).toBeLessThan(upload);
    for (const step of [checkout, download, steps[matchTree], steps[upload]]) {
      expect(step.if).toBe("steps.source.outputs.run_id != ''");
    }
    expect(steps[matchTree].run).toContain("git rev-parse 'HEAD^{tree}'");
    expect(steps[matchTree].run).toContain('pr-revision');
    expect(steps[matchTree].run).toContain('exit 1');
    expect(steps[upload].with).toMatchObject({
      override_commit: '${{ github.sha }}',
      override_branch: 'master',
      flags: 'unittests',
      disable_search: true,
      fail_ci_if_error: true,
    });
    expect(steps.map((step: { run?: string }) => step.run).join(' ')).not.toMatch(
      /pnpm|npm|pytest/u,
    );
  });

  it('selects successful CI for the PR that produced the pushed master commit', async () => {
    const workflow = parse(await readWorkflow('master-coverage.yml'));
    const script = workflow.jobs.publish.steps.find((step: { id?: string }) => step.id === 'source')
      .with.script;
    const repo = { owner: 'rpamis', repo: 'comet' };
    const merged = {
      number: 83,
      merged_at: '2026-11-20T10:00:00Z',
      merge_commit_sha: 'merged',
      base: { ref: 'master' },
      head: { sha: 'reviewed', ref: '056', repo: { id: 42 } },
    };
    const sourceRun = {
      id: 222,
      pull_requests: [{ number: 83 }],
      head_repository: { id: 42 },
      head_branch: '056',
    };
    const unrelated = {
      id: 111,
      pull_requests: [{ number: 19 }],
      head_repository: { id: 42 },
      head_branch: '056',
    };
    const notices: string[] = [];
    async function findSource(prs: unknown[], runs: unknown[]) {
      const outputs: Record<string, unknown> = {};
      await runInNewContext(`(async () => {\n${script}\n})()`, {
        context: { sha: 'merged', repo },
        core: {
          notice: (message: string) => notices.push(message),
          setOutput: (key: string, value: unknown) => {
            outputs[key] = value;
          },
        },
        github: {
          rest: {
            repos: {
              listPullRequestsAssociatedWithCommit: async (query: unknown) => {
                expect(query).toMatchObject({ ...repo, commit_sha: 'merged' });
                return { data: prs };
              },
            },
            actions: {
              listWorkflowRuns: async (query: unknown) => {
                expect(query).toMatchObject({
                  ...repo,
                  workflow_id: 'ci.yml',
                  event: 'pull_request',
                  head_sha: 'reviewed',
                  status: 'success',
                });
                return { data: { workflow_runs: runs } };
              },
            },
          },
        },
      });
      return outputs;
    }
    await expect(
      findSource([{ ...merged, merge_commit_sha: 'old' }, merged], [unrelated, sourceRun]),
    ).resolves.toEqual({ pr_number: 83, run_id: 222 });
    await expect(findSource([merged], [{ ...sourceRun, pull_requests: [] }])).resolves.toEqual({
      pr_number: 83,
      run_id: 222,
    });
    await expect(findSource([{ ...merged, merge_commit_sha: 'old' }], [])).resolves.toEqual({});
    expect(notices).toEqual([expect.stringMatching(/coverage reuse skipped/iu)]);
    await expect(findSource([merged], [unrelated])).rejects.toThrow(/successful PR CI/u);
  });

  it('uploads Dashboard browser reports and traces from the configured root coverage directory', async () => {
    const ci = parse(await readWorkflow('ci.yml'));
    const report = ci.jobs['dashboard-e2e'].steps.find((step: { uses?: string }) =>
      step.uses?.startsWith('actions/upload-artifact@'),
    );
    expect(report.if).toBe('always()');
    expect(report.with.path.trim().split('\n')).toEqual([
      'coverage/playwright-report/',
      'coverage/playwright-results/',
    ]);
    expect(report.with['if-no-files-found']).toBe('warn');
    const config = await fs.readFile('test/domains/dashboard/playwright.config.ts', 'utf8');
    expect(config).toContain("new URL('../../../coverage/playwright-results', import.meta.url)");
    expect(config).toContain("new URL('../../../coverage/playwright-report', import.meta.url)");
    expect(config).toContain("trace: 'retain-on-failure'");
  });

  it('finishes the complete Node 22 suite in independent shards with retained failure reports', async () => {
    const ci = parse(await readWorkflow('ci.yml'));
    const node = ci.jobs['node-compatibility'];
    expect(node.strategy['fail-fast']).toBe(false);
    expect(node.strategy.matrix.shard).toEqual([1, 2]);
    const upstream = node.steps.find(
      (step: { run?: string }) => step.run === 'pnpm test:openspec-upstream',
    );
    expect(upstream.if).toBe('matrix.shard == 1');
    expect(
      ci.jobs.quality.steps.find(
        (step: { run?: string }) => step.run === 'pnpm test:openspec-upstream',
      ).if,
    ).toBeUndefined();
    expect(node['timeout-minutes']).toBeGreaterThanOrEqual(40);
    const tests = node.steps.find((step: { id?: string }) => step.id === 'node22-tests');
    expect(tests.run).toContain('pnpm test --shard=${{ matrix.shard }}/2');
    expect(tests.run).not.toContain('--exclude');
    expect(tests.run).toContain('--outputFile.json=coverage/node22/results.json');
    const report = node.steps.find((step: { uses?: string }) =>
      step.uses?.startsWith('actions/upload-artifact@'),
    );
    expect(report.if).toContain('always()');
    expect(report.with.name).toContain('${{ matrix.shard }}');
    expect(ci.jobs['ci-required'].needs).toContain('node-compatibility');
  });

  it('reuses every Linux Runtime file from quality while retaining real Docker and other OS execution', async () => {
    const workflow = parse(await readWorkflow('ci.yml'));
    const pkg = JSON.parse(await fs.readFile('package.json', 'utf8'));
    const runtime = workflow.jobs['runtime-smoke'];
    const ordinary = runtime.steps.filter(
      (step: { name?: string; run?: string }) =>
        step.run &&
        step.name !== 'Verify Eval cancellation against real Docker containers' &&
        (/vitest run/u.test(step.run) || /test:native-parallel|test:runtime-smoke/u.test(step.run)),
    );
    expect(ordinary).toHaveLength(6);
    for (const step of ordinary) {
      expect(step.if).toBeUndefined();
      expect(workflow.jobs.macos.steps).toContainEqual(step);
      expect(step['continue-on-error']).toBeUndefined();
    }
    const files = [
      ...new Set<string>(
        ordinary.flatMap((step: { run: string }) => {
          const command = step.run.startsWith('pnpm test:')
            ? pkg.scripts[step.run.slice('pnpm '.length)]
            : step.run;
          return command.match(/test\/[^\s]+\.test\.ts/gu) ?? [];
        }),
      ),
    ];
    expect(files).toHaveLength(20);
    await Promise.all(files.map((file) => fs.access(file)));
    const linux = workflow.jobs['core-regression-report'];
    expect(linux.needs).toBe('quality');
    const download = linux.steps.findIndex((step: { uses?: string }) =>
      step.uses?.startsWith('actions/download-artifact@'),
    );
    expect(download).toBeGreaterThanOrEqual(0);
    expect(linux.steps[download].with).toEqual({ name: 'coverage', path: 'coverage' });
    const verification = linux.steps.findIndex(
      (step: { name?: string }) =>
        step.name === 'Verify Linux Runtime coverage in the same workflow report',
    );
    expect(verification).toBeGreaterThan(download);
    const step = linux.steps[verification];
    expect(step.if).toBeUndefined();
    expect(step['continue-on-error']).toBeUndefined();
    expect(step.run).toContain(
      "import { assertCoreRegressionReport } from './scripts/lint/core-regressions.mjs';",
    );
    const source = step.run.match(/^node --input-type=module <<'NODE'\n([\s\S]+)\nNODE\n?$/u)?.[1];
    expect(source).toBeDefined();
    const body = source!.replace(/^import .*;\n/gmu, '');
    const complete = {
      success: true,
      numFailedTests: 0,
      numFailedTestSuites: 0,
      numRuntimeErrorTestSuites: 0,
      testResults: files.map((file) => ({
        name: path.resolve(file),
        assertionResults: [{ fullName: 'platform regression', status: 'passed' }],
      })),
    };
    const verify = (report: typeof complete) =>
      runInNewContext(body + '\nfiles;', {
        readFileSync: (file: string, encoding: string) => {
          expect(file).toBe('coverage/vitest-results.json');
          expect(encoding).toBe('utf8');
          return JSON.stringify(report);
        },
        assertCoreRegressionReport,
        process: { cwd: () => process.cwd(), platform: process.platform },
        console: { log: () => undefined },
      });
    expect(verify(complete)).toEqual(files);
    expect(() => verify({ ...complete, testResults: complete.testResults.slice(1) })).toThrow();
    const skipped = structuredClone(complete);
    skipped.testResults[0].assertionResults[0].status = 'pending';
    expect(() => verify(skipped)).toThrow();
    const failed = structuredClone(complete);
    failed.success = false;
    failed.numFailedTests = 1;
    failed.testResults[0].assertionResults[0].status = 'failed';
    expect(() => verify(failed)).toThrow();
    const docker = workflow.jobs['runtime-linux'].steps.find(
      (item: { name?: string }) =>
        item.name === 'Verify Eval cancellation against real Docker containers',
    );
    expect(docker.if).toBeUndefined();
    expect(workflow.jobs['runtime-linux']['runs-on']).toBe('ubuntu-latest');
    expect(docker.env.COMET_EVAL_DOCKER_INTEGRATION).toBe('1');
    expect(docker.run).toContain('docker pull alpine:3.21');
    expect(docker.run).toContain(
      'test/domains/eval/eval-container-cleanup.integration.test.ts --maxWorkers=1',
    );
    expect(docker['continue-on-error']).toBeUndefined();
    expect(workflow.jobs['ci-required'].needs).toContain('core-regression-report');
    expect(workflow.jobs['ci-required'].needs).toContain('runtime-smoke');
  });

  it('executes DSH installation and PowerShell protocol regressions on the OS matrix', async () => {
    const workflow = parse(await readWorkflow('ci.yml'));
    const runtime = workflow.jobs['runtime-smoke'];
    expect(runtime['runs-on']).toBe('windows-latest');
    const commands = runtime.steps.map((step: { run?: string }) => step.run ?? '').join('\n');
    expect(commands).toContain('test/domains/skill/dsh-hooks.test.ts');
    expect(commands).toContain('test/platform/dsh-profiles.test.ts');
  });

  it('exercises workspace identity and storage regressions on every runtime OS', async () => {
    const workflow = parse(await readWorkflow('ci.yml'));
    const runtime = workflow.jobs['runtime-smoke'];
    expect(
      [workflow.jobs['runtime-linux'], workflow.jobs.macos, runtime].map((job) => job['runs-on']),
    ).toEqual(['ubuntu-latest', 'macos-latest', 'windows-latest']);
    const commands = runtime.steps.map((step: { run?: string }) => step.run ?? '').join('\n');
    expect(commands).toContain('test/platform/workspace-runtime.test.ts');
    expect(commands).toContain(
      'test/domains/workflow-contract/workspace-runtime-entrypoints.test.ts',
    );
    expect(commands).toContain(
      'test/domains/workflow-contract/workspace-runtime-current-business.test.ts',
    );
    expect(commands).not.toContain('test/domains/workflow-contract/workspace-runtime.test.ts');
  });

  it('runs CLI-owned process cleanup regressions without competing test workers', async () => {
    const workflow = parse(await readWorkflow('ci.yml'));
    const step = workflow.jobs['runtime-smoke'].steps.find(
      (step: { name?: string }) => step.name === 'CLI-owned process cleanup regressions',
    );
    expect(step.run).toContain('--maxWorkers=1');
    expect(step.run).toContain('test/platform/process/owned-command-termination.test.ts');
    expect(step.run).toContain('test/platform/process/node-cli-command.test.ts');
    expect(step.run).toContain('test/platform/process/process-identity.test.ts');
    expect(step.if).toBeUndefined();
    expect(workflow.jobs.macos.steps).toContainEqual(step);
    expect(step['continue-on-error']).toBeUndefined();
  });

  it('builds and requires the real Runtime API cases in Eval static checks', async () => {
    const workflow = parse(await readWorkflow('ci.yml'));
    const job = workflow.jobs['eval-static'];
    const steps = job.steps as Array<{
      name?: string;
      run?: string;
      shell?: string;
      'working-directory'?: string;
      if?: string;
      'continue-on-error'?: boolean;
    }>;
    const install = steps.findIndex((step) => step.run?.startsWith('pnpm install'));
    const build = steps.findIndex((step) => step.name === 'Restore compiled outputs');
    const tests = steps.findIndex((step) => step.run?.startsWith('uv run pytest'));
    const required = steps.findIndex(
      (step) => step.name === 'Require real Runtime API cases to pass',
    );

    expect(install).toBeGreaterThanOrEqual(0);
    expect(build).toBeGreaterThan(install);
    expect(tests).toBeGreaterThan(build);
    expect(required).toBeGreaterThan(tests);
    expect(steps[build]['working-directory']).toBeUndefined();
    expect(steps[build].if).toBeUndefined();
    expect(steps[build]['continue-on-error']).toBeUndefined();
    expect(job.defaults.run['working-directory']).toBe('eval');
    expect(steps[tests].run).toContain('--junitxml=eval-static.xml');
    expect(steps[required].shell).toBe('python {0}');
    expect(steps[required].if).toBeUndefined();
    expect(steps[required]['continue-on-error']).toBeUndefined();
    expect(steps[required].run).toContain(
      'test_current_checkpoint_api_validates_generated_v1_and_v2_content',
    );
    for (const scenario of ['foreign-fence', 'history-owner', 'owner-symlink', 'runtime-symlink']) {
      expect(steps[required].run).toContain(
        `test_current_runtime_owner_api_uses_workspace_identity_not_fence_target[${scenario}]`,
      );
    }
  });

  it('runs the required CI contract for every pull request', async () => {
    const workflow = await readWorkflow('ci.yml');
    const packageJson = JSON.parse(await fs.readFile('package.json', 'utf8')) as {
      scripts?: Record<string, string>;
      engines?: { node?: string };
    };

    expect((parse(workflow) as { on: Record<string, unknown> }).on).toHaveProperty('pull_request');
    expect(workflow).toContain('cancel-in-progress: true');
    expect(workflow).toContain('pnpm check:generated');
    expect(workflow.indexOf('pnpm check:generated')).toBeLessThan(workflow.indexOf('pnpm build'));
    expect(workflow).toContain('git diff --exit-code -- assets');
    expect(workflow).toContain('pnpm test:coverage');
    expect(workflow).toContain('pnpm test:runtime-smoke');
    expect(workflow).toContain('pnpm test:package-e2e');
    expect(workflow).toContain('pnpm test:dashboard-e2e');
    expect(workflow).toContain('uv sync --locked --extra dev --extra langsmith');
    expect(workflow).toContain(
      'uv run pytest -q local/tests/scaffold local/tests/tasks/test_validation_scripts.py',
    );
    expect(workflow).toContain('ci-required:');
    expect(packageJson.engines?.node).toBe('^22.16.0 || >=24.0.0');
    expect(workflow).toContain('node-version: 22.16.0');
    expect(workflow).toContain('Verify package on the minimum supported Node version');
    expect(packageJson.scripts?.['test:package-e2e']).toBe('node scripts/release/package-e2e.mjs');

    const ci = parse(workflow) as {
      jobs?: Record<
        string,
        {
          needs?: string[];
          strategy?: { matrix?: { os?: string[] } };
          steps?: Array<{ run?: string }>;
        }
      >;
    };
    for (const name of ['package-linux', 'package-e2e', 'macos']) {
      const commands = ci.jobs?.[name]?.steps?.map((step) => step.run);
      expect(commands?.filter((run) => run === 'pnpm test:package-e2e')).toHaveLength(
        name === 'package-linux' ? 2 : 1,
      );
      expect(ci.jobs?.['ci-required']?.needs).toContain(name);
    }
    for (const jobName of ['quality', 'node-compatibility']) {
      expect(ci.jobs?.[jobName]?.steps?.map((step) => step.run)).toContain(
        'pnpm test:openspec-upstream',
      );
    }
    expect(ci.jobs?.['dashboard-e2e']?.steps?.map((step) => step.run)).toContain(
      'pnpm install --frozen-lockfile --ignore-scripts',
    );
    expect(ci.jobs?.['dashboard-e2e']?.steps?.map((step) => step.run)).toContain(
      'pnpm exec playwright install --only-shell chromium',
    );
  });

  it('requires native Windows Eval artifact safety with locked base dependencies and non-skipped cases', async () => {
    const ci = parse(await readWorkflow('ci.yml'));
    const job = ci.jobs['eval-windows'];
    expect(job['runs-on']).toBe('windows-latest');
    expect(job.if).toBeUndefined();
    expect(job['continue-on-error']).toBeUndefined();
    expect(job.defaults.run['working-directory']).toBe('eval');
    expect(job.steps.map((step: { run?: string }) => step.run)).toContain(
      'uv sync --locked --no-default-groups',
    );
    const tests = job.steps.find((step: { id?: string }) => step.id === 'artifact-tests');
    expect(tests.run).toContain('uv run --locked --no-sync pytest -q');
    for (const file of [
      'test_workspace_artifacts.py',
      'test_workspace_artifacts_windows.py',
      'test_logging.py',
      'test_profiles.py',
    ]) {
      expect(tests.run).toContain(`local/tests/scaffold/${file}`);
    }
    expect(tests.run).toContain('--junitxml=windows-artifacts.xml');
    const guard = job.steps.find((step: { shell?: string }) => step.shell === 'python {0}');
    expect(guard.run).toContain('sys.platform == "win32"');
    expect(guard.run).toContain('ET.parse("windows-artifacts.xml")');
    for (const name of [
      'test_windows_reads_unicode_nested_text',
      'test_windows_reads_long_path',
      'test_windows_skips_junctions',
      'test_windows_releases_handles',
      'test_windows_rejects_junction_root',
      'test_windows_skips_sharing_conflict',
      'test_windows_api_errors_are_environment_failures',
    ]) {
      expect(guard.run).toContain(name);
    }
    expect(guard.run).toContain('assert matches');
    expect(guard.run).toContain('case.find("skipped") is None');
    expect(guard.run).toContain('case.find("failure") is None');
    expect(guard.run).toContain('case.find("error") is None');
    expect(guard.if).toBeUndefined();
    expect(guard['continue-on-error']).toBeUndefined();
    expect(job.steps.indexOf(guard)).toBeGreaterThan(job.steps.indexOf(tests));
    const report = job.steps.find((step: { uses?: string }) =>
      step.uses?.startsWith('actions/upload-artifact@'),
    );
    expect(report.if).toContain('always()');
    expect(report.with.path).toBe('eval/windows-artifacts.xml');
    expect(report.with['if-no-files-found']).toBe('error');
    expect(ci.jobs['ci-required'].needs).toContain('eval-windows');
  });

  it('pins third-party actions to immutable commit SHAs', async () => {
    const names = await fs.readdir('.github/workflows');
    for (const name of names.filter((entry) => entry.endsWith('.yml'))) {
      const workflow = await readWorkflow(name);
      for (const match of workflow.matchAll(/uses:\s+([^\s#]+)/g)) {
        const reference = match[1];
        if (reference.startsWith('docker://') || reference.startsWith('./')) continue;
        expect(reference, `${name}: ${reference}`).toMatch(/@[0-9a-f]{40}$/);
      }
    }
  });

  it('canonicalizes only the existing macOS host temporary directory before package and SDK tests', async () => {
    const ci = parse(await readWorkflow('ci.yml')) as {
      jobs: Record<
        string,
        { 'runs-on': string; steps?: Array<{ name?: string; run?: string; if?: string }> }
      >;
    };
    const prepared = Object.entries(ci.jobs).flatMap(([job, config]) =>
      (config.steps ?? [])
        .filter((step) => step.run?.includes('TMPDIR='))
        .map((step) => ({ job, step })),
    );
    expect(prepared.map(({ job }) => job)).toEqual(['macos']);
    for (const { job, step } of prepared) {
      expect(step.if).toBeUndefined();
      const steps = ci.jobs[job].steps ?? [];
      expect(steps.indexOf(step)).toBeLessThan(
        steps.findIndex((item) => item.run?.startsWith('pnpm install ')),
      );
      const source = step.run?.match(/^node -e "([\s\S]+)"$/)?.[1];
      expect(source).toBeDefined();
      const writes: Array<[string, string]> = [];
      runInNewContext(source!, {
        process: { env: { GITHUB_ENV: '/job/environment' } },
        require: (name: string) => {
          if (name === 'node:os') return { tmpdir: () => '/var/host-temp' };
          if (name === 'node:fs')
            return {
              realpathSync: (target: string) => {
                expect(target).toBe('/var/host-temp');
                return '/private/var/host-temp';
              },
              appendFileSync: (target: string, content: string) => writes.push([target, content]),
            };
          throw new Error(`Unexpected preparation dependency: ${name}`);
        },
      });
      expect(writes).toEqual([['/job/environment', 'TMPDIR=/private/var/host-temp\n']]);
    }
  });

  it('uses the real existing Windows temporary directory for both TEMP and TMP before package and SDK tests', async () => {
    const ci = parse(await readWorkflow('ci.yml')) as {
      jobs: Record<
        string,
        { 'runs-on': string; steps?: Array<{ name?: string; run?: string; if?: string }> }
      >;
    };
    const prepared = Object.entries(ci.jobs).flatMap(([job, config]) =>
      (config.steps ?? [])
        .filter((step) => step.run?.includes('TEMP='))
        .map((step) => ({ job, step })),
    );
    expect(prepared.map(({ job }) => job).sort()).toEqual(['package-e2e', 'sdk-contracts']);
    for (const { job, step } of prepared) {
      expect(step.if).toBeUndefined();
      expect(ci.jobs[job]['runs-on']).toBe('windows-latest');
      const steps = ci.jobs[job].steps ?? [];
      expect(steps.indexOf(step)).toBeLessThan(
        steps.findIndex((item) => item.name === 'Restore compiled outputs'),
      );
      const source = step.run?.match(/^node -e "([\s\S]+)"$/)?.[1];
      expect(source).toBeDefined();
      const writes: Array<[string, string]> = [];
      const shortRoot = 'C:\\Users\\RUNNER~1\\AppData\\Local\\Temp';
      const realRoot = 'C:\\Users\\runneradmin\\AppData\\Local\\Temp';
      runInNewContext(source!, {
        process: { env: { GITHUB_ENV: 'D:\\job\\environment' } },
        require: (name: string) => {
          if (name === 'node:os') return { tmpdir: () => shortRoot };
          if (name === 'node:fs')
            return {
              realpathSync: Object.assign(() => shortRoot, {
                native: (target: string) => {
                  expect(target).toBe(shortRoot);
                  return realRoot;
                },
              }),
              appendFileSync: (target: string, content: string) => writes.push([target, content]),
            };
          throw new Error(`Unexpected preparation dependency: ${name}`);
        },
      });
      expect(writes).toEqual([['D:\\job\\environment', `TEMP=${realRoot}\nTMP=${realRoot}\n`]]);
    }
  });

  it('runs the Windows Classic lifecycle separately from other process-heavy SDK fixtures', async () => {
    const ci = parse(await readWorkflow('ci.yml')) as {
      jobs: Record<
        string,
        { steps: Array<{ name?: string; id?: string; run?: string; if?: string }> }
      >;
    };
    const steps = ci.jobs['sdk-contracts'].steps;
    const sdk = steps.find((step) => step.id === 'sdk-tests')!;
    const classic = steps.find((step) => step.id === 'classic-sdk-tests')!;
    expect(sdk.run).toContain('--maxWorkers=1');
    expect(sdk.run).toContain('--exclude test/domains/comet-classic/classic-application.test.ts');
    expect(classic.if).toBe(
      "${{ !cancelled() && matrix.shard == 1 && steps.sdk-tests.outcome != 'skipped' }}",
    );
    expect(classic.run).toContain(
      'vitest run test/domains/comet-classic/classic-application.test.ts',
    );
    expect(classic.run).toContain('--maxWorkers=1');
    expect(steps.indexOf(classic)).toBeGreaterThan(steps.indexOf(sdk));
  });

  it('runs macOS cold claim context delivery separately and uploads its results', async () => {
    const ci = parse(await readWorkflow('ci.yml')) as {
      jobs: Record<
        string,
        {
          steps: Array<{
            id?: string;
            run?: string;
            if?: string;
            uses?: string;
            with?: Record<string, unknown>;
          }>;
        }
      >;
    };
    const steps = ci.jobs.macos.steps;
    const sdk = steps.find((step) => step.id === 'sdk-tests')!;
    const claim = steps.find((step) => step.id === 'claim-context-tests')!;
    const upload = steps.find((step) => step.uses?.startsWith('actions/upload-artifact@'))!;
    expect(sdk.run).toContain('--exclude test/app/native-runtime-dispatch.test.ts');
    expect(claim.if).toBe("${{ !cancelled() && steps.sdk-tests.outcome != 'skipped' }}");
    expect(claim.run).toContain(
      'vitest run test/app/native-runtime-dispatch.test.ts --maxWorkers=1',
    );
    expect(claim.run).toContain('--outputFile.json=coverage/sdk/claim-context-results.json');
    expect(claim.run).not.toContain('--testNamePattern');
    expect(claim.run).not.toContain('--passWithNoTests');
    expect(steps.indexOf(claim)).toBeGreaterThan(steps.indexOf(sdk));
    expect(steps.indexOf(upload)).toBeGreaterThan(steps.indexOf(claim));
    expect(upload.with?.path).toBe('coverage/sdk/');
  });

  it('requires SDK contracts on every supported CI platform and the minimum Node version', async () => {
    const ci = parse(await readWorkflow('ci.yml')) as {
      on: { push: { branches: string[] }; workflow_dispatch?: unknown };
      jobs: Record<
        string,
        {
          needs?: string[];
          'timeout-minutes'?: number | string;
          strategy?: {
            'fail-fast'?: boolean;
            matrix?: {
              include?: Array<{ os: string; node: string; shard: number; shards: number }>;
            };
          };
          steps?: Array<{
            id?: string;
            run?: string;
            if?: string;
            uses?: string;
            with?: Record<string, unknown>;
          }>;
        }
      >;
    };
    const contracts = ci.jobs['sdk-contracts'];
    expect(contracts?.strategy?.matrix?.include).toEqual(
      Array.from({ length: 8 }, (_, index) => ({
        os: 'windows-latest',
        node: '24',
        shard: index + 1,
        shards: 8,
      })),
    );
    expect(contracts['timeout-minutes']).toBe(90);
    for (const [id, os, node] of [
      ['sdk-linux', 'ubuntu-latest', '22.16.0'],
      ['macos', 'macos-latest', 24],
    ] as const) {
      const steps = ci.jobs[id].steps ?? [];
      expect(
        steps.find((step) => step.uses?.startsWith('actions/setup-node@'))?.with?.['node-version'],
      ).toBe(node);
      expect(steps.find((step) => step.id === 'sdk-tests')?.run).toContain(
        'pnpm test:sdk --shard=1/1',
      );
      const report = steps.find((step) => step.with?.path === 'coverage/sdk/');
      expect(report?.with?.name).toBe(`sdk-results-${os}-node-${node}-shard-1-of-1`);
      expect(report?.if).toContain('always()');
      expect(ci.jobs['ci-required'].needs).toContain(id);
    }
    expect(contracts.strategy?.['fail-fast']).toBe(false);
    const test = contracts.steps?.find((step) => step.id === 'sdk-tests');
    expect(test?.run).toContain('pnpm test:sdk');
    expect(test?.run).toContain('--shard=${{ matrix.shard }}/${{ matrix.shards }}');
    expect(test?.run).toContain('--maxWorkers=1 --exclude');
    expect(test?.run).toContain('--outputFile.json=coverage/sdk/results.json');
    expect(
      contracts.steps?.find((step) => step.uses?.startsWith('actions/upload-artifact@'))?.if,
    ).toContain('always()');
    expect(
      contracts.steps?.find((step) => step.uses?.startsWith('actions/upload-artifact@'))?.with
        ?.name,
    ).toContain('-shard-${{ matrix.shard }}-of-${{ matrix.shards }}');
    expect(ci.jobs['ci-required'].needs).toEqual(
      expect.arrayContaining(['sdk-contracts', 'quality']),
    );
    expect(ci.jobs).not.toHaveProperty('sdk-api');
    expect(ci.jobs['ci-required'].needs).not.toContain('sdk-api');
    const qualitySteps = ci.jobs.quality.steps ?? [];
    expect(
      qualitySteps.find((step) => step.uses?.startsWith('actions/setup-node@'))?.with?.[
        'node-version'
      ],
    ).toBe(24);
    expect(qualitySteps.some((step) => step.run?.startsWith('pnpm test:coverage'))).toBe(true);
    expect(ci.on).toHaveProperty('workflow_dispatch');
  });

  it('checks frozen SDK recovery evidence before building and prevents install hooks from masking stale assets', async () => {
    const ci = parse(await readWorkflow('ci.yml')) as {
      jobs: Record<
        string,
        {
          steps?: Array<{
            name?: string;
            run?: string;
            uses?: string;
            with?: Record<string, unknown>;
          }>;
        }
      >;
    };
    const steps = ci.jobs.quality?.steps ?? [];
    expect(
      steps.find((step) => step.uses?.startsWith('actions/checkout@'))?.with?.['fetch-depth'],
    ).toBe(0);
    expect(steps.some((step) => step.run?.includes('pnpm check:sdk-fixtures'))).toBe(true);
    expect(steps.some((step) => step.run === 'pnpm check:sdk-api')).toBe(true);
    expect(steps.findIndex((step) => step.run?.includes('pnpm check:sdk-fixtures'))).toBeLessThan(
      steps.findIndex((step) => step.name === 'Restore compiled outputs'),
    );
    expect(steps.findIndex((step) => step.run === 'pnpm check:sdk-api')).toBeGreaterThan(
      steps.findIndex((step) => step.name === 'Restore compiled outputs'),
    );
    const buildSteps = ci.jobs['build-linux'].steps ?? [];
    expect(
      buildSteps.findIndex((step) => step.run === 'pnpm check:generated'),
    ).toBeGreaterThanOrEqual(0);
    expect(buildSteps.findIndex((step) => step.run === 'pnpm check:generated')).toBeLessThan(
      buildSteps.findIndex((step) => step.run === 'pnpm build'),
    );
    for (const job of Object.values(ci.jobs))
      for (const step of job.steps ?? [])
        if (step.run?.startsWith('pnpm install ')) expect(step.run).toContain('--ignore-scripts');
    expect(ci.jobs['package-e2e'].steps?.some((step) => step.run === 'pnpm check:sdk-api')).toBe(
      false,
    );
  });

  it('restores the CLI build before running Dashboard browser tests', async () => {
    const ci = parse(await readWorkflow('ci.yml'));
    const job = ci.jobs['dashboard-e2e'];
    expect([job.needs].flat()).toContain('build-linux');
    const index = job.steps.findIndex(
      (step: { run?: string }) => step.run === 'pnpm test:dashboard-e2e',
    );
    expect(job.steps.slice(0, index)).toContainEqual(
      expect.objectContaining({
        uses: expect.stringContaining('actions/download-artifact@'),
        with: expect.objectContaining({ name: 'build-ubuntu-latest', path: 'dist' }),
      }),
    );
  });

  it('builds Dashboard once through the browser test server', async () => {
    const ci = parse(await readWorkflow('ci.yml'));
    const commands = ci.jobs['dashboard-e2e'].steps.map((step: { run?: string }) => step.run);
    expect(commands).toContain('pnpm test:dashboard-e2e');
    expect(commands).not.toContain('pnpm build:dashboard');
    const config = await fs.readFile('test/domains/dashboard/playwright.config.ts', 'utf8');
    const server = await fs.readFile('scripts/dashboard-e2e-server.mjs', 'utf8');
    expect(config).toContain('node ../../../scripts/dashboard-e2e-server.mjs');
    expect(server).toContain("await run(pnpm, ['run', 'build:dashboard'])");
  });

  it('keeps the SDK suite connected to protocol, Creator, composition and public CLI regressions', async () => {
    const scripts = (
      JSON.parse(await fs.readFile('package.json', 'utf8')) as { scripts: Record<string, string> }
    ).scripts;
    for (const target of [
      'test/domains/engine',
      'test/domains/workflow-application',
      'test/domains/workflow-generation',
      'test/domains/workflow-creation',
      'test/domains/eval/application-eval.test.ts',
      'test/domains/comet-plugin/plugin-sdk.test.ts',
      'test/domains/comet-classic/classic-sdk',
      'test/domains/comet-native/native-sdk',
      'test/domains/comet-classic/classic-application.test.ts',
      'test/domains/comet-native/native-application.test.ts',
      'test/domains/comet-native/native-cli-v4-surface.test.ts',
      'test/app/application-distribution.test.ts',
      'test/app/application-eval.test.ts',
      'test/scripts/sdk-api.test.ts',
      'test/scripts/sdk-fixtures.test.ts',
    ])
      expect(scripts['test:sdk']).toContain(target);
  });

  it('keeps paid model regression manual and runs offline Eval tests in CI', async () => {
    const modelWorkflow = await readWorkflow('eval-regression.yml');
    const ciWorkflow = await readWorkflow('ci.yml');

    expect(modelWorkflow).toContain('workflow_dispatch:');
    expect(modelWorkflow).not.toContain('pull_request:');
    expect(modelWorkflow).toContain('args=(--suite current --count "$EVAL_COUNT"');
    expect(modelWorkflow).toContain('args+=(--collect-only)');
    expect(modelWorkflow).toContain('local/tests/scaffold/test_regression_check.py');
    expect(modelWorkflow).not.toContain('BENCH_LOOP_MAX_TURNS');
    const model = parse(modelWorkflow);
    expect(model.on.workflow_dispatch.inputs.mode.options).toEqual(['validate', 'collect']);
    expect(model.on.workflow_dispatch.inputs.count.options).toEqual(['1', '2', '3']);
    expect(model.jobs['model-regression'].steps.at(-1).with.name).toContain('github.sha');
    expect(ciWorkflow).toContain('eval-static:');
    expect(ciWorkflow).toContain('uv sync --locked --extra dev --extra langsmith');
    expect(ciWorkflow).toContain('uv run ruff check');
    expect(ciWorkflow).toContain(
      'uv run pytest -q local/tests/scaffold local/tests/tasks/test_validation_scripts.py',
    );
  });

  it('requires both actual core platforms before the paid Eval job', async () => {
    const source = await readWorkflow('eval-regression.yml');
    const workflow = parse(source);
    const core = workflow.jobs['core-regressions'];
    expect(core.needs).toEqual(['candidate-build']);
    expect(workflow.jobs['candidate-build']['runs-on']).toBe('ubuntu-latest');
    expect(core.steps.some((step: { run?: string }) => step.run === 'pnpm build')).toBe(false);
    for (const jobName of ['core-regressions', 'model-regression'])
      expect(
        workflow.jobs[jobName].steps.some(
          (step: { with?: Record<string, string> }) =>
            step.with?.name === 'eval-candidate-dist-${{ github.sha }}-${{ github.run_attempt }}',
        ),
      ).toBe(true);
    expect(core.strategy.matrix.os).toEqual(['ubuntu-latest', 'windows-latest']);
    expect(
      core.steps.some((step: { run?: string }) => step.run?.includes('--record-platform')),
    ).toBe(true);
    expect(workflow.jobs['model-regression'].needs).toEqual(['core-regressions']);
    expect(source).toContain('--core-platform-records');
    expect(source).toContain(
      'core-platform-windows-latest-${{ github.sha }}-${{ github.run_attempt }}',
    );
    expect(source).toContain(
      'core-platform-ubuntu-latest-${{ github.sha }}-${{ github.run_attempt }}',
    );
    expect(source).toContain('git config --global core.autocrlf false');
    for (const job of Object.values(workflow.jobs) as Array<{
      steps: Array<{ uses?: string; with?: Record<string, unknown> }>;
    }>)
      expect(job.steps.find((step) => step.uses?.startsWith('actions/checkout@'))?.with?.ref).toBe(
        '${{ github.sha }}',
      );
  });

  it('runs dependency review and CodeQL with least-privilege permissions', async () => {
    const workflow = await readWorkflow('security.yml');
    const dependabot = await fs.readFile('.github/dependabot.yml', 'utf8');

    expect(workflow).toContain('actions/dependency-review-action@');
    expect(workflow).toContain('github/codeql-action/init@');
    expect(workflow).toContain('security-events: write');
    expect(workflow).toContain('fail-on-severity: high');
    expect(dependabot).toContain('package-ecosystem: npm');
    expect(dependabot).toContain('package-ecosystem: pip');
    expect(dependabot).toContain('package-ecosystem: github-actions');
  });

  it('defines PR title linting with Comet-specific semantic scopes', async () => {
    const workflow = await readWorkflow('pr-title-lint.yml');

    expect(workflow).toContain('name: PR Title Lint');
    expect(workflow).toContain('pull-requests: read');
    expect(workflow).toContain('types: [opened, edited, reopened, ready_for_review]');
    expect(workflow).toContain('requireScope: false');
    expect(workflow).toContain('subjectPattern: ^.{1,72}$');
    for (const scope of [
      'app',
      'native',
      'classic',
      'hook',
      'dashboard',
      'platform',
      'workflow',
      'bundle',
      'engine',
      'integrations',
      'eval',
      'repo',
      'tests',
      'website',
    ]) {
      expect(workflow).toMatch(new RegExp(`^            ${scope}$`, 'm'));
    }
  });

  it('triages issue form areas with a trusted, least-privilege workflow', async () => {
    const workflow = await readWorkflow('issue-triage.yml');
    const issueForms = await Promise.all(
      ['bug_report.yml', 'feature_request.yml', 'question.yml'].map((name) =>
        fs.readFile(`.github/ISSUE_TEMPLATE/${name}`, 'utf8'),
      ),
    );

    expect(workflow).toMatch(/^ {2}issues:\s*$/m);
    expect(workflow).toContain('types: [opened, edited]');
    expect(workflow).toContain('issues: write');
    expect(workflow).toContain('actions/github-script@d746ffe35508b1917358783b479e04febd2b8f71');
    expect(workflow).toContain('needs-triage');
    expect(workflow).toContain("replace(/^[^A-Za-z0-9]+/, '')");
    expect(workflow).toContain('area:native');
    expect(workflow).toContain('area:hook');
    expect(workflow).toContain('area:workflow');
    expect(workflow).toContain('area:repo');
    expect(workflow).not.toContain('actions/checkout');

    for (const form of issueForms) {
      expect(form).toContain('Native workflow runtime');
      expect(form).toContain('Shared Hook / Hook Router');
    }
  });

  it('infers unique area labels from real unstructured issue reports', async () => {
    const classifier = await readIssueClassifier();
    const cases = [
      {
        number: 354,
        title: 'Question: 从mac换到windows工作后遇到问题（即使更新到最新版本也无效）',
        body: [
          '### ❓ Question',
          '',
          '暂时无法开始代码分析：仓库要求先执行只读命令 `comet resume-probe . --stdin --json`，但当前 Comet CLI 返回：',
          '',
          '```text',
          "error: unknown command 'resume-probe'",
          '```',
          '',
          '由于没有返回可用的 `nextCommand`，按仓库约定不能猜测或绕过工作流继续。请先更新/修复项目使用的 Comet CLI；完成后我再继续追踪工具调用循环。',
          '',
          '### 🎯 Topic',
          '',
          'None',
        ].join('\n'),
        expected: 'area:cli',
      },
      {
        number: 351,
        title: 'fix(native): avoid legacy 256 KiB limit for Portable v4 child discovery',
        body: [
          '## Summary',
          'Creating a Native Supervisor child in a linked Git worktree could fail when the parent Portable v4 state document exceeded the arbitrary 256 KiB change-document limit.',
          '',
          '## Root cause',
          '`listActiveNativeChangesOwnedByWorkspace()` calls `inspectNativeChangeStateDocument()`, whose document reader imposed `NATIVE_CHANGE_DOCUMENT_MAX_BYTES = 256 * 1024`.',
          '',
          '## Scope',
          'Native Runtime status/discovery and Supervisor child-worktree creation only. Classic behavior is out of scope.',
        ].join('\n'),
        expected: 'area:native',
      },
      {
        number: 352,
        title: 'feat: 明确区分 CodeGraph CLI、项目索引与 MCP 注册状态',
        body: [
          '## Problem',
          'Comet currently exposes CodeGraph integration, but the following states are separate:',
          '',
          '1. CodeGraph CLI is installed.',
          '2. The project has a usable `.codegraph` index.',
          '3. CodeGraph MCP is registered with a specific agent, such as Codex CLI.',
          '',
          '## Proposed solution',
          'Please make the CodeGraph CLI, project index, and MCP registration states explicit.',
        ].join('\n'),
        expected: 'area:core',
      },
    ];

    for (const issue of cases) {
      expect(classifyIssue(classifier, issue).targetArea, `Issue #${issue.number}`).toBe(
        issue.expected,
      );
    }
  });

  it('keeps ambiguous content unclassified and gives form selections priority', async () => {
    const classifier = await readIssueClassifier();

    expect(
      classifyIssue(classifier, {
        title: 'Native and Classic workflow compatibility',
        body: '## Summary\nThis report covers both Native and Classic workflows.',
      }).targetArea,
    ).toBeUndefined();

    expect(
      classifyIssue(classifier, {
        title: 'Native issue with a dashboard symptom',
        body: '### 🎯 Affected area\n\nDashboard',
      }).targetArea,
    ).toBe('area:dashboard');
  });

  it('keeps the maintenance task template backed by an existing task label', async () => {
    const template = await fs.readFile('.github/ISSUE_TEMPLATE/task.yml', 'utf8');

    expect(template).toContain("labels: ['task']");
  });

  it('greets first-time contributors from the trusted base workflow', async () => {
    const workflow = await readWorkflow('greeting-guideline-pr.yml');

    expect(workflow).toMatch(/^ {2}pull_request_target:$/m);
    expect(workflow).not.toMatch(/^ {2}pull_request:$/m);
    expect(workflow).toContain('pull-requests: write');
    expect(workflow).not.toContain('actions/checkout');
  });

  it('checks pull request template sections and reports actionable failures', async () => {
    const workflow = await readWorkflow('pr-template-check.yml');
    const template = await fs.readFile('.github/PULL_REQUEST_TEMPLATE.md', 'utf8');

    expect(workflow).toContain('pull_request_target:');
    expect(workflow).toContain('types: [opened, edited, reopened, synchronize, ready_for_review]');
    expect(workflow).toContain('pull-requests: write');
    expect(workflow).toContain('actions/github-script@d746ffe35508b1917358783b479e04febd2b8f71');
    expect(workflow).toContain('github.rest.repos.getContent');
    expect(workflow).toContain("path: '.github/PULL_REQUEST_TEMPLATE.md'");
    expect(workflow).toContain('context.payload.pull_request?.base?.sha');
    expect(workflow).toContain('parseSections(template)');
    expect(workflow).toContain('templateItems');
    expect(workflow).toContain('uncheckedChecklistItems');
    expect(workflow).toContain('github.rest.issues.createComment');
    expect(workflow).toContain('github.rest.issues.updateComment');
    expect(workflow).toContain('core.setFailed');
    expect(workflow).not.toContain('actions/checkout');
    expect(workflow).not.toContain('const requiredSections = [');
    expect(template).toMatch(/^##\s+.+$/m);
    expect(template).toMatch(/^- \[ \] .+$/m);
  });

  it('defines stale PR auto-closing with a manual dry-run mode', async () => {
    const workflow = await readWorkflow('stale-prs.yml');

    expect(workflow).toContain('workflow_dispatch:');
    expect(workflow).toContain('debug-only: ${{ inputs.dryRun || false }}');
    expect(workflow).toContain('days-before-stale: 90');
    expect(workflow).toContain('days-before-close: 30');
  });
});
