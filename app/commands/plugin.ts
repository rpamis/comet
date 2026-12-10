import path from 'node:path';
import {
  pluginMigrationConfigRoot,
  type MigrationPlatform,
} from '../../platform/install/plugin-migration-paths.js';
import { migratePluginInstallation } from '../../domains/skill/plugin-migration.js';
import { restorePluginInstallation } from '../../domains/skill/plugin-restore.js';

export async function pluginCommand(
  action: 'migrate' | 'restore',
  target: string,
  options: { platform: MigrationPlatform; json?: boolean },
) {
  const projectPath = path.resolve(target),
    configRoot = pluginMigrationConfigRoot(options.platform);
  const result =
    action === 'migrate'
      ? await migratePluginInstallation({
          platform: 'claude',
          projectPath,
          configRoot,
          hookExecuted: true,
        })
      : await restorePluginInstallation({ platform: options.platform, projectPath, configRoot });
  if (options.json) console.log(JSON.stringify(result, null, 2));
  else {
    console.log(
      `Changed ${result.changed.length} files; preserved ${result.preserved.length} for review.`,
    );
    for (const file of result.changed) console.log(file);
    for (const item of result.preserved) console.log(`${item.path}: ${item.reason}`);
  }
  if (result.preserved.length) process.exitCode = 1;
}
