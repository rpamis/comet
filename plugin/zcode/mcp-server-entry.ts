import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createZCodeMcpServer } from './mcp-server.js';

declare const __COMET_VERSION__: string;

const { server, stopDashboard } = createZCodeMcpServer({
  projectRoot: process.cwd(),
  version: __COMET_VERSION__,
  panelUrl: new URL('./panel.html', import.meta.url),
});
process.stdin.once('end', stopDashboard);
process.once('SIGINT', () => void server.close());
process.once('SIGTERM', () => void server.close());
await server.connect(new StdioServerTransport());
