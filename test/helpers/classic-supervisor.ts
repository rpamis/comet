import { execFileSync, spawnSync } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, vi } from 'vitest';
import { stringify } from 'yaml';
import { runClassicCli } from '../../domains/comet-classic/classic-cli.js';
import { prepareClassicLegacyProject } from './classic-project.js';

const roots: string[] = [];
afterEach(async () => {
  vi.unstubAllEnvs();
  for (const root of roots.splice(0))
    await fs.rm(root, { recursive: true, force: true, maxRetries: 5 });
});

export function gitAt(root: string, ...args: string[]) {
  return execFileSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

export const supervisorPlan = {
  schema: 'comet.classic.children.v1',
  children: [
    { name: 'api', summary: 'Return a list', depends_on: [], covers: ['List results'] },
    { name: 'views', summary: 'Render results', depends_on: [], covers: ['Render empty state'] },
    {
      name: 'join',
      summary: 'Wire the list',
      depends_on: ['api', 'views'],
      covers: ['Load results'],
    },
  ],
};

export async function classicSupervisorFixture(generated = false) {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'classic supervisor '));
  roots.push(base);
  const root = path.join(base, 'repo');
  const home = path.join(base, 'home');
  await fs.mkdir(home);
  for (const key of ['HOME', 'USERPROFILE']) vi.stubEnv(key, home);
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1');
  await prepareClassicLegacyProject(root);
  const git = (...args: string[]) => gitAt(root, ...args);
  git('init', '-b', 'main');
  git('config', 'user.name', 'Comet Test');
  git('config', 'user.email', 'test@example.invalid');
  git('add', '--', '.comet/config.yaml', 'openspec/config.yaml');
  git('commit', '-m', 'baseline');
  git('switch', '-c', 'comet/parent');
  const dir = 'openspec/changes/parent';
  const plan = 'docs/superpowers/plans/parent.md';
  const put = async (ref: string, body: string) => {
    await fs.mkdir(path.dirname(path.join(root, ref)), { recursive: true });
    await fs.writeFile(path.join(root, ref), body);
  };
  const invokeAt = async (cwd: string, ...args: string[]) => {
    const argv = [args[0], '--json', ...args.slice(1)];
    const result = generated
      ? spawnSync(
          process.execPath,
          [path.resolve('assets/skills/comet/scripts/comet-' + args[0] + '.mjs'), ...argv.slice(1)],
          { cwd, encoding: 'utf8', windowsHide: true },
        )
      : await runClassicCli(argv, undefined, { projectRoot: cwd, invocationCwd: cwd });
    return JSON.parse(result.stdout!);
  };
  const invoke = (...args: string[]) => invokeAt(root, ...args);
  const ok = async (...args: string[]) => {
    const response = await invoke(...args);
    expect(response.exitCode, response.stderr ?? JSON.stringify(response).slice(0, 800)).toBe(0);
    return response.data;
  };
  const next = () => ok('state', 'next', 'parent');
  const supervisor = (...args: string[]) => ok('state', 'supervisor', 'parent', ...args);
  const init = async (mode = 'multi-session', contract = supervisorPlan) => {
    await put(dir + '/children.yaml', stringify(contract));
    return ok(
      'state',
      'init',
      'parent',
      'full',
      '--isolation',
      'branch',
      '--supervisor',
      mode,
      '--select',
    );
  };
  const artifacts = async () => {
    await put(dir + '/proposal.md', '# Proposal\nList available results.\n');
    await put(dir + '/design.md', '# Design\nUse an adapter.\n');
    await put(dir + '/tasks.md', '- [ ] Integrate the components <!-- comet-task:impl -->\n');
  };
  // All user decisions in this fixture are simulated and use the public approval paths.
  const build = async (pause = false) => {
    await artifacts();
    const preview = await ok('guard', 'parent', 'open');
    await ok('guard', 'parent', 'open', '--apply', '--approval-hash', preview.approvalHash);
    const design = await ok(
      'state',
      'propose-design',
      'parent',
      '--proposal',
      'Use an adapter for a list.',
    );
    await ok(
      'state',
      'decide-design',
      'parent',
      '--proposal-hash',
      design.wait.proposalHash,
      '--choice',
      'approved',
    );
    await put(
      dir + '/design.md',
      '---\ncomet_change: parent\nrole: technical-design\ncanonical_spec: openspec\n---\n# Technical design\nUse an adapter for a list.\n',
    );
    await ok(
      'state',
      'complete-design',
      'parent',
      '--design-doc',
      dir + '/design.md',
      '--approval-hash',
      design.wait.proposalHash,
    );
    await put(
      '.comet/configuration.json',
      JSON.stringify({
        build_mode: 'executing-plans',
        tdd_mode: 'tdd',
        review_mode: 'standard',
        subagent_dispatch: null,
      }),
    );
    const proposal = await ok(
      'state',
      'propose-build',
      'parent',
      '--file',
      '.comet/configuration.json',
    );
    await ok(
      'state',
      'decide-build',
      'parent',
      '--proposal-hash',
      proposal.wait.proposalHash,
      '--choice',
      'approved',
    );
    await put(
      plan,
      '<!-- comet-task-authority: ' +
        dir +
        '/tasks.md -->\n# Plan\n<!-- comet-task-ref:impl -->\nIntegrate and validate.\n',
    );
    return ok('state', 'submit-plan', 'parent', '--plan', plan, ...(pause ? ['--pause'] : []));
  };
  return {
    root,
    git,
    dir,
    plan,
    put,
    invoke,
    invokeAt,
    ok,
    init,
    artifacts,
    build,
    next,
    supervisor,
  };
}
