import '../../helpers/isolated-agent-home.js';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect, it, vi } from 'vitest';
import { createOpenSpecArchiveFixture } from '../../helpers/classic-openspec-fixture.js';
import { stringify } from 'yaml';
import {
  classicSupervisorFixture,
  gitAt,
  supervisorPlan,
} from '../../helpers/classic-supervisor.js';

it('creates real OpenSpec Child changes under one Supervisor and preserves an unrelated change on name collision', async () => {
  const f = await classicSupervisorFixture(true);
  await f.init();
  await f.build();
  const changes = path.join(f.root, 'openspec', 'changes');
  const active = async () =>
    (await fs.readdir(changes)).filter((item) => item !== 'archive').sort();
  expect(await active()).toEqual(['parent']);
  const ready = await f.supervisor('prepare');
  expect(await active()).toEqual(['api', 'join', 'parent', 'views']);
  const workspace = ready.supervisor.actions[0].worktree;
  const outside = await f.invokeAt(workspace, 'state', 'next', 'api');
  expect(outside.exitCode).not.toBe(0);
  expect(outside.stderr).toContain('parent integration workspace');
  expect(gitAt(workspace, 'status', '--porcelain')).toBe('');
  expect((await f.next()).run.revision).toBe(ready.run.revision);
  for (const child of supervisorPlan.children) {
    const dir = path.join(changes, child.name);
    expect(await fs.readFile(path.join(dir, 'proposal.md'), 'utf8')).toContain(child.summary);
    expect(await fs.readFile(path.join(dir, 'tasks.md'), 'utf8')).toContain(
      '- [ ] ' + child.covers[0],
    );
    expect(await fs.readFile(path.join(dir, 'design.md'), 'utf8')).toContain(
      'Use an adapter for a list.',
    );
    expect(await f.ok('state', 'next', child.name)).toMatchObject({
      change: child.name,
      supervisorParent: 'parent',
      supervisorChild: { name: child.name, relativePath: 'openspec/changes/' + child.name },
      workspace: { projectRoot: f.root },
      continuation: { commandArgs: ['comet', 'state', 'next', 'parent', '--json'] },
    });
    expect(
      (await f.invoke('state', 'init', child.name, 'full', '--isolation', 'branch')).exitCode,
    ).not.toBe(0);
  }
  expect((await f.next()).run.revision).toBe(ready.run.revision);
  const other = await classicSupervisorFixture(true);
  await other.init();
  await other.build();
  await other.put('openspec/changes/views/proposal.md', 'A different change');
  expect((await other.invoke('state', 'supervisor', 'parent', 'prepare')).exitCode).not.toBe(0);
  expect(
    await fs.readFile(path.join(other.root, 'openspec/changes/views/proposal.md'), 'utf8'),
  ).toBe('A different change');
  expect(await fs.readdir(path.join(other.root, 'openspec/changes'))).not.toContain('api');
  expect(other.git('worktree', 'list', '--porcelain').match(/^worktree /gmu)).toHaveLength(1);
}, 180_000);

it('requires explicit Supervisor selection and leaves ordinary full and legacy batch items alone', async () => {
  const f = await classicSupervisorFixture();
  await f.put(f.dir + '/children.yaml', stringify(supervisorPlan));
  const flags = ['--isolation', 'branch', '--supervisor', 'multi-session'];
  for (const args of [
    ['hotfix', ...flags],
    ['tweak', ...flags],
    ['full', ...flags, '--runtime', 'compat'],
    ['full', '--supervisor', 'single-session'],
    ['full', ...flags, '--supervisor', 'single-session'],
    ['full', '--isolation', 'branch', '--supervisor', 'unsupported'],
  ])
    expect((await f.invoke('state', 'init', 'parent', ...args)).exitCode).not.toBe(0);
  const legacyBatch = '.comet/batches/original.json';
  const saved = JSON.stringify({ version: 1, changes: [{ name: 'parent', status: 'pending' }] });
  await f.put(legacyBatch, saved);
  const ordinary = await f.ok(
    'state',
    'init',
    'parent',
    'full',
    '--isolation',
    'branch',
    '--select',
  );
  expect(ordinary.supervisor).toBeUndefined();
  expect(ordinary.nextAction.stepId).toBe('full.open');
  expect((await f.invoke('state', 'supervisor', 'parent', 'prepare')).exitCode).not.toBe(0);
  const current = await f.next();
  expect(current.run.revision).toBe(ordinary.run.revision);
  expect(current.supervisor).toBeUndefined();
  expect(await fs.readFile(path.join(f.root, legacyBatch), 'utf8')).toBe(saved);
  expect(f.git('worktree', 'list', '--porcelain').match(/^worktree /gmu)).toHaveLength(1);
});

