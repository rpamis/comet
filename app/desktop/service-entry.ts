import type { DashboardServerHandle } from '../../domains/dashboard/server.js';
import { ensureDesktopCli } from '../../platform/install/desktop-cli.js';
import { startCometDashboard } from '../commands/dashboard.js';
import type { DashboardMessage, DashboardReply, DashboardRequest } from './service-protocol.js';

let dashboard: DashboardServerHandle | undefined;

async function execute(request: DashboardRequest) {
  if (request.action === 'start') {
    dashboard = await startCometDashboard({
      projectPath: request.projectPath,
      desktop: { token: request.token },
    });
    if (!process.connected) await dashboard.close();
    return dashboard.url;
  }

  if (!dashboard) throw new Error('Dashboard service has not started.');
  switch (request.action) {
    case 'installCli':
      return ensureDesktopCli({ runtimeRoot: process.cwd(), node: process.execPath });
    case 'openProject':
      return dashboard.openProject(request.directory);
    case 'activeTurnCount':
      return dashboard.activeTurnCount();
    case 'stopActiveTurns':
      return dashboard.stopActiveTurns();
    case 'close':
      return dashboard.close();
  }
}

process.on('message', ({ id, request }: DashboardMessage) => {
  const reply = (message: DashboardReply) => {
    if (process.connected) process.send?.(message);
  };
  void execute(request).then(
    (value) => reply({ id, value }),
    (error: unknown) =>
      reply({ id, error: error instanceof Error ? error.message : String(error) }),
  );
});
process.on('disconnect', () => {
  void dashboard?.close().catch(console.error);
});
