import { readSkillWithCompat } from '../../helpers/skill-content.js';
import { describe, expect, it } from 'vitest';
import { promises as fs } from 'fs';
import path from 'path';
import {
  getManagedSkillPaths,
  getManifestSkills,
  getUserFacingSkillNames,
  readManifest,
  type Manifest,
} from '../../../domains/skill/platform-install.js';

const manifest: Manifest = {
  version: '1.0.0',
  skills: ['comet/SKILL.md', 'comet-open/SKILL.md', 'comet/scripts/runtime.mjs'],
  internalSkills: ['comet/runtime/classic/skill.yaml'],
};

describe('internal Skill assets', () => {
  it('binds every Classic entry Skill to an explicit current change', async () => {
    const skillNames = [
      'comet-classic',
      'comet-design',
      'comet-build',
      'comet-verify',
      'comet-archive',
      'comet-hotfix',
      'comet-tweak',
    ];

    for (const name of skillNames) {
      const [chinese, english] = await Promise.all(
        ['assets/skills-zh', 'assets/skills'].map((root) => readSkillWithCompat(root, name)),
      );
      expect(chinese, `${name} Chinese selection protocol`).toContain(
        'comet state select <change-name>',
      );
      expect(english, `${name} English selection protocol`).toContain(
        'comet state select <change-name>',
      );
    }

    for (const root of ['assets/skills-zh', 'assets/skills']) {
      const open = await readSkillWithCompat(root, 'comet-open');
      expect(open).toContain(
        'comet state init <name> full --isolation <selected-isolation> --select --json',
      );
      expect(open).toContain('../comet-classic/reference/scripts.md#');
    }

    const [chineseRule, englishRule] = await Promise.all([
      fs.readFile(path.resolve('assets/skills/comet/rules/comet-phase-guard.md'), 'utf8'),
      fs.readFile(path.resolve('assets/skills/comet/rules/comet-phase-guard.en.md'), 'utf8'),
    ]);
    expect(chineseRule).toContain('多个 active change');
    expect(chineseRule).toContain('不随当前 manifest 安装');
    expect(englishRule).toContain('multiple active changes');
    expect(englishRule).toContain('not installed by the current manifest');

    const [chineseBuild, englishBuild] = await Promise.all([
      readSkillWithCompat('assets/skills-zh', 'comet-build'),
      readSkillWithCompat('assets/skills', 'comet-build'),
    ]);
    for (const content of [chineseBuild, englishBuild]) {
      const build = content.split(/\n# comet-build Compat/u)[1] ?? content;
      const selection = build.indexOf('comet state select <change-name>');
      const entry = build.indexOf('comet state check <name> build --json');
      expect(selection).toBeGreaterThanOrEqual(0);
      expect(entry).toBeGreaterThan(selection);
    }
  });

  it('includes internal Skills in managed lifecycle paths', () => {
    expect(getManagedSkillPaths(manifest)).toEqual([
      'comet/SKILL.md',
      'comet-open/SKILL.md',
      'comet/scripts/runtime.mjs',
      'comet/runtime/classic/skill.yaml',
    ]);
  });

  it('keeps the bilingual Hotfix execution summary aligned', async () => {
    const [chinese, english] = await Promise.all([
      readSkillWithCompat('assets/skills-zh', 'comet-hotfix'),
      readSkillWithCompat('assets/skills', 'comet-hotfix'),
    ]);

    expect(chinese).toContain('open → build → 根因消除检查 → verify → archive');
    expect(english).toContain('open → build → root cause check → verify → archive');
  });

  it('excludes internal Skills from user-facing command names', () => {
    expect(getUserFacingSkillNames(manifest)).toEqual(['comet', 'comet-open']);
  });

  it('declares the internalSkills collection in the shipped manifest', async () => {
    const shipped = await readManifest();

    expect(shipped.internalSkills).toEqual([
      'comet/runtime/classic/skill.yaml',
      'comet/runtime/classic/guardrails.yaml',
      'comet/runtime/classic/checks.yaml',
    ]);
    expect(getUserFacingSkillNames(shipped)).toContain('comet-classic');
    expect(getUserFacingSkillNames(shipped)).not.toContain('runtime');
    expect(await getManifestSkills()).toEqual(getManagedSkillPaths(shipped));
  });

  it('selects Native, Classic, and shared comet-any assets by workflow', async () => {
    const shipped = await readManifest();
    const native = await getManifestSkills('native');
    const classic = await getManifestSkills('classic');
    const both = await getManifestSkills('both');

    expect(native).toEqual(
      getManagedSkillPaths(shipped).filter(
        (skillPath) =>
          skillPath === 'comet/SKILL.md' ||
          skillPath.startsWith('comet/reference/') ||
          skillPath.startsWith('comet-review/') ||
          skillPath === 'comet/scripts/comet-entry-runtime.mjs' ||
          skillPath === 'comet/scripts/comet-hook-router.mjs' ||
          skillPath === 'comet/scripts/comet-hook-router-guard.mjs' ||
          skillPath.startsWith('comet-native/') ||
          skillPath.startsWith('comet-any/'),
      ),
    );
    expect(native).toContain('comet-any/SKILL.md');
    expect(native).toContain('comet-review/SKILL.md');
    expect(native).toContain('comet/reference/memory.md');
    expect(native).toContain('comet/reference/host-check.md');
    expect(native).not.toContain('comet-classic/SKILL.md');
    expect(native).not.toContain('comet-classic/reference/scripts.md');
    expect(native).not.toContain('comet-open/SKILL.md');

    expect(classic).toContain('comet-any/SKILL.md');
    expect(classic).toContain('comet-review/SKILL.md');
    expect(classic).toContain('comet/reference/memory.md');
    expect(classic).toContain('comet/reference/host-check.md');
    expect(classic).toContain('comet-classic/SKILL.md');
    expect(classic).toContain('comet-classic/reference/scripts.md');
    expect(classic).toContain('comet-open/SKILL.md');
    expect(classic).not.toContain('comet-native/SKILL.md');
    expect(both).toEqual(getManagedSkillPaths(shipped));
  });
});