it('binds only a valid Classic full Supervisor at Open and refuses drift before approval', async () => {
  const f = await classicSupervisorFixture();
  const init = [
    'state',
    'init',
    'parent',
    'full',
    '--isolation',
    'branch',
    '--supervisor',
    'multi-session',
  ];
  for (const children of [
    supervisorPlan.children.slice(0, 1),
    [supervisorPlan.children[0], supervisorPlan.children[0]],
    [{ ...supervisorPlan.children[0], name: '../outside' }, supervisorPlan.children[1]],
    [{ ...supervisorPlan.children[0], depends_on: ['join'] }, ...supervisorPlan.children.slice(1)],
    [{ ...supervisorPlan.children[0], depends_on: ['missing'] }, supervisorPlan.children[1]],
  ]) {
    await f.put(f.dir + '/children.yaml', stringify({ ...supervisorPlan, children }));
    expect((await f.invoke(...init)).exitCode).not.toBe(0);
  }
  const open = await f.init();
  expect(open.supervisor).toMatchObject({
    mode: 'multi-session',
    readyChildren: [],
    children: [{ name: 'api' }, { name: 'views' }, { name: 'join' }],
  });
  await f.artifacts();
  const preview = await f.ok('guard', 'parent', 'open');
  await f.put(
    f.dir + '/children.yaml',
    stringify({ ...supervisorPlan, children: supervisorPlan.children.slice(0, 2) }),
  );
  const changed = await f.invoke(
    'guard',
    'parent',
    'open',
    '--apply',
    '--approval-hash',
    preview.approvalHash,
  );
  expect(changed.exitCode).not.toBe(0);
  expect(JSON.stringify(changed)).toMatch(/children.yaml/);
  expect((await f.invoke('state', 'supervisor', 'parent', 'prepare')).exitCode).not.toBe(0);
  expect(f.git('worktree', 'list', '--porcelain').match(/^worktree /gmu)).toHaveLength(1);
  const revised = await f.supervisor('revise', '--mode', 'single-session');
  expect(revised.supervisor).toMatchObject({ mode: 'single-session', maxParallelChildren: 1 });
  expect(revised.supervisor.children).toHaveLength(2);
  const newPreview = await f.ok('guard', 'parent', 'open');
  expect(newPreview.approvalHash).not.toBe(preview.approvalHash);
  expect(
    (await f.invoke('guard', 'parent', 'open', '--apply', '--approval-hash', preview.approvalHash))
      .exitCode,
  ).not.toBe(0);
  expect((await f.next()).phase).toBe('open');
  await f.ok('guard', 'parent', 'open', '--apply', '--approval-hash', newPreview.approvalHash);
  expect(
    (await f.invoke('state', 'supervisor', 'parent', 'revise', '--mode', 'multi-session')).exitCode,
  ).not.toBe(0);
});

