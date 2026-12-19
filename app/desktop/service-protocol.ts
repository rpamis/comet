export type DashboardRequest =
  | { action: 'start'; projectPath: string; token: string }
  | { action: 'installCli' }
  | { action: 'openProject'; directory: string }
  | { action: 'activeTurnCount' }
  | { action: 'stopActiveTurns' }
  | { action: 'close' };

export interface DashboardMessage {
  id: number;
  request: DashboardRequest;
}

export type DashboardReply = { id: number } & ({ value?: unknown } | { error: string });
