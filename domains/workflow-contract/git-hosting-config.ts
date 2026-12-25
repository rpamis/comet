import { lstatSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parseWorkflowProjectConfigDocument } from './project-config.js';
import type { GitProviderSetting } from '../../platform/process/git-hosting.js';

export function gitProviderSetting(root: string): GitProviderSetting {
  const dir = path.join(root, '.comet');
  const file = path.join(dir, 'config.yaml');
  try {
    if (!lstatSync(dir).isDirectory() || !lstatSync(file).isFile())
      throw new Error('Invalid Git provider config path');
    const data = parseWorkflowProjectConfigDocument(readFileSync(file, 'utf8'), {
      allowPartialProject: true,
      allowMissingNativeFields: true,
    }).value;
    const git = data.git;
    if (git === undefined) return 'auto';
    if (!git || typeof git !== 'object' || Array.isArray(git))
      throw new Error('git must be a mapping');
    const setting = (git as { provider?: unknown }).provider ?? 'auto';
    if (setting !== 'auto' && setting !== 'github' && setting !== 'gitlab' && setting !== 'gitcode')
      throw new Error('Invalid git.provider');
    return setting;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 'auto';
    throw error;
  }
}
