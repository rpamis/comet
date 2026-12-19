import path from 'node:path';

export function desktopRuntimeResources(runtime) {
  return [
    {
      from: runtime,
      to: 'comet',
      filter: ['**/*', '!node_modules/**', '!pnpm-lock.yaml', '!config/**'],
    },
    // electron-builder skips a top-level node_modules in each extraResources source.
    {
      from: path.join(runtime, 'node_modules'),
      to: 'comet/node_modules',
      filter: ['**/*', '!.bin/**', '!.pnpm/**'],
    },
  ];
}
