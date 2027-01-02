// The browser chooses an ID only. CLI arguments come from this bundled list.
export const agentQueries = [
  { id: 'status', args: ['status'] },
  { id: 'native', args: ['native', 'status'] },
  { id: 'classic', args: ['classic', 'state', 'current'] },
  { id: 'history', args: ['status', '--include-history'] },
  { id: 'workspace', args: ['workflow', 'workspace'] },
  { id: 'doctor', args: ['doctor', '--scope', 'project'] },
] as const;
