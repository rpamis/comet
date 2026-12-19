import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';

async function asset(language: 'zh' | 'en', file: string) {
  return fs.readFile(path.join('assets', language === 'zh' ? 'skills-zh' : 'skills', file), 'utf8');
}

for (const language of ['zh', 'en'] as const) {
  const zh = language === 'zh';
  it(`keeps task completion independent of retired learning actions in ${language}`, async () => {
    for (const [workflow, file] of [
      ['native', 'comet-native/reference/commands.md'],
      ['classic', 'comet-classic/reference/scripts.md'],
    ]) {
      const text = await asset(language, file);
      const completion = text
        .split('\n')
        .find((line) => line.includes('comet task <project-root> --complete'));
      expect(completion, file).toContain(
        `comet task <project-root> --complete --workflow ${workflow} --change <change-id> --json`,
      );
      expect.soft(completion, file).not.toMatch(/not-run|学习状态|actions file|--learning/);
      expect.soft(text, file).not.toMatch(/待评审项|pending review|task-learning\.md/);
      expect(text, file).toContain('comet knowledge remember');
    }
  });

  it(`distinguishes sourced local project facts from reusable lessons in ${language}`, async () => {
    const memory = await asset(language, 'comet/reference/memory.md');
    const record = memory.split('\n').find((line) => line.includes('comet knowledge record')) ?? '';
    expect(record).toContain('Local');
    expect(record).toContain(zh ? '模块、依赖或构建命令' : 'module, dependency or build command');
    expect(record).toContain('--evidence');
    expect(record).toMatch(zh ? /无需.*扫描.*构建/ : /no extra scan or build/i);
    expect(memory).toContain('comet knowledge remember');
    expect(memory).toContain('comet knowledge forget');
  });

  it(`checks enabled preferences before the first workspace decision in ${language}`, async () => {
    for (const [skill, action] of [
      ['comet', 'comet workflow resolve'],
      ['comet-native', 'comet native status'],
      ['comet-classic', 'comet classic intent route'],
      ['comet-open', 'workspace prepare'],
      ['comet-hotfix', 'workspace prepare'],
      ['comet-tweak', 'workspace prepare'],
    ]) {
      const text = await asset(language, skill + '/SKILL.md');
      const boundary = text.indexOf(action);
      expect(boundary, skill).toBeGreaterThan(0);
      const before = text.slice(0, boundary);
      expect(before, skill).toContain(zh ? '首次实质性回复' : 'first substantive reply');
      expect(before, skill).toContain(zh ? '个人画像' : 'profile');
      expect(before, skill).toContain(zh ? '项目偏好' : 'project preferences');
      expect(before, skill).toContain(zh ? '项目规则' : 'project rules');
      expect(before, skill).toContain('comet task . --sources --json');
      expect(before, skill).toContain('conditions');
      expect(before, skill).toContain('disabled');
    }
    const reading = await asset(language, 'comet/reference/memory.md');
    expect(reading).toContain('personal.read');
    expect(reading).toContain(zh ? '旧路径' : 'old path');
    expect(reading).toContain(zh ? '不代替授权' : 'never grants permission');
    const rule = await asset('en', 'comet/rules/comet-workflow-guard' + (zh ? '' : '.en') + '.md');
    expect(rule).toContain('conditions');
    expect(rule).toContain('personal.read');
    expect(rule).toContain('knowledge.enforced');
    expect(rule).toContain('disabled');
    for (const skill of ['comet-native', 'comet-classic']) {
      const workspace = await asset(language, skill + '/reference/workspace.md');
      expect(workspace).toContain(zh ? '工作区偏好' : 'workspace preference');
      expect(workspace).toContain(zh ? '仍需确认' : 'still requires confirmation');
    }
  });

  it(`explains decisions affected by memory without exposing personal records in ${language}`, async () => {
    for (const file of [
      'comet-native/SKILL.md',
      'comet-classic/SKILL.md',
      'comet/reference/memory.md',
    ]) {
      const text = await asset(language, file);
      expect(text, file).toContain(zh ? '改变决定' : 'changes a decision');
      expect(text, file).toContain(zh ? '说明一次' : 'explain once');
      expect(text, file).toContain(zh ? '不复述' : 'do not quote');
    }
  });

  it(`guides agents to included documents and applicable checks without explicit delivery in ${language}`, async () => {
    const memory = await asset(language, 'comet/reference/memory.md');
    expect(memory).toContain('knowledge.include');
    expect(memory).toContain('comet knowledge list . --state enforced --json');
    expect(memory).toContain('verification');
    expect(memory).toContain('--operation');
    for (const file of [
      'comet-native/reference/commands.md',
      'comet-classic/reference/scripts.md',
    ]) {
      const text = await asset(language, file);
      expect(text, file).toContain('knowledge.enforced');
      expect(text, file).toContain('<active_policies>');
      expect(text, file).toContain(zh ? '实际结果' : 'actual results');
    }
  });
}
