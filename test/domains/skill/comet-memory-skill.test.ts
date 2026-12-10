import { promises as fs } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { getUserFacingSkillNames, readManifest } from '../../../domains/skill/platform-install.js';

const languageRoots = ['assets/skills', 'assets/skills-zh'] as const;
const workflowSkills = ['comet-native', 'comet-classic', 'comet-hotfix', 'comet-tweak'] as const;
describe('personal memory Skill assets', () => {
  it('ships direct memory guidance in both languages without a review Skill', async () => {
    const manifest = await readManifest();
    expect(getUserFacingSkillNames(manifest)).not.toContain('comet-memory');
    for (const root of languageRoots) {
      await expect(fs.access(path.resolve(root, 'comet-memory', 'SKILL.md'))).rejects.toMatchObject(
        { code: 'ENOENT' },
      );
      const reference = await fs.readFile(path.resolve(root, 'comet/reference/memory.md'), 'utf8');
      for (const command of ['remember', 'retrieve', 'correct', 'forget'])
        expect(reference).toContain('comet memory ' + command);
      expect(reference).not.toContain('--learning-check');
      expect(reference).not.toContain('comet memory observe');
    }
  });
  it('keeps saved personal memories limited to reusable user information', async () => {
    for (const skill of workflowSkills) {
      const [english, chinese] = await Promise.all(
        languageRoots.map((root) => fs.readFile(path.resolve(root, skill, 'SKILL.md'), 'utf8')),
      );
      for (const marker of ['任务摘要', '进展', '命令输出', '测试结果']) {
        expect(chinese).toContain(marker);
      }
      expect(chinese).toMatch(/不写|不得(?:保存|写)/u);
      for (const marker of ['task summar', 'progress', 'command output', 'test result']) {
        expect(english).toContain(marker);
      }
      expect(english).toMatch(/never|neither command may save/iu);
    }
  });
});
