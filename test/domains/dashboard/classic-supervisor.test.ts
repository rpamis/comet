import '../../helpers/isolated-agent-home.js';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';
import {
  collectDashboardChangeDetail,
  collectDashboardChangePage,
  collectDashboardOverview,
  collectDashboardWorkflowAttention,
} from '../../../domains/dashboard/collector.js';
import { encodeDashboardChangeLocator } from '../../../domains/dashboard/workspace.js';
import { classicSupervisorFixture } from '../../helpers/classic-supervisor.js';

it('opens each scoped Classic Child change with its own artifacts and never borrows the parent directory', async () => {
  const f = await classicSupervisorFixture();
  await f.init();
  await f.build();
  const prepared = await f.supervisor('prepare');
  const page = await collectDashboardChangePage(f.root, { status: 'active' });
  expect(page.items.map((c) => c.name)).toEqual(['parent']);
  const parent = page.items[0];
  const supervisor = await collectDashboardChangeDetail(f.root, parent.locator);
  const plan = supervisor?.artifactPreviews.find((artifact) => artifact.key === 'children');
  expect(plan?.path).toBe(path.join(f.root, 'openspec', 'changes', 'parent', 'children.yaml'));
  expect(plan?.content).toContain('comet.classic.children.v1');
  for (const child of parent.children!) {
    const detail = await collectDashboardChangeDetail(f.root, child.locator);
    expect(detail?.relativePath).toBe('openspec/changes/' + child.name);
    expect(detail?.path).toBe(path.join(f.root, 'openspec', 'changes', child.name));
    expect(detail?.artifacts).toMatchObject({ proposal: true, design: true, tasks: true });
    expect(detail?.artifactPreviews.some((p) => p.content?.includes(child.summary))).toBe(true);
    expect(
      detail?.artifactPreviews.some((p) => p.content?.includes('Integrate the components')),
    ).toBe(false);
    expect(detail?.artifactPreviews.some((p) => p.key === 'children')).toBe(false);
    expect(detail?.supervisorParent).toBe('parent');
  }
  expect((await f.next()).run.revision).toBe(prepared.run.revision);
}, 90_000);

it('lists the Classic parent once, locates Child work by workspace and parent, and observes real claims without advancing', async () => {
  const f = await classicSupervisorFixture();
  await f.init();
  const open = await collectDashboardChangePage(f.root, { status: 'active' });
  expect(open.items[0].children?.map((c) => c.status)).toEqual(['queued', 'queued', 'pending']);
  await f.build();
  const prepared = await f.supervisor('prepare');
  const page = await collectDashboardChangePage(f.root, {
    status: 'active',
    query: 'list results',
  });
  expect(page.items).toHaveLength(1);
  const byName = await collectDashboardChangePage(f.root, { status: 'active', query: 'join' });
  expect(byName.total).toBe(1);
  const parent = byName.items[0];
  expect(parent.children).toMatchObject([
    { name: 'api', status: 'ready' },
    { name: 'views', status: 'ready' },
    { name: 'join', status: 'pending', dependsOn: ['api', 'views'] },
  ]);
  const child = parent.children![0];
  expect(await collectDashboardChangeDetail(f.root, child.locator)).toMatchObject({
    name: 'api',
    supervisorParent: 'parent',
    supervisorChild: { summary: 'Return a list' },
    locator: child.locator,
  });
  for (const name of ['bogus', '../api']) {
    expect(
      await collectDashboardChangeDetail(
        f.root,
        encodeDashboardChangeLocator(
          parent.workspace.id,
          'classic:supervisor-child:' + name + ':' + parent.id,
        ),
      ),
    ).toBeNull();
  }
  const before = await f.next();
  expect(before.run.revision).toBe(prepared.run.revision);
  const claimed = await f.supervisor(
    'claim',
    '--action',
    prepared.supervisor.actions[0].actionId,
    '--session',
    'private-builder',
  );
  const overview = await collectDashboardOverview(f.root, { workflow: 'classic' });
  expect(overview.summary.activeChanges).toBe(1);
  const refreshed = await collectDashboardChangePage(f.root, { status: 'active' });
  expect(refreshed.items[0].children![0].status).toBe('active');
  const attention = await collectDashboardWorkflowAttention(f.root);
  expect(attention.items).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        name: 'join',
        supervisorParent: 'parent',
        reason: 'dependency',
        related: ['api', 'views'],
      }),
      expect.objectContaining({ name: 'views', supervisorParent: 'parent', status: 'ready' }),
    ]),
  );
  const detail = await collectDashboardChangeDetail(f.root, child.locator);
  expect(detail?.supervisorChild).toMatchObject({ name: 'api', status: 'active' });
  expect(JSON.stringify([detail, refreshed, attention, overview])).not.toMatch(
    /private-builder|claimToken/,
  );
  expect((await f.next()).run.revision).toBe(claimed.run.revision);
  await fs.unlink(path.join(f.root, f.dir, 'children.yaml'));
  const missing = await collectDashboardChangeDetail(f.root, parent.locator);
  expect(missing?.children?.map((c) => c.name)).toEqual(['api', 'views', 'join']);
  expect(missing?.risks).toContainEqual(
    expect.objectContaining({ code: 'MISSING_SUPERVISOR_PLAN' }),
  );
  const resume = await f.next();
  expect(resume.issues).toContainEqual(
    expect.objectContaining({ code: 'CLASSIC_SUPERVISOR_PLAN_DRIFT' }),
  );
  expect(resume.run.revision).toBe(claimed.run.revision);
});
