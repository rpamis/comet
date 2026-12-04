import { mkdirSync, writeFileSync } from 'fs';
import path from 'path';
import { getOpenSpecGeneratorPlatform } from '../../platform/install/platforms.js';

/**
 * Strip the double quotes cmd.exe adds to arguments containing spaces or
 * special characters (see platform/process/shell-quote.ts). Tests that parse
 * `openspec init` targets from mocked execFileSync arguments use this so the
 * same mock works on Windows and Unix.
 */
export function unquoteWindowsArg(value: unknown): string {
  return String(value).replace(/^"|"$/gu, '');
}

/**
 * Stage a synthetic OpenSpec tool output for every requested tool id under
 * targetPath, mirroring what the real OpenSpec CLI writes: each platform's
 * skillsDir gets `skills/openspec-propose/SKILL.md`.
 */
export function stageOpenSpecSkills(targetPath: string, tools: string): void {
  for (const toolId of tools.split(',')) {
    const platform = getOpenSpecGeneratorPlatform(toolId);
    const generated = path.join(
      targetPath,
      platform?.openspecSkillsDir ?? platform?.skillsDir ?? `.${toolId}`,
      'skills',
      'openspec-propose',
    );
    mkdirSync(generated, { recursive: true });
    writeFileSync(path.join(generated, 'SKILL.md'), '# staged\n');
  }
}

/**
 * Write a fake OpenSpec CLI whose `list --json` prints the given task progress,
 * as the real `openspec list --json` does. Point COMET_OPENSPEC at the returned
 * command. Any other invocation exits 9, and a call with OpenSpec telemetry on
 * exits 8, so unexpected calls fail loudly.
 */
export function writeFakeOpenSpecList(
  dir: string,
  changes: Array<{ name: string; completedTasks: number; totalTasks: number }>,
): string {
  const script = path.join(dir, 'fake-openspec-list.mjs');
  writeFileSync(
    script,
    [
      "if (process.argv.slice(2).join(' ') !== 'list --json') process.exit(9);",
      "if (process.env.OPENSPEC_TELEMETRY !== '0') process.exit(8);",
      `process.stdout.write(JSON.stringify({ changes: ${JSON.stringify(changes)} }));`,
    ].join('\n'),
  );
  if (process.platform === 'win32') return script;
  const command = path.join(dir, 'fake-openspec-list');
  writeFileSync(command, `#!/usr/bin/env node\nimport ${JSON.stringify(script)};\n`, {
    mode: 0o755,
  });
  return command;
}
