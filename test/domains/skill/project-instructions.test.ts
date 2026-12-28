import { promises as fs } from 'fs';
import os from 'os';
import path from 'path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  installCometProjectInstructions,
  removeCometProjectInstructions,
  syncCometProjectInstructions,
} from '../../../domains/skill/project-instructions.js';

let tmpDir: string;

describe('Comet project instructions', () => {
  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'comet-project-instructions-'));
  });

  it('ships shared Shape workspace instructions in both Rule languages', async () => {
    for (const suffix of ['', '.en']) {
      const rule = await fs.readFile(
        path.resolve(`assets/skills/comet/rules/comet-workflow-guard${suffix}.md`),
        'utf8',
      );
      for (const entry of [
        '--defer-build',
        'native select <change>',
        'executionCwd',
        'workspace.projectRoot',
        'Action',
      ])
        expect(rule).toContain(entry);
    }
  });

  it('anchors automatic recovery to the platform session and distinguishes the execution workspace', async () => {
    for (const language of ['zh', 'en'] as const) {
      await installCometProjectInstructions(tmpDir, language);
      const content = await fs.readFile(path.join(tmpDir, 'AGENTS.md'), 'utf8');
      expect(content).toContain(
        'comet resume-probe "<agent-session-start-directory>" --stdin --json',
      );
      expect(content).toContain('projectRoot');
      expect(content).toContain('resume.projectRoot');
      expect(content).toContain('continuation');
      expect(content).not.toContain(tmpDir);
    }
  });

  it('creates AGENTS.md and CLAUDE.md with managed XML blocks', async () => {
    const result = await installCometProjectInstructions(tmpDir, 'zh');

    expect(result.changed).toBe(2);
    for (const name of ['AGENTS.md', 'CLAUDE.md']) {
      const content = await fs.readFile(path.join(tmpDir, name), 'utf8');
      expect(content).toContain('<comet-ambient-resume>');
      expect(content).toContain('</comet-ambient-resume>');
      expect(content).toContain('开始处理需要改动或调查的任务前');
      expect(content).toContain('comet resume-probe . --stdin --json');
      expect(content).toContain('comet.resume_probe.v2');
      expect(content).toContain('只信任返回的 `workflow`、`skill`');
      expect(content).toContain('不得扫描或切换另一套 workflow');
      expect(content).not.toContain('`.comet.yaml`');
    }
  });

  it('requires ambient confirmation without treating project selection as session consent', async () => {
    await installCometProjectInstructions(tmpDir, 'zh');
    const instructions = await fs.readFile(path.join(tmpDir, 'AGENTS.md'), 'utf8');
    expect(instructions).toContain('reasonCode: ambient-resume-confirmation-required');
    expect(instructions).toContain('收到确认后直接加载返回的 `skill`，无需再次扫描');
    expect(instructions).toContain('保留原 change、selection、批准和阶段写入约束');
    const rule = await fs.readFile(
      path.resolve('assets/skills/comet/rules/comet-workflow-guard.md'),
      'utf8',
    );
    expect(rule).toContain('或项目已有有效 selection，也先展示名称和阶段');
    expect(rule).toContain('已在流程中的同一会话沿用已有确认');
    expect(rule).toContain('本会话已确认进入且当前 workflow 是 Native');
    expect(rule).toContain('本会话已确认进入且当前 workflow 是 Classic');
    await installCometProjectInstructions(tmpDir, 'en');
    const english = await fs.readFile(path.join(tmpDir, 'AGENTS.md'), 'utf8');
    expect(english).toContain('reasonCode: ambient-resume-confirmation-required');
    expect(english).toContain('load the returned `skill` directly without scanning again');
    expect(english).toContain(
      'preserving the original change, selection, approvals, and phase write constraints',
    );
    const englishRule = await fs.readFile(
      path.resolve('assets/skills/comet/rules/comet-workflow-guard.en.md'),
      'utf8',
    );
    expect(englishRule).toContain('or the project has a valid selection');
    expect(englishRule).toContain('An ongoing session reuses its confirmation');
    expect(englishRule).toContain(
      'After this session has confirmed entry, if the workflow is Native',
    );
    expect(englishRule).toContain(
      'After this session has confirmed entry, if the workflow is Classic',
    );
  });

  it.each(['zh', 'en'] as const)(
    'uses the probe continuation in installed %s instructions',
    async (language) => {
      await installCometProjectInstructions(tmpDir, language);
      const instructions = await fs.readFile(path.join(tmpDir, 'AGENTS.md'), 'utf8');
      const automatic = instructions.split(/\r?\n/u).find((line) => line.includes('`auto_resume`'));
      expect(automatic).toContain('`nextCommand`');
      expect(automatic).toContain('`resume`');
      const question = instructions.split(/\r?\n/u).find((line) => line.includes('`ask_user`'));
      expect(question).toContain('`resume.question`');
    },
  );

  it('ships card instructions for Ambient Resume in both Rule languages', async () => {
    const variants = [
      ['zh', '', ['单选卡', '多选卡', '业务审批卡', '实际答复', '匹配工具时才用文字']],
      [
        'en',
        '.en',
        [
          'single-select',
          'multi-select',
          'business approval card',
          'actual reply',
          'no matching tool',
        ],
      ],
    ] as const;
    for (const [language, suffix, terms] of variants) {
      await installCometProjectInstructions(tmpDir, language);
      const instructions = await fs.readFile(path.join(tmpDir, 'AGENTS.md'), 'utf8');
      const question = instructions.split(/\r?\n/u).find((line) => line.includes('`ask_user`'));
      const rule = await fs.readFile(
        path.resolve(`assets/skills/comet/rules/comet-workflow-guard${suffix}.md`),
        'utf8',
      );
      for (const term of terms) {
        expect(question).toContain(term);
        expect(rule).toContain(term);
      }
    }
  });

  it.each(['@AGENTS.md', '@./AGENTS.md'])(
    'keeps a direct %s import in CLAUDE.md single-sourced',
    async (importPath) => {
      await fs.writeFile(
        path.join(tmpDir, 'CLAUDE.md'),
        `# Claude rules\n\n${importPath}\n`,
        'utf8',
      );

      const result = await installCometProjectInstructions(tmpDir, 'en');

      expect(result.changed).toBe(1);
      await expect(fs.readFile(path.join(tmpDir, 'AGENTS.md'), 'utf8')).resolves.toContain(
        '<comet-ambient-resume>',
      );
      await expect(fs.readFile(path.join(tmpDir, 'CLAUDE.md'), 'utf8')).resolves.toBe(
        `# Claude rules\n\n${importPath}\n`,
      );
    },
  );

  it('migrates a legacy duplicate block and restores it after the import is removed', async () => {
    const claude = path.join(tmpDir, 'CLAUDE.md');
    await fs.writeFile(path.join(tmpDir, 'AGENTS.md'), '# Shared rules\n', 'utf8');
    await fs.writeFile(claude, '# Claude rules\n\nKeep Claude rules.\n', 'utf8');
    await installCometProjectInstructions(tmpDir, 'en');

    const legacyClaude = await fs.readFile(claude, 'utf8');
    await fs.writeFile(claude, `# Claude rules\n\n@AGENTS.md\n\n${legacyClaude}`, 'utf8');

    const migrated = await syncCometProjectInstructions(tmpDir, 'en', true);
    expect(migrated.changed).toBe(1);
    const migratedClaude = await fs.readFile(claude, 'utf8');
    expect(migratedClaude).toContain('@AGENTS.md');
    expect(migratedClaude).toContain('Keep Claude rules.');
    expect(migratedClaude).not.toContain('<comet-ambient-resume>');

    await fs.writeFile(claude, migratedClaude.replace('@AGENTS.md\n', ''), 'utf8');
    const restored = await syncCometProjectInstructions(tmpDir, 'en', true);
    expect(restored.changed).toBe(1);
    expect(await fs.readFile(claude, 'utf8')).toContain('<comet-ambient-resume>');
    expect((await syncCometProjectInstructions(tmpDir, 'en', true)).changed).toBe(0);
  });

  it('does not treat markdown code or near-match paths as direct imports', async () => {
    const claude = path.join(tmpDir, 'CLAUDE.md');
    await fs.writeFile(
      claude,
      [
        '# Claude rules',
        '',
        '`@AGENTS.md`',
        '',
        '```markdown',
        '@AGENTS.md',
        '```',
        '',
        '~~~text',
        '@./AGENTS.md',
        '~~~',
        '',
        '    @AGENTS.md',
        '@AGENTS.md.bak',
        '@./AGENTS.md-extra',
        '',
      ].join('\n'),
      'utf8',
    );

    const result = await installCometProjectInstructions(tmpDir, 'en');

    expect(result.changed).toBe(2);
    await expect(fs.readFile(claude, 'utf8')).resolves.toContain('<comet-ambient-resume>');
  });

  it('does not create or edit Claude instructions for non-Claude targets', async () => {
    await syncCometProjectInstructions(tmpDir, 'en', true, ['codex']);
    await expect(fs.access(path.join(tmpDir, 'CLAUDE.md'))).rejects.toMatchObject({
      code: 'ENOENT',
    });
    await expect(fs.readFile(path.join(tmpDir, 'AGENTS.md'), 'utf8')).resolves.toContain(
      '<comet-ambient-resume>',
    );
    await fs.writeFile(path.join(tmpDir, 'CLAUDE.md'), '# User rules\n');
    await syncCometProjectInstructions(tmpDir, 'zh', true, ['codex']);
    await expect(fs.readFile(path.join(tmpDir, 'CLAUDE.md'), 'utf8')).resolves.toBe(
      '# User rules\n',
    );
    await syncCometProjectInstructions(tmpDir, 'zh', true, ['codex', 'claude']);
    await expect(fs.readFile(path.join(tmpDir, 'CLAUDE.md'), 'utf8')).resolves.toContain(
      '<comet-ambient-resume>',
    );
  });

  it('keeps Claude Code instructions in AGENTS.md only without creating CLAUDE.md', async () => {
    const result = await syncCometProjectInstructions(tmpDir, 'en', true, ['claude'], 'agents_md');

    expect(result.changed).toBe(1);
    await expect(fs.readFile(path.join(tmpDir, 'AGENTS.md'), 'utf8')).resolves.toContain(
      '<comet-ambient-resume>',
    );
    await expect(fs.access(path.join(tmpDir, 'CLAUDE.md'))).rejects.toMatchObject({
      code: 'ENOENT',
    });
    expect(
      (await syncCometProjectInstructions(tmpDir, 'en', true, ['claude'], 'agents_md')).changed,
    ).toBe(0);
  });

  it('removes only the managed block from an existing CLAUDE.md for AGENTS.md only', async () => {
    const claude = path.join(tmpDir, 'CLAUDE.md');
    await fs.writeFile(claude, '# Claude rules\n\nKeep Claude rules.\n', 'utf8');
    await installCometProjectInstructions(tmpDir, 'en');

    const result = await syncCometProjectInstructions(tmpDir, 'en', true, ['claude'], 'agents_md');

    expect(result.changed).toBe(1);
    await expect(fs.readFile(claude, 'utf8')).resolves.toBe(
      '# Claude rules\n\nKeep Claude rules.\n',
    );
    const agents = await fs.readFile(path.join(tmpDir, 'AGENTS.md'), 'utf8');
    expect(agents.match(/<comet-ambient-resume>/gu)).toHaveLength(1);
  });

  it('deletes a CLAUDE.md that held only the managed block for AGENTS.md only', async () => {
    await installCometProjectInstructions(tmpDir, 'zh');

    const result = await syncCometProjectInstructions(tmpDir, 'zh', true, ['claude'], 'agents_md');

    expect(result.changed).toBe(1);
    await expect(fs.access(path.join(tmpDir, 'CLAUDE.md'))).rejects.toMatchObject({
      code: 'ENOENT',
    });
    await expect(fs.readFile(path.join(tmpDir, 'AGENTS.md'), 'utf8')).resolves.toContain(
      '<comet-ambient-resume>',
    );
  });

  it('keeps one block in an aliased instruction file for AGENTS.md only', async () => {
    await fs.writeFile(path.join(tmpDir, 'AGENTS.md'), '# Shared rules\n', 'utf8');
    try {
      await fs.symlink('AGENTS.md', path.join(tmpDir, 'CLAUDE.md'), 'file');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EPERM') return;
      throw error;
    }

    const result = await syncCometProjectInstructions(tmpDir, 'en', true, ['claude'], 'agents_md');

    expect(result.changed).toBe(1);
    expect((await fs.lstat(path.join(tmpDir, 'CLAUDE.md'))).isSymbolicLink()).toBe(true);
    const content = await fs.readFile(path.join(tmpDir, 'AGENTS.md'), 'utf8');
    expect(content.startsWith('# Shared rules\n')).toBe(true);
    expect(content.match(/<comet-ambient-resume>/gu)).toHaveLength(1);
  });

  it('keeps the block in a CLAUDE.md hardlinked to AGENTS.md for AGENTS.md only', async () => {
    await fs.writeFile(path.join(tmpDir, 'AGENTS.md'), '# Shared rules\n', 'utf8');
    await fs.link(path.join(tmpDir, 'AGENTS.md'), path.join(tmpDir, 'CLAUDE.md'));

    const result = await syncCometProjectInstructions(tmpDir, 'en', true, ['claude'], 'agents_md');

    expect(result.changed).toBe(1);
    for (const file of ['AGENTS.md', 'CLAUDE.md']) {
      const content = await fs.readFile(path.join(tmpDir, file), 'utf8');
      expect(content.startsWith('# Shared rules\n')).toBe(true);
      expect(content.match(/<comet-ambient-resume>/gu)).toHaveLength(1);
    }
  });

  it('does not treat distinct instruction files as the same when inode is 0', async () => {
    const agents = path.join(tmpDir, 'AGENTS.md');
    const claude = path.join(tmpDir, 'CLAUDE.md');
    await fs.writeFile(claude, '# Claude rules\n', 'utf8');
    await installCometProjectInstructions(tmpDir, 'en');

    const stat = fs.stat.bind(fs);
    const spy = vi.spyOn(fs, 'stat').mockImplementation(async (target, options) => {
      const info = await stat(target, options as never);
      if (options && typeof options === 'object' && 'bigint' in options && options.bigint) {
        return Object.assign(info, { ino: 0n });
      }
      return info;
    });
    try {
      const result = await syncCometProjectInstructions(
        tmpDir,
        'en',
        true,
        ['claude'],
        'agents_md',
      );

      expect(result.changed).toBe(1);
      await expect(fs.readFile(claude, 'utf8')).resolves.toBe('# Claude rules\n');
      await expect(fs.readFile(agents, 'utf8')).resolves.toContain('<comet-ambient-resume>');
    } finally {
      spy.mockRestore();
    }
  });

  it('removes a stale CLAUDE.md block for AGENTS.md only without a Claude target', async () => {
    const claude = path.join(tmpDir, 'CLAUDE.md');
    await fs.writeFile(claude, '# Claude rules\n', 'utf8');
    await installCometProjectInstructions(tmpDir, 'en');

    const result = await syncCometProjectInstructions(tmpDir, 'en', true, [], 'agents_md');

    expect(result.changed).toBe(1);
    await expect(fs.readFile(claude, 'utf8')).resolves.toBe('# Claude rules\n');
    await expect(fs.readFile(path.join(tmpDir, 'AGENTS.md'), 'utf8')).resolves.toContain(
      '<comet-ambient-resume>',
    );
  });

  it('leaves a block-only CLAUDE.md retryable when deleting it fails', async () => {
    await installCometProjectInstructions(tmpDir, 'en');
    const claude = path.join(tmpDir, 'CLAUDE.md');
    const installed = await fs.readFile(claude, 'utf8');
    const rm = vi
      .spyOn(fs, 'rm')
      .mockRejectedValueOnce(Object.assign(new Error('denied'), { code: 'EACCES' }));
    try {
      await expect(
        syncCometProjectInstructions(tmpDir, 'en', true, ['claude'], 'agents_md'),
      ).rejects.toMatchObject({ code: 'EACCES' });
    } finally {
      rm.mockRestore();
    }
    await expect(fs.readFile(claude, 'utf8')).resolves.toBe(installed);

    await syncCometProjectInstructions(tmpDir, 'en', true, ['claude'], 'agents_md');

    await expect(fs.access(claude)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('preserves existing user rules and updates only the managed block', async () => {
    const agents = path.join(tmpDir, 'AGENTS.md');
    await fs.writeFile(agents, '# User Rules\n\n必须中文回答。\n', 'utf8');

    await installCometProjectInstructions(tmpDir, 'en');
    await installCometProjectInstructions(tmpDir, 'zh');

    const content = await fs.readFile(agents, 'utf8');
    expect(content.startsWith('# User Rules\n\n必须中文回答。')).toBe(true);
    expect(content.match(/<comet-ambient-resume>/gu)).toHaveLength(1);
    expect(content).toContain('开始处理需要改动或调查的任务前');
    expect(content).not.toContain(
      'before starting work that may need code changes or investigation',
    );
  });

  it('renders the same workflow isolation contract in English', async () => {
    await installCometProjectInstructions(tmpDir, 'en');

    const content = await fs.readFile(path.join(tmpDir, 'AGENTS.md'), 'utf8');
    expect(content).toContain('comet resume-probe . --stdin --json');
    expect(content).toContain('Trust only the returned `workflow`, `skill`');
    expect(content).toContain('Do not scan or switch to the other workflow');
    expect(content).toContain('permanent entry in `nextCommand`');
    expect(content).not.toContain('`.comet.yaml`');
  });

  it.each([
    [
      'zh' as const,
      '用户通过宿主明确调用任意 Comet Skill',
      '不要运行 resume probe',
      '当前请求未明确调用 Comet Skill',
    ],
    [
      'en' as const,
      'user explicitly invokes any Comet Skill through the host',
      'do not run the resume probe',
      'current request did not explicitly invoke a Comet Skill',
    ],
  ])('gives explicit Comet Skill invocation precedence in %s', async (language, ...markers) => {
    await installCometProjectInstructions(tmpDir, language);

    const content = await fs.readFile(path.join(tmpDir, 'AGENTS.md'), 'utf8');
    for (const marker of markers) {
      expect(content).toContain(marker);
    }
  });

  it.each([
    ['zh' as const, '非 Comet 的 Skill 或斜杠命令', '不要运行 resume probe，直接执行该 Skill'],
    [
      'en' as const,
      'non-Comet skill or slash command through the host',
      'execute the invoked skill directly',
    ],
  ])('exempts explicit non-Comet skill invocations in %s', async (language, ...markers) => {
    await installCometProjectInstructions(tmpDir, language);

    const content = await fs.readFile(path.join(tmpDir, 'AGENTS.md'), 'utf8');
    for (const marker of markers) {
      expect(content).toContain(marker);
    }
  });

  it.each([
    [
      'zh' as const,
      '正在等待用户回复你在流程中提出的问题',
      '当作当前 change 的继续',
      '绝不表示要暂停或退出一个已在进行的 Comet 流程',
    ],
    [
      'en' as const,
      'waiting for the user to answer a question you asked in that flow',
      'continuation of the current change',
      'never pauses or exits a Comet flow that is already in progress',
    ],
  ])('keeps mid-flow replies inside the running flow in %s', async (language, ...markers) => {
    await installCometProjectInstructions(tmpDir, language);

    const content = await fs.readFile(path.join(tmpDir, 'AGENTS.md'), 'utf8');
    for (const marker of markers) {
      expect(content).toContain(marker);
    }
  });

  it('removes only the managed block', async () => {
    const agents = path.join(tmpDir, 'AGENTS.md');
    await fs.writeFile(agents, '# User\n\nKeep me.\n', 'utf8');
    await installCometProjectInstructions(tmpDir, 'en');

    const result = await removeCometProjectInstructions(tmpDir);

    expect(result.removed).toBeGreaterThan(0);
    expect(await fs.readFile(agents, 'utf8')).toContain('Keep me.');
    expect(await fs.readFile(agents, 'utf8')).not.toContain('<comet-ambient-resume>');
  });

  it('removes managed blocks when Ambient Resume is disabled', async () => {
    await fs.writeFile(path.join(tmpDir, 'AGENTS.md'), '# User\n\nKeep AGENTS rules.\n', 'utf8');
    await fs.writeFile(path.join(tmpDir, 'CLAUDE.md'), '# User\n\nKeep Claude rules.\n', 'utf8');
    await installCometProjectInstructions(tmpDir, 'en');

    const result = await syncCometProjectInstructions(tmpDir, 'en', false);

    expect(result.changed).toBe(2);
    await expect(fs.readFile(path.join(tmpDir, 'AGENTS.md'), 'utf8')).resolves.toBe(
      '# User\n\nKeep AGENTS rules.\n',
    );
    await expect(fs.readFile(path.join(tmpDir, 'CLAUDE.md'), 'utf8')).resolves.toBe(
      '# User\n\nKeep Claude rules.\n',
    );
  });

  it('deletes a CLAUDE.md left empty when disabling Ambient Resume for AGENTS.md only', async () => {
    const agents = path.join(tmpDir, 'AGENTS.md');
    await fs.writeFile(agents, '# User\n\nKeep AGENTS rules.\n', 'utf8');
    await installCometProjectInstructions(tmpDir, 'en');

    const result = await syncCometProjectInstructions(tmpDir, 'en', false, ['claude'], 'agents_md');

    expect(result.changed).toBe(2);
    await expect(fs.access(path.join(tmpDir, 'CLAUDE.md'))).rejects.toMatchObject({
      code: 'ENOENT',
    });
    await expect(fs.readFile(agents, 'utf8')).resolves.toBe('# User\n\nKeep AGENTS rules.\n');
  });

  it('keeps CLAUDE.md user content when disabling Ambient Resume for AGENTS.md only', async () => {
    const claude = path.join(tmpDir, 'CLAUDE.md');
    await fs.writeFile(claude, '# User\n\nKeep Claude rules.\n', 'utf8');
    await installCometProjectInstructions(tmpDir, 'en');

    await syncCometProjectInstructions(tmpDir, 'en', false, ['claude'], 'agents_md');

    await expect(fs.readFile(claude, 'utf8')).resolves.toBe('# User\n\nKeep Claude rules.\n');
  });

  it('keeps an aliased CLAUDE.md when disabling Ambient Resume for AGENTS.md only', async () => {
    await fs.writeFile(path.join(tmpDir, 'AGENTS.md'), '', 'utf8');
    try {
      await fs.symlink('AGENTS.md', path.join(tmpDir, 'CLAUDE.md'), 'file');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EPERM') return;
      throw error;
    }
    await installCometProjectInstructions(tmpDir, 'en');

    const result = await syncCometProjectInstructions(tmpDir, 'en', false, ['claude'], 'agents_md');

    expect(result.changed).toBe(1);
    expect((await fs.lstat(path.join(tmpDir, 'CLAUDE.md'))).isSymbolicLink()).toBe(true);
    await expect(fs.access(path.join(tmpDir, 'AGENTS.md'))).resolves.toBeUndefined();
  });

  it('updates the in-project target without replacing an AGENTS.md alias', async () => {
    await fs.writeFile(path.join(tmpDir, 'CLAUDE.md'), '# User instructions\n', 'utf8');
    try {
      await fs.symlink('CLAUDE.md', path.join(tmpDir, 'AGENTS.md'), 'file');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EPERM') return;
      throw error;
    }

    const result = await installCometProjectInstructions(tmpDir, 'en');

    expect(result.changed).toBe(1);
    expect((await fs.lstat(path.join(tmpDir, 'AGENTS.md'))).isSymbolicLink()).toBe(true);
    const content = await fs.readFile(path.join(tmpDir, 'CLAUDE.md'), 'utf8');
    expect(content).toContain('<comet-ambient-resume>');
    await expect(fs.readFile(path.join(tmpDir, 'AGENTS.md'), 'utf8')).resolves.toBe(content);
  });

  it('creates the target for a dangling in-project AGENTS.md alias', async () => {
    try {
      await fs.symlink('CLAUDE.md', path.join(tmpDir, 'AGENTS.md'), 'file');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EPERM') return;
      throw error;
    }

    const result = await installCometProjectInstructions(tmpDir, 'en');

    expect(result.changed).toBe(1);
    expect((await fs.lstat(path.join(tmpDir, 'AGENTS.md'))).isSymbolicLink()).toBe(true);
    await expect(fs.readFile(path.join(tmpDir, 'CLAUDE.md'), 'utf8')).resolves.toContain(
      '<comet-ambient-resume>',
    );
  });
});
