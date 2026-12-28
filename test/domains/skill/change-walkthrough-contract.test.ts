import { readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

describe('optional walkthrough Skill contract', () => {
  it.each([
    [
      'Chinese',
      'skills-zh',
      '选择输出',
      '生成 HTML 讲解',
      '只给摘要',
      '未选时只给摘要',
      '同一轮确认',
      '`false` 时只给摘要',
    ],
    [
      'English',
      'skills',
      'choose-the-output',
      'Generate an HTML walkthrough',
      'Summary only',
      'Give a summary when no output is selected',
      'same Native Shape or Classic Open confirmation',
      'With explicit `false`, give a summary',
    ],
  ])(
    'offers the %s walkthrough choice during existing workflow confirmations',
    (_language, directory, anchor, html, summary, defaultOutput, sameConfirmation, disabled) => {
      const root = path.resolve('assets', directory);
      for (const file of [
        'comet-native/reference/clarification.md',
        'comet-open/SKILL.md',
        'comet-hotfix/SKILL.md',
        'comet-tweak/SKILL.md',
      ]) {
        const source = readFileSync(path.join(root, file), 'utf8');
        expect(source, file).toContain('change-walkthrough.md#' + anchor);
      }
      const guidance = readFileSync(
        path.join(root, 'comet/reference/change-walkthrough.md'),
        'utf8',
      );
      for (const term of [html, summary, defaultOutput, sameConfirmation, disabled])
        expect(guidance).toContain(term);
    },
  );

  it('generates a chosen Native walkthrough before Verify can archive the change', () => {
    const native = readFileSync('assets/skills-zh/comet-native/SKILL.md', 'utf8');
    const verify = native.split('## Verify\n')[1].split('## Archive\n')[0];
    expect(verify).toContain('提交可能触发自动归档的验收结果前');
    expect(verify).toContain('用户选择生成 HTML 讲解');
    expect(verify).toContain('change-walkthrough.md#生成页面');
    const english = readFileSync('assets/skills/comet-native/SKILL.md', 'utf8');
    const englishVerify = english.split('## Verify\n')[1].split('## Archive\n')[0];
    expect(englishVerify).toContain(
      'Before submitting a Verify result that can trigger automatic Archive',
    );
    expect(englishVerify).toContain('the user chose an HTML walkthrough');
    expect(englishVerify).toContain('change-walkthrough.md#generate-the-page');
  });

  it('prepares the chosen Native walkthrough before every Archive trigger', () => {
    for (const language of ['skills-zh', 'skills']) {
      const root = path.resolve('assets', language);
      const skill = readFileSync(path.join(root, 'comet-native/SKILL.md'), 'utf8');
      const verify = skill.split('## Verify\n')[1].split('## Archive\n')[0];
      const archive = skill.split('## Archive\n')[1].split('\n## ')[0];
      const commands = readFileSync(path.join(root, 'comet-native/reference/commands.md'), 'utf8');
      const guidance = readFileSync(
        path.join(root, 'comet/reference/change-walkthrough.md'),
        'utf8',
      );
      const zh = language === 'skills-zh';
      const before = zh ? '先完成或更新' : 'generate or update';
      const order = verify.split('\n\n').find((paragraph) => paragraph.includes(before));
      expect(order).toBeDefined();
      expect(order).toContain('automatic');
      expect(order).toContain('required');
      expect(order).toContain('--accept-result');
      expect(order).toContain('--accept-on-pass');
      expect(order).toContain(zh ? '原身份' : 'original identity');
      expect(order).toContain(zh ? '如实报告' : 'report it');
      expect(archive).toContain(zh ? '尚未执行归档' : 'Archive has not executed');
      for (const source of [commands, guidance]) {
        const preflight = source
          .split('\n\n')
          .find(
            (paragraph) =>
              paragraph.includes('--accept-result') &&
              paragraph.includes('--accept-on-pass') &&
              paragraph.includes('walkthrough.html'),
          );
        expect(preflight).toBeDefined();
        expect(preflight).toContain('automatic');
        expect(preflight).toContain('required');
        expect(preflight).toContain('native archive');
        expect(preflight).toContain(zh ? '归档后不补生成' : 'do not backfill after Archive');
      }
    }
  });

  it.each([
    ['skills-zh', '用户明确要求在 Build 预览', '用户请求变更说明时', '本次 Verify 已有实际结果'],
    [
      'skills',
      'the user explicitly requests a Build preview',
      'When the user requests a walkthrough',
      'actual Verify results',
    ],
  ])(
    'requires a request for Classic previews and uses actual Verify results in %s',
    (language, preview, request, results) => {
      for (const skill of ['comet-build', 'comet-hotfix', 'comet-tweak']) {
        const source = readFileSync(path.resolve('assets', language, skill, 'SKILL.md'), 'utf8');
        expect(source, skill).toContain(preview);
      }
      const verify = readFileSync(
        path.resolve('assets', language, 'comet-verify', 'SKILL.md'),
        'utf8',
      );
      expect(verify).toContain(request);
      expect(verify).toContain(results);
    },
  );

  for (const language of ['skills', 'skills-zh']) {
    it(`${language} loads detailed guidance only when enabled for both workflows`, () => {
      for (const skill of [
        'comet-native',
        'comet-build',
        'comet-tweak',
        'comet-hotfix',
        'comet-verify',
      ]) {
        const source = readFileSync(path.resolve('assets', language, skill, 'SKILL.md'), 'utf8');
        expect(source).toContain('change_walkthrough');
        expect(source).toContain(language === 'skills' ? 'enabled by default' : '默认开启');
        expect(source).toContain('../comet/reference/change-walkthrough.md');
      }
      const reference = readFileSync(
        path.resolve('assets', language, 'comet/reference/change-walkthrough.md'),
        'utf8',
      );
      expect(reference).toContain('comet walkthrough <native|classic>');
      expect(reference).toContain('--verification-only');
      expect(reference).toContain('not-run');
      expect(reference).toContain(
        language === 'skills' ? 'defaults to `true`' : '默认及缺省为 `true`',
      );
      expect(reference).toContain('diagrams');
      expect(reference).toContain('"type": "flow"');
      expect(reference).toContain('"type":"comparison"');
      expect(reference).toContain('2–6');
      expect(reference).not.toContain('<style>');
      const archive = readFileSync(
        path.resolve('assets', language, 'comet-archive/SKILL.md'),
        'utf8',
      );
      expect(archive).toContain('walkthrough.html');
    });
  }
});