it('keeps plan review and single-session limits across generated Classic command processes', async () => {
  const f = await classicSupervisorFixture(true);
  await f.init('single-session');
  const paused = await f.build(true);
  expect(paused.nextAction.stepId).toBe('full.build.plan-ready');
  expect((await f.invoke('state', 'supervisor', 'parent', 'prepare')).exitCode).not.toBe(0);
  await f.ok('state', 'continue-plan', 'parent', '--proposal-hash', paused.nextAction.proposalHash);
  const ready = await f.supervisor('prepare');
  expect(ready.supervisor.readyChildren).toEqual(['api']);
  const [builder] = ready.supervisor.actions;
  await f.supervisor('claim', '--action', builder.actionId, '--session', 'session-1');
  const recovered = await f.next();
  expect(recovered.supervisor.readyChildren).toEqual([]);
  expect(recovered.supervisor.actions).toMatchObject([
    { child: 'api', sessionId: 'session-1', status: 'running' },
  ]);
  expect(
    (
      await f.invoke(
        'state',
        'supervisor',
        'parent',
        'claim',
        '--action',
        builder.actionId,
        '--session',
        'other',
      )
    ).exitCode,
  ).not.toBe(0);
  expect(f.git('worktree', 'list', '--porcelain').match(/^worktree /gmu)).toHaveLength(2);

  const submit = async (actionId: string, report: object) => {
    await f.put('.comet/child.json', JSON.stringify(report));
    return f.supervisor(
      'report',
      '--action',
      actionId,
      '--session',
      'session-1',
      '--result',
      '.comet/child.json',
    );
  };
  const blockedReport = { verdict: 'blocked', summary: 'Missing dependency', checks: [] };
  const blocked = await submit(builder.actionId, blockedReport);
  expect(blocked.supervisor.children[0].status).toBe('blocked');
  expect(blocked.supervisor.readyChildren).toEqual([]);
  expect(blocked.continuation.mode).toBe('reconcile');
  const replay = await submit(builder.actionId, blockedReport);
  expect(replay.run.revision).toBe(blocked.run.revision);
  const retry = blocked.supervisor.actions[0];
  expect(retry).toMatchObject({
    previousActionId: builder.actionId,
    worktree: builder.worktree,
    feedback: blockedReport.summary,
  });
  await f.supervisor('claim', '--action', retry.actionId, '--session', 'session-1');

  const commit = async (actionId: string) => {
    await fs.writeFile(path.join(builder.worktree, 'api.txt'), actionId);
    gitAt(builder.worktree, 'add', '--', 'api.txt');
    gitAt(builder.worktree, 'commit', '-m', 'Add API');
    expect(gitAt(builder.worktree, 'show', 'HEAD:api.txt')).toBe(actionId);
    return gitAt(builder.worktree, 'rev-parse', 'HEAD');
  };
  const candidateCommit = await commit(retry.actionId);
  const passed = { summary: 'Checked file', checks: [{ name: 'git show', result: 'passed' }] };
  const built = await submit(retry.actionId, { ...passed, candidateCommit });
  const verify = built.supervisor.actions[0];
  expect(verify).toMatchObject({ role: 'verifier', sessionRequirements: { independent: false } });
  expect(built.supervisor.sessionRequirements.independent).toBe(true);
  await f.supervisor('claim', '--action', verify.actionId, '--session', 'session-1');
  const rejected = await submit(verify.actionId, {
    verdict: 'fail',
    summary: 'Return the requested results',
    checks: [],
    candidateCommit,
    acceptance: [{ id: 'List results', result: 'failed' }],
  });
  expect(rejected.supervisor.children[0].acceptance).toEqual([
    { id: 'List results', result: 'failed' },
  ]);
  const repair = rejected.supervisor.actions[0];
  expect(repair).toMatchObject({ role: 'builder', worktree: builder.worktree });
  await f.supervisor('claim', '--action', repair.actionId, '--session', 'session-1');
  const corrected = await submit(repair.actionId, {
    ...passed,
    candidateCommit: await commit(repair.actionId),
    requireIndependentReview: true,
  });
  expect(corrected.supervisor.children[0].acceptance).toEqual([]);
  const independent = corrected.supervisor.actions[0];
  expect(independent.sessionRequirements.independent).toBe(true);
  expect(
    (
      await f.invoke(
        'state',
        'supervisor',
        'parent',
        'claim',
        '--action',
        independent.actionId,
        '--session',
        'session-1',
      )
    ).exitCode,
  ).not.toBe(0);
  await f.supervisor('claim', '--action', independent.actionId, '--session', 'reviewer');
}, 180_000);

