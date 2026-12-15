import { spawnSync } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { buildNodeHookCommand } from '../../../platform/process/hook-command.js';
import { PLATFORMS } from '../../../platform/install/platforms.js';
import { installCometHooksForPlatform } from '../../../domains/skill/platform-install.js';
import { inspectCometHooksForPlatform } from '../../../domains/skill/platform-inspect.js';
import { removeCometHooksForPlatform } from '../../../domains/skill/uninstall.js';
import { repairProjectHooksOnActivation } from '../../../domains/skill/project-hook-recovery.js';

const platforms = PLATFORMS.filter((p) => p.supportsHooks && p.hookFormat !== 'omp');

it('restores missing Oh My Pi Router files only for the installed bridge', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'comet-omp-copy-'));
  try {
    const omp = PLATFORMS.find((p) => p.hookFormat === 'omp')!;
    const bridge = path.join(root, '.omp/hooks/pre/comet-hook-router.ts');
    const router = path.join(root, '.omp/skills/comet/scripts/comet-hook-router.mjs');
    expect(await installCometHooksForPlatform(root, omp, 'project')).toMatchObject({
      status: 'installed',
    });
    const original = await fs.readFile(bridge, 'utf8');
    await fs.writeFile(bridge, original + '// user-owned');
    await repairProjectHooksOnActivation(root);
    await expect(fs.access(router)).rejects.toMatchObject({ code: 'ENOENT' });
    await fs.writeFile(bridge, original);
    await repairProjectHooksOnActivation(root);
    expect(await fs.readFile(bridge, 'utf8')).toBe(original);
    expect(await fs.readFile(router)).toEqual(
      await fs.readFile('assets/skills/comet/scripts/comet-hook-router.mjs'),
    );
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

it.each(platforms)(
  'runs the $id project Hook in the current checkout after a copy',
  async (platform) => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'comet-hook-copy-'));
    const a = path.join(dir, 'a');
    const b = path.join(dir, 'b & $copy');
    const nested = path.join(b, 'src');
    const script = path.join(platform.skillsDir, 'skills/comet/scripts/comet-hook-router.mjs');
    const install = async (root: string) => {
      expect(await installCometHooksForPlatform(root, platform, 'project')).toMatchObject({
        status: 'installed',
      });
    };
    try {
      await fs.mkdir(path.join(a, '.git'), { recursive: true });
      await install(a);
      const files = (await fs.readdir(a, { recursive: true })).filter((f) =>
        /\.(json|hook|yml)$/.test(f),
      );
      const read = (root: string) =>
        Promise.all(files.map((f) => fs.readFile(path.join(root, f), 'utf8')));
      const original = await read(a);
      const index = files.findIndex((f) => !f.endsWith('.yml'));
      const config = JSON.parse(original[index]);
      const hooks = config.hooks?.events ?? config.hooks;
      const handler =
        config.then ??
        hooks.preToolUse?.[0] ??
        hooks.pre_write_code?.[0] ??
        (hooks.PreToolUse ?? hooks.BeforeTool)[0].hooks[0];
      const command = handler.command ?? handler.bash;
      if (platform.id === 'github-copilot') expect(handler.powershell).toBe(command);
      await fs.cp(a, b, { recursive: true });
      await fs.mkdir(nested);
      for (const root of [a, b, nested]) {
        await fs.mkdir(path.dirname(path.join(root, script)), { recursive: true });
        await fs.writeFile(
          path.join(root, script),
          root === b
            ? "let data=''; for await(const c of process.stdin)data+=c;console.log(JSON.stringify([process.argv.slice(2),data]));process.exitCode=2"
            : 'process.exit(73)',
        );
      }
      const args = handler.args;
      const invoke = () =>
        spawnSync(command, args ?? [], {
          shell: !args,
          cwd: nested,
          encoding: 'utf8',
          input: 'event',
          timeout: 10000,
        });
      const result = invoke();
      expect.soft(result.status, result.stderr).toBe(2);
      expect
        .soft(result.stdout.trim())
        .toBe(JSON.stringify([['--platform', platform.id, '--project-root', b], 'event']));
      const inspection = await inspectCometHooksForPlatform(b, platform, 'project');
      expect.soft(inspection.error).toBeUndefined();
      expect.soft(inspection.present || inspection.activationRequired).toBe(true);
      await install(b);
      expect.soft(await read(b)).toEqual(original);
      const legacy = [path.join(a, script), '--platform', platform.id, '--project-root', a];
      if (handler.args) handler.args = legacy;
      else if (handler.bash) handler.bash = handler.powershell = buildNodeHookCommand(legacy);
      else handler.command = buildNodeHookCommand(legacy);
      if (platform.id === 'zcode') config.cometRouterProjectRoot = a;
      if (platform.id === 'dsh') {
        const patch = files.findIndex((f) => f.endsWith('.yml'));
        await fs.writeFile(
          path.join(b, files[patch]),
          original[patch].replace(
            './.dsh/hooks.json',
            a.replaceAll('\\', '/') + '/.dsh/hooks.json',
          ),
        );
      }
      await fs.writeFile(path.join(b, files[index]), JSON.stringify(config));
      expect.soft(await inspectCometHooksForPlatform(b, platform, 'project')).toMatchObject({
        present: false,
        managedPresent: true,
        error: expect.stringContaining('absolute path'),
      });
      const copied = await read(b);
      const notices: string[] = [];
      await repairProjectHooksOnActivation(b, (message) => notices.push(message));
      expect(notices).toEqual([expect.stringContaining('Updated')]);
      expect(await read(b)).toEqual(original);
      await repairProjectHooksOnActivation(b, (message) => notices.push(message));
      expect(notices).toHaveLength(1);
      expect(await read(b)).toEqual(original);
      for (const [i, file] of files.entries()) await fs.writeFile(path.join(b, file), copied[i]);
      await install(b);
      expect.soft(await read(b)).toEqual(original);
      await fs.unlink(path.join(b, script));
      const missing = invoke();
      expect.soft(missing.status).toBe(2);
      expect.soft(missing.stderr).toContain('comet update');
      expect(await removeCometHooksForPlatform(b, platform, 'project')).toMatchObject({
        failed: 0,
      });
      expect(await inspectCometHooksForPlatform(b, platform, 'project')).toMatchObject({
        present: false,
      });
      expect(await read(a)).toEqual(original);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  },
);
