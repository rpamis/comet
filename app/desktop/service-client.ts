import { spawn } from 'node:child_process';
import { once } from 'node:events';
import path from 'node:path';
import type { DashboardReply, DashboardRequest } from './service-protocol.js';

export async function launchDesktopDashboard(
  runtimeRoot: string,
  node: string,
  projectPath: string,
  token: string,
) {
  const child = spawn(
    node,
    [path.join(runtimeRoot, 'dist', 'app', 'desktop', 'service-entry.js')],
    {
      cwd: runtimeRoot,
      windowsHide: true,
      stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
    },
  );
  const exited = once(child, 'exit');
  // Startup failures are also delivered through the outstanding request.
  void exited.catch(() => {});
  let nextId = 0;
  const pending = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();
  function rejectPending(error: Error) {
    pending.forEach(({ reject }) => reject(error));
    pending.clear();
  }
  child.on('message', (reply: DashboardReply) => {
    const request = pending.get(reply.id);
    pending.delete(reply.id);
    if ('error' in reply) request?.reject(new Error(reply.error));
    else request?.resolve(reply.value);
  });
  child.on('disconnect', () => rejectPending(new Error('Dashboard service disconnected.')));
  child.on('error', rejectPending);

  function send(request: DashboardRequest): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const id = ++nextId;
      pending.set(id, { resolve, reject });
      child.send({ id, request }, (error) => {
        if (!error) return;
        pending.delete(id);
        reject(error);
      });
    });
  }

  try {
    const url = (await send({ action: 'start', projectPath, token })) as string;
    return {
      url,
      exited,
      installCli: async () => {
        await send({ action: 'installCli' });
      },
      openProject: async (directory: string) =>
        (await send({ action: 'openProject', directory })) as string,
      activeTurnCount: async () => (await send({ action: 'activeTurnCount' })) as number,
      stopActiveTurns: async () => {
        await send({ action: 'stopActiveTurns' });
      },
      async close() {
        if (child.connected) {
          await send({ action: 'close' });
          if (child.connected) child.disconnect();
        }
        await exited;
      },
    };
  } catch (error) {
    if (child.connected) child.disconnect();
    await exited.catch(() => {});
    throw error;
  }
}
