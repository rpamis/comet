import path from 'node:path';
import type { Command } from 'commander';

export function registerWorkflowGitDelivery(workflow: Command) {
  workflow
    .command('git-delivery <operation>')
    .description(
      'Inspect, push, find, verify or explicitly create a PR/MR separately from SDK Archive',
    )
    .requiredOption('--remote <name>', 'Selected Git remote name')
    .requiredOption('--base <branch>', 'Target branch')
    .requiredOption('--head <branch>', 'Source branch')
    .requiredOption('--head-sha <sha>', 'Exact source commit')
    .option('--project-root <path>', 'Owning Comet project (configuration)', '.')
    .option('--repository <path>', 'Actual Git checkout root (defaults to the owning project)')
    .option('--workflow <workflow>', 'SDK workflow (native or classic)', 'native')
    .option('--expected-target <target>', 'Exact approvalTarget returned by inspect')
    .option('--url <url>', 'Existing request URL for verify')
    .option('--change <name>', 'Change name for request creation')
    .option('--confirmed', 'User explicitly approved this exact push or request creation')
    .option('--json', 'Output JSON')
    .action(async (operation, options) => {
      if (!['inspect', 'find', 'verify', 'push', 'create'].includes(operation))
        throw new Error('git-delivery operation must be inspect, find, verify, push, or create');
      const { discoverCachedNativeProject } =
        await import('../../domains/comet-entry/entry-reads.js');
      const { inspectGitCheckout } = await import('../../platform/paths/git-checkouts.js');
      const { sdkGitDelivery } =
        await import('../../domains/comet-native/native-sdk-git-delivery.js');
      const configRoot = await discoverCachedNativeProject(path.resolve(options.projectRoot));
      const repository = await inspectGitCheckout(
        path.resolve(configRoot, options.repository ?? '.'),
      );
      console.log(
        JSON.stringify(
          await sdkGitDelivery({
            operation,
            workflow: options.workflow,
            projectRoot: repository.root,
            configRoot,
            remote: options.remote,
            baseBranch: options.base,
            headBranch: options.head,
            headSha: options.headSha,
            expectedTarget: options.expectedTarget,
            confirmed: options.confirmed,
            url: options.url,
            changeName: options.change,
          }),
          null,
          options.json ? undefined : 2,
        ),
      );
    });
}
