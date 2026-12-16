import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

describe('comet-open 批量拆分完成协议', () => {
  it.each(['skills-zh', 'skills'])(
    'keeps repository plans and legacy batches in Runtime recovery in %s',
    async (language) => {
      const skill = (ref: string) => readFile(path.resolve('assets', language, ref), 'utf8');
      const open = await skill('comet-open/reference/batch-changes.md');
      expect(await skill('comet-classic/SKILL.md')).toContain('comet workflow batch list --json');
      expect(open).toContain('comet state next <child> --json');
      expect(open).toContain('comet.classic.children.v1');
      expect(open.indexOf('comet.classic.children.v1')).toBeLessThan(
        open.indexOf('comet workflow batch list'),
      );
      for (const operation of ['show', 'import', 'update'])
        expect(open).toContain('comet workflow batch ' + operation + ' <batch-id>');
      expect(open).toContain('missingChanges');
      expect(open).toContain('--status selected');
      expect(open).toContain('--status open-complete');
      for (const [workflow, ref] of [
        ['native', 'comet-native/reference/commands.md'],
        ['classic', 'comet-classic/reference/scripts.md'],
      ]) {
        const plan = await skill(ref);
        for (const operation of ['show', 'import', 'save'])
          expect(plan).toContain('comet workflow plan ' + operation + ' ' + workflow + '/<change>');
        expect(plan).toContain('--file - --json');
        expect(plan).toContain('--revision');
        expect(plan).toContain('portable: false');
        expect(plan).toContain('comet-state.yaml');
        expect(plan).not.toContain('comet workflow transfer');
      }
    },
  );

  it('由 OpenSpec CLI 状态驱动 artifact 生成，不硬编码 schema 顺序', async () => {
    const skill = await readFile(
      path.resolve('assets', 'skills-zh', 'comet-open', 'SKILL.md'),
      'utf8',
    );

    expect(skill).toContain('不得写死生成顺序');
    expect(skill).toContain('在尚未完成、状态为 `status: "ready"` 的产物中');
    expect(skill).toContain('优先处理 `applyRequires` 所需的依赖，并遵循 CLI 返回的顺序');
    expect(skill).not.toContain(
      '**标准产物循环**（对每个 `artifact-id`：`proposal` → `design` → `tasks`）',
    );
  });

  it('新需求使用一个 Supervisor 父级，只按旧清单恢复独立批次', async () => {
    const skill = (ref: string) => readFile(path.resolve('assets', 'skills-zh', ref), 'utf8');
    const open = await skill('comet-open/SKILL.md');
    const [newChanges, legacy] = (await skill('comet-open/reference/batch-changes.md')).split(
      '## 仅恢复旧 Batch',
    );
    expect(open).toContain('--supervisor <single-session|multi-session>');
    expect(newChanges).toContain('多个独立命名的 OpenSpec 子变更');
    expect(newChanges).toContain('三个 change');
    expect(newChanges).not.toContain('只创建一个 OpenSpec 父 change');
    expect(newChanges).toContain('comet state next <child> --json');
    expect(newChanges).toContain('comet.classic.children.v1');
    expect(newChanges).toContain('多会话 / Agent Teams');
    expect(newChanges).toContain('单会话');
    expect(newChanges).toContain('revise --mode');
    expect(newChanges).not.toContain('.comet/batches');
    expect(legacy).toContain('不要为新需求创建批次');
    expect(legacy).toContain('.comet/batches/<batch-id>.json');
    const sdk = await skill('comet-classic/reference/sdk-methods.md');
    expect(sdk).toContain('`agent.workspace.cwd` 进入父级集成工作区');
    expect(sdk).toContain('不在 Child 实现目录初始化新 Run');
    for (const operation of ['prepare', 'claim', 'report', 'archive', 'cleanup'])
      expect(sdk).toContain('comet state supervisor <name> ' + operation);
    expect(await skill('comet-build/SKILL.md')).toContain('supervisor.child.*');
    expect(await skill('comet-verify/SKILL.md')).toContain('supervisor.acceptance');
    const archive = await skill('comet-archive/SKILL.md');
    expect(archive).toContain('每个子变更已分别归档');
    expect(archive).toContain('只对父级执行一次 OpenSpec Archive');
  });

  it('所有拆分项通过 CLI 完成检查后才允许宣告批量拆分完成', async () => {
    const main = await readFile(
      path.resolve('assets', 'skills-zh', 'comet-open', 'SKILL.md'),
      'utf8',
    );

    expect(main).toContain('](reference/batch-changes.md)');
    const skill =
      main +
      (await readFile(
        path.resolve('assets', 'skills-zh', 'comet-open/reference/batch-changes.md'),
        'utf8',
      ));

    expect(skill).toContain(
      'comet classic openspec --agent-json -- status --change "<name>" --json',
    );
    expect(skill).toContain('完整依赖闭包');
    expect(skill).toContain('comet state artifacts <name> --json');
    expect(skill).toContain('`isComplete` 仅用于诊断');
    expect(skill).toContain('任一拆分项未通过检查时，不能宣告拆分完成');
  });
});
