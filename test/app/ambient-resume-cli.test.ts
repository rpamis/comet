import '../helpers/isolated-agent-home.js';
import { spawnSync } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { ensureCliBuilt } from '../helpers/ensure-cli-built.js';

describe('Ambient Resume CLI', () => {
  let root: string;
  const teamRules = '# Team rules\r\nKeep this.\r\n';
  const read = (name: string) => fs.readFile(path.join(root, name), 'utf8');
  const enabled = async () => parse(await read('.comet/config.yaml')).ambient_resume;
  const claudeInstructions = async () =>
    parse(await read('.comet/config.yaml')).claude_instructions;
  const resumeBlocks = async (name: string) =>
    (await read(name)).match(/<comet-ambient-resume>/g)?.length ?? 0;
  const run = (...args: string[]) => {
    const result = spawnSync(process.execPath, [path.resolve('bin/comet.js'), ...args, '--json'], {
      cwd: root,
      encoding: 'utf8',
      timeout: 30_000,
    });
    expect(result.status, result.stderr || result.stdout).toBe(0);
    return JSON.parse(result.stdout);
  };
  const init = (...args: string[]) =>
    run(
      'init',
      '.',
      '--platform',
      'claude',
      '--workflow',
      'native',
      '--codegraph',
      'skip',
      '--yes',
      ...args,
    );
  const update = (...args: string[]) =>
    run('update', '.', '--current-project', '--skip-self-update', ...args);

  beforeAll(() => ensureCliBuilt(path.resolve('.')), 120_000);
  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'comet-ambient-'));
    await fs.writeFile(path.join(root, 'AGENTS.md'), teamRules);
  });
  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });

  it('keeps resume opt-in when updating a config without installed targets', async () => {
    await fs.mkdir(path.join(root, '.comet'));
    await fs.writeFile(path.join(root, '.comet/config.yaml'), 'native:\n  language: en\n');
    update();
    expect(await enabled()).toBe(false);
    init();
    expect(await read('AGENTS.md')).toBe(teamRules);
  }, 60_000);

  it('preserves an explicit resume choice without installed targets', async () => {
    await fs.mkdir(path.join(root, '.comet'));
    await fs.writeFile(
      path.join(root, '.comet/config.yaml'),
      'ambient_resume: true\nnative:\n  language: en\n',
    );
    update();
    expect(await enabled()).toBe(true);
    update('--ambient-resume', 'off');
    expect(await enabled()).toBe(false);
  }, 60_000);

  it('leaves team instructions untouched until project init opts in', async () => {
    init();
    expect(await read('AGENTS.md')).toBe(teamRules);
    await expect(read('CLAUDE.md')).rejects.toMatchObject({ code: 'ENOENT' });
    expect(await enabled()).toBe(false);
    expect(run('resume-probe', '.', '--utterance', 'continue')).toMatchObject({
      reasonCode: 'ambient-resume-disabled',
    });
    init('--ambient-resume', 'on');
    expect(await enabled()).toBe(true);
    expect(await read('AGENTS.md')).toContain('comet resume-probe . --stdin --json');
    init('--ambient-resume', 'off');
    expect(await read('AGENTS.md')).toBe(teamRules);
    expect(await enabled()).toBe(false);
  }, 60_000);

  it('removes only managed instructions on update and remembers the choice', async () => {
    await fs.writeFile(path.join(root, 'CLAUDE.md'), teamRules);
    init('--ambient-resume', 'on');
    update();
    for (const name of ['AGENTS.md', 'CLAUDE.md']) {
      expect((await read(name)).match(/<comet-ambient-resume>/g)).toHaveLength(1);
    }
    expect(update('--ambient-resume', 'off').projectInstructions.updated).toBe(2);
    expect(await enabled()).toBe(false);
    expect(update().projectInstructions.updated).toBe(0);
    for (const name of ['AGENTS.md', 'CLAUDE.md']) expect(await read(name)).toBe(teamRules);
    expect(update('--ambient-resume', 'on').projectInstructions.updated).toBe(2);
    expect(await enabled()).toBe(true);
  }, 60_000);

  it('upgrades a shell-relative recovery rule in place and keeps team instructions', async () => {
    init('--ambient-resume', 'on');
    const previous = (await read('AGENTS.md')).replace(
      /<comet-ambient-resume>[\s\S]+?<\/comet-ambient-resume>/u,
      '<comet-ambient-resume>\ncomet resume-probe . --stdin --json\n</comet-ambient-resume>',
    );
    await fs.writeFile(path.join(root, 'AGENTS.md'), previous);
    update();
    const installed = await read('AGENTS.md');
    expect(installed).toContain(teamRules);
    expect(installed).toContain(
      'comet resume-probe "<agent-session-start-directory>" --stdin --json',
    );
    expect(installed).toContain('resume.projectRoot');
    expect(update().projectInstructions.updated).toBe(0);
    expect(await read('AGENTS.md')).toBe(installed);
  }, 60_000);

  it('keeps Claude Code instructions in AGENTS.md only and remembers the choice', async () => {
    init('--ambient-resume', 'on', '--claude-instructions', 'agents_md');
    await expect(read('CLAUDE.md')).rejects.toMatchObject({ code: 'ENOENT' });
    expect(await resumeBlocks('AGENTS.md')).toBe(1);
    expect(await read('AGENTS.md')).toContain(teamRules);
    expect(await claudeInstructions()).toBe('agents_md');

    update('--scope', 'project', '--yes', '--language', 'zh');
    await expect(read('CLAUDE.md')).rejects.toMatchObject({ code: 'ENOENT' });
    expect(await resumeBlocks('AGENTS.md')).toBe(1);
    expect(await claudeInstructions()).toBe('agents_md');
    expect(await enabled()).toBe(true);

    expect(update('--claude-instructions', 'claude_md').projectInstructions.updated).toBe(1);
    expect(await resumeBlocks('CLAUDE.md')).toBe(1);
    expect(await claudeInstructions()).toBe('claude_md');
  }, 60_000);

  it('moves an existing project to AGENTS.md only on update', async () => {
    init('--ambient-resume', 'on');
    expect(await resumeBlocks('CLAUDE.md')).toBe(1);

    expect(update('--claude-instructions', 'agents_md').projectInstructions.updated).toBe(1);
    await expect(read('CLAUDE.md')).rejects.toMatchObject({ code: 'ENOENT' });
    expect(await resumeBlocks('AGENTS.md')).toBe(1);

    await fs.writeFile(path.join(root, 'CLAUDE.md'), teamRules);
    expect(update().projectInstructions.updated).toBe(0);
    expect(await read('CLAUDE.md')).toBe(teamRules);
    expect(await claudeInstructions()).toBe('agents_md');
  }, 60_000);

  it('applies an explicit AGENTS.md only choice to a config without installed targets', async () => {
    await fs.mkdir(path.join(root, '.comet'));
    await fs.writeFile(
      path.join(root, '.comet/config.yaml'),
      'ambient_resume: true\nnative:\n  language: en\n',
    );
    await fs.writeFile(
      path.join(root, 'CLAUDE.md'),
      `${teamRules}\r\n<comet-ambient-resume>\r\nold\r\n</comet-ambient-resume>\r\n`,
    );

    expect(update('--claude-instructions', 'agents_md').projectInstructions.updated).toBe(2);
    expect(await read('CLAUDE.md')).toBe(teamRules);
    expect(await resumeBlocks('AGENTS.md')).toBe(1);
    expect(await claudeInstructions()).toBe('agents_md');
  }, 60_000);

  it('does not leave an empty CLAUDE.md when turning resume off for AGENTS.md only', async () => {
    init('--ambient-resume', 'on');
    expect(await resumeBlocks('CLAUDE.md')).toBe(1);

    const result = update('--ambient-resume', 'off', '--claude-instructions', 'agents_md');
    expect(result.projectInstructions.updated).toBe(2);
    await expect(read('CLAUDE.md')).rejects.toMatchObject({ code: 'ENOENT' });
    expect(await read('AGENTS.md')).toBe(teamRules);
    expect(await enabled()).toBe(false);
    expect(await claudeInstructions()).toBe('agents_md');
  }, 60_000);
});