it('serializes integration, retains parallel claims, verifies candidates and unlocks dependents only after integration', async () => {
  const f = await classicSupervisorFixture();
  await f.init();
  const plan = await f.build();
  expect(plan.nextAction.stepId).toBe('supervisor.child.prepare');
  const ready = await f.supervisor('prepare');
  expect(ready.supervisor.readyChildren).toEqual(['api', 'views']);
  await f.put(f.dir + '/tasks.md', '- [x] Integrate the components <!-- comet-task:impl -->\n');
  await f.put(
    '.comet/checks.json',
    JSON.stringify({ checks: [{ name: 'git status', result: 'passed' }] }),
  );
  expect(
    (await f.invoke('state', 'complete-build', 'parent', '--checks', '.comet/checks.json'))
      .exitCode,
  ).not.toBe(0);
  const action = async (child: string, role: string) => {
    const found = (await f.next()).supervisor.actions.find(
      (item: { child: string; role: string }) => item.child === child && item.role === role,
    );
    expect(found).toBeTruthy();
    return found;
  };
  const claim = async (child: string, role: string) => {
    const item = await action(child, role);
    await f.supervisor('claim', '--action', item.actionId, '--session', role + '-' + child);
    return item;
  };
  const api = await claim('api', 'builder');
  const views = await claim('views', 'builder');
  expect(api.worktree).not.toEqual(views.worktree);
  expect((await f.next()).supervisor.readyChildren).toEqual([]);
  const report = async (
    item: { actionId: string; role: string; child: string },
    value: object,
    invalid = false,
  ) => {
    await f.put('.comet/report.json', JSON.stringify(value));
    const args = [
      'report',
      '--action',
      item.actionId,
      '--session',
      item.role + '-' + item.child,
      '--result',
      '.comet/report.json',
    ];
    if (invalid) {
      expect((await f.invoke('state', 'supervisor', 'parent', ...args)).exitCode).not.toBe(0);
      return;
    }
    return f.supervisor(...args);
  };
  const passed = {
    summary: 'Checked the committed file',
    checks: [{ name: 'git show', result: 'passed' }],
  };
  const build = async (item: typeof api) => {
    const { worktree, child } = item;
    await fs.writeFile(path.join(worktree, child + '.txt'), item.actionId);
    gitAt(worktree, 'add', '--', child + '.txt');
    gitAt(worktree, 'commit', '-m', child);
    const candidateCommit = gitAt(worktree, 'rev-parse', 'HEAD');
    expect(gitAt(worktree, 'show', 'HEAD:' + child + '.txt')).toBe(item.actionId);
    await report(item, { ...passed, candidateCommit });
    return candidateCommit;
  };
  const verify = async (child: string, candidateCommit: string, fail = false) => {
    const verifier = await action(child, 'verifier');
    expect(
      (
        await f.invoke(
          'state',
          'supervisor',
          'parent',
          'claim',
          '--action',
          verifier.actionId,
          '--session',
          'builder-' + child,
        )
      ).exitCode,
    ).not.toBe(0);
    await claim(child, 'verifier');
    const evidence = {
      ...passed,
      candidateCommit,
      verdict: fail ? 'fail' : 'pass',
      acceptance: verifier.covers.map((id: string) => ({ id, result: fail ? 'failed' : 'passed' })),
    };
    await report(verifier, { ...evidence, candidateCommit: f.git('rev-parse', 'HEAD') }, true);
    await report(verifier, evidence);
  };
  const integrate = async (child: string, candidateCommit: string) => {
    const before = f.git('rev-parse', 'HEAD');
    const item = await claim(child, 'integrate');
    await report(item, { ...passed, integrationCommit: before }, true);
    expect(f.git('show', '-s', '--format=%P', 'HEAD')).toBe(before + ' ' + candidateCommit);
    const integrationCommit = f.git('rev-parse', 'HEAD');
    expect(f.git('show', 'HEAD:' + child + '.txt')).toBeTruthy();
    let result;
    if (child === 'api') {
      const note = path.join(f.root, 'openspec/changes/api/keep-me.txt');
      await fs.writeFile(note, 'unrelated draft');
      await report(item, { ...passed, integrationCommit }, true);
      expect(f.git('rev-parse', 'HEAD')).toBe(integrationCommit);
      const recovery = await f.next();
      expect(recovery.nextAction.stepId).toBe('supervisor.child.archive');
      expect(recovery.continuation.commandArgs).toEqual([
        'comet',
        'state',
        'supervisor',
        'parent',
        'archive',
        '--json',
      ]);
      expect(recovery.supervisor.readyChildren).toEqual([]);
      expect(await fs.readFile(note, 'utf8')).toBe('unrelated draft');
      await fs.rename(note, path.join(f.root, '.comet/keep-me.txt'));
      result = await f.supervisor('archive');
      expect(f.git('rev-parse', 'HEAD^')).toBe(integrationCommit);
      expect((await f.invoke('state', 'supervisor', 'parent', 'archive')).exitCode).not.toBe(0);
    } else result = await report(item, { ...passed, integrationCommit });
    const archived = result.supervisor.children.find((c: { name: string }) => c.name === child);
    expect(archived.archiveName).toMatch(new RegExp('^\\d{4}-\\d{2}-\\d{2}-' + child + '$'));
    expect(archived.phase).toBe('archive');
    expect(archived.acceptance).toEqual(
      archived.covers.map((id: string) => ({ id, result: 'passed' })),
    );
    const ref = 'openspec/changes/archive/' + archived.archiveName;
    expect(f.git('show', 'HEAD:' + ref + '/verification.md')).toContain(candidateCommit);
    expect(await f.ok('state', 'next', child)).toMatchObject({
      change: child,
      supervisorParent: 'parent',
      phase: 'archive',
      supervisorChild: { archiveName: archived.archiveName, relativePath: ref },
    });
    expect(f.git('show', 'HEAD:' + ref + '/tasks.md')).toContain('- [x]');
    expect(await fs.readdir(path.join(f.root, 'openspec/changes'))).not.toContain(child);
    const replay = await report(item, { ...passed, integrationCommit });
    expect(replay.run.revision).toBe(result.run.revision);
    return result;
  };
  await verify('api', await build(api), true);
  const repaired = await claim('api', 'builder');
  expect(repaired.worktree).toBe(api.worktree);
  const apiCommit = await build(repaired);
  const viewCommit = await build(views);
  await verify('api', apiCommit);
  await verify('views', viewCommit);
  expect((await f.next()).supervisor.actions).toMatchObject([{ child: 'api', role: 'integrate' }]);
  const first = await integrate('api', apiCommit);
  expect(first.supervisor.actions).toMatchObject([{ child: 'views', role: 'integrate' }]);
  await integrate('views', viewCommit);
  const joined = await f.supervisor('prepare');
  expect(joined.supervisor.readyChildren).toEqual(['join']);
  const join = await claim('join', 'builder');
  expect(gitAt(join.worktree, 'rev-parse', 'HEAD')).toBe(f.git('rev-parse', 'HEAD'));
  const joinCommit = await build(join);
  await verify('join', joinCommit);
  const all = await integrate('join', joinCommit);
  expect(all.nextAction.stepId).toBe('full.build.execute');
  expect(all.supervisor.children.map((c: { status: string }) => c.status)).toEqual([
    'integrated',
    'integrated',
    'integrated',
  ]);
  const finish = ['state', 'complete-build', 'parent', '--checks', '.comet/checks.json'];
  expect((await f.invoke(...finish)).exitCode).not.toBe(0);
  const result = await f.ok(...finish, '--session', 'parent-builder');
  expect(result.phase).toBe('verify');
  expect(result.nextAction.stepId).toBe('full.verify.run');
  const document = 'docs/superpowers/reports/parent.md';
  await f.put(
    document,
    '# Verification\nIntegrated API, view, and list.\n<!-- comet-check-results -->\n<!-- /comet-check-results -->\n',
  );
  const acceptance = supervisorPlan.children.flatMap((c) =>
    c.covers.map((id) => ({ child: c.name, id, result: 'passed' })),
  );
  const head = f.git('rev-parse', 'HEAD');
  const evidence = (rows = acceptance, candidateCommit = head) =>
    f.put(
      '.comet/verify.json',
      JSON.stringify({ checks: passed.checks, supervisor: { candidateCommit, acceptance: rows } }),
    );
  const verifyParent = [
    'guard',
    'parent',
    'verify',
    '--report',
    document,
    '--apply',
    '--checks',
    '.comet/verify.json',
    '--session',
  ];
  await evidence();
  for (const session of ['builder-views', 'integrate-api', 'parent-builder']) {
    const reused = await f.invoke(...verifyParent, session);
    expect(reused.exitCode).not.toBe(0);
    expect(JSON.stringify(reused)).toMatch(/independent Verifier/);
  }
  await evidence(acceptance.slice(1));
  expect(JSON.stringify(await f.invoke(...verifyParent, 'parent-verifier'))).toMatch(
    /missing acceptance/,
  );
  await evidence(acceptance, apiCommit);
  expect(JSON.stringify(await f.invoke(...verifyParent, 'parent-verifier'))).toMatch(
    /candidateCommit/,
  );
  expect((await f.next()).run.revision).toBe(result.run.revision);
  await evidence();
  const record =
    'openspec/changes/archive/' + first.supervisor.children[0].archiveName + '/verification.md';
  const acceptedRecord = await fs.readFile(path.join(f.root, record), 'utf8');
  await f.put(record, 'This no longer describes the accepted Child.');
  const tampered = await f.invoke(...verifyParent, 'parent-verifier');
  expect(tampered.exitCode).not.toBe(0);
  expect(JSON.stringify(tampered)).toContain('Classic Child archive changed');
  expect((await f.next()).run.revision).toBe(result.run.revision);
  await f.put(record, acceptedRecord);
  await f.ok(...verifyParent, 'parent-verifier');
  const proposal = await f.ok(
    'state',
    'propose-archive',
    'parent',
    '--summary',
    'Local integration of the three verified components.',
  );
  const approve = [
    'state',
    'decide-archive',
    'parent',
    '--proposal-hash',
    proposal.wait.proposalHash,
    '--choice',
    'local',
  ];
  await f.put('api.txt', 'new behavior not covered by Verify');
  const drift = await f.invoke(...approve);
  expect(drift.exitCode).not.toBe(0);
  expect(JSON.stringify(drift)).toContain('uncommitted implementation changes');
  await f.put('api.txt', repaired.actionId);
  await f.ok(...approve);
  const openSpec = await createOpenSpecArchiveFixture(path.dirname(f.root), 'parent');
  vi.stubEnv('COMET_OPENSPEC', openSpec.command);
  vi.stubEnv('OPENSPEC_TELEMETRY', '0');
  expect((await f.invoke('state', 'supervisor', 'parent', 'cleanup')).exitCode).not.toBe(0);
  await f.ok('guard', 'parent', 'archive', '--apply');
  const archiveRef =
    'openspec/changes/archive/' +
    (await fs.readdir(path.join(f.root, 'openspec/changes/archive'))).find((name) =>
      name.endsWith('-parent'),
    );
  expect(await fs.readdir(path.join(f.root, 'openspec/changes/archive'))).toHaveLength(4);
  f.git('add', '--', archiveRef, document, f.plan);
  f.git('commit', '-m', 'archive');
  const done = await f.ok(
    'state',
    'complete-delivery',
    'parent',
    '--commit',
    f.git('rev-parse', 'HEAD'),
  );
  expect(done.run.status).toBe('completed');
  expect(await f.ok('state', 'next', 'views')).toMatchObject({
    phase: 'archive',
    supervisorParent: 'parent',
    supervisorChild: { name: 'views', status: 'archived' },
    continuation: { mode: 'done' },
  });
  expect(await openSpec.invocations()).toHaveLength(1);
  const dirty = path.join(join.worktree, 'unsaved.txt');
  await fs.writeFile(dirty, 'preserve');
  expect((await f.invoke('state', 'supervisor', 'parent', 'cleanup')).exitCode).not.toBe(0);
  expect(await fs.readFile(dirty, 'utf8')).toBe('preserve');
  expect(f.git('worktree', 'list', '--porcelain').match(/^worktree /gmu)).toHaveLength(4);
  await fs.unlink(dirty);
  await f.supervisor('cleanup');
  await f.supervisor('cleanup');
  expect(f.git('worktree', 'list', '--porcelain').match(/^worktree /gmu)).toHaveLength(1);
  expect(f.git('branch', '--list', 'comet-classic/parent/*')).toBe('');
  expect(await openSpec.invocations()).toHaveLength(1);
}, 240_000);
