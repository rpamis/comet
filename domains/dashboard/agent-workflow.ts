import { withDashboardReadScope } from './workspace.js';
import { collectDashboardChangeSummary } from './collector.js';
import { collectNativeChangeNames } from './native-collector.js';

export function listAgentChanges(projectRoot: string) {
  return withDashboardReadScope(projectRoot, async () => {
    const [native, classic] = await Promise.all([
      collectNativeChangeNames(projectRoot).catch(() => null),
      collectDashboardChangeSummary(projectRoot, { status: 'all' })
        .then(({ items }) => {
          const names = (status: 'active' | 'archived') =>
            items
              .filter((item) => item.workspace.current && item.status === status)
              .map((item) => item.name);
          return { active: names('active'), archived: names('archived') };
        })
        .catch(() => null),
    ]);
    return { native, classic };
  });
}
