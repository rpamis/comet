import { expect, test, type Locator } from '@playwright/test';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import { runGitCommand } from '../../../platform/process/git.js';
import path from 'node:path';
import { createDefaultDashboardPluginHostFactory } from '../../../domains/dashboard/default-plugin-host.js';
import {
  defaultProjectConfig,
  writeProjectConfig,
} from '../../../domains/comet-native/native-config.js';
import { startDashboardServer } from '../../../domains/dashboard/server.js';
import { prepareDashboardAgentNativeWait } from '../../helpers/dashboard-agent-native-wait-fixture.js';
import { inspectNativeSdkRun } from '../../../domains/comet-native/native-runtime-ownership.js';
import { applicationObservationFixture } from '../../helpers/dashboard-application-fixture.js';
import type { AgentTransport } from '../../../domains/comet-agent/index.js';
import { upsertProjectInstallation } from '../../../platform/install/project-registry.js';

const API = '/api/dashboard/agent';
async function expectAlignedComposer(composer: Locator) {
  const controls = composer.locator(
    '.dashboard-agent-connection > .dashboard-agent-platform-label, .dashboard-agent-compose-actions .ant-select, .dashboard-agent-send',
  );
  await expect(controls).toHaveCount(4);
  const centers = await controls.evaluateAll((elements) =>
    elements.map((el) => {
      const rect = el.getBoundingClientRect();
      return rect.y + rect.height / 2;
    }),
  );
  expect(Math.max(...centers) - Math.min(...centers), JSON.stringify(centers)).toBeLessThanOrEqual(
    1,
  );
  expect(await composer.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
}
const connection = {
  id: 'browser-fixture',
  platformId: 'codex',
  adapterId: 'fixture',
  label: 'Codex',
  executionScopes: ['read-only', 'workspace-write'] as const,
  supportsFollowUp: true,
  supportsStop: true,
};

test('Agent settings, live chat, receipts, refresh and narrow history use the session service', async ({
  page,
  request,
}, testInfo) => {
  // This end-to-end flow includes project initialization, branch switches, reloads and a server restart.
  test.setTimeout(120_000);
  const root = await mkdtemp(path.join(os.tmpdir(), 'comet-dashboard-chat-'));
  const home = path.join(root, 'home');
  const projectPath = path.join(root, 'Project');
  await mkdir(projectPath);
  runGitCommand(projectPath, ['init', '-b', 'main']);
  runGitCommand(projectPath, [
    '-c',
    'user.name=Test',
    '-c',
    'user.email=test@example.com',
    'commit',
    '--allow-empty',
    '-m',
    'initial',
  ]);
  runGitCommand(projectPath, ['branch', 'feature/chat']);
  const homedir = os.homedir;
  const dataDir = process.env.COMET_DATA_DIR;
  process.env.COMET_DATA_DIR = path.join(root, 'runtime');
  os.homedir = () => home;
  await writeProjectConfig(projectPath, defaultProjectConfig('docs'));
  const otherProject = path.join(root, 'Other');
  await mkdir(otherProject);
  await writeProjectConfig(otherProject, defaultProjectConfig('docs'));
  await upsertProjectInstallation(otherProject, [], 'init', { homeDir: home });
  const modelDirectories: string[] = [];
  let connectionAvailable = true;
  let sends = 0;
  const replies: Array<{ requestId: string; answer: unknown }> = [];
  let continueOutput: (() => void) | undefined;
  let finish: (() => void) | undefined;
  let ask: (() => void) | undefined;
  let emitLongOutput: (() => void) | undefined;
  let emitBottomUpdate: (() => void) | undefined;
  const fixtureTransport: AgentTransport = {
    executionScopes: connection.executionScopes,
    supportsFollowUp: true,
    async listModels(cwd) {
      modelDirectories.push(cwd);
      return [
        { id: 'example-fast', label: 'Fast' },
        {
          id: 'example-pro',
          label: 'Pro',
          supportedReasoningEfforts: ['medium', 'high'],
          defaultReasoningEffort: 'medium',
        },
      ];
    },
    async send(context, _text, emit) {
      expect(context.model).toBe('example-pro');
      expect(context.reasoningEffort).toBe('high');
      expect(context.binding.cwd).toBe(projectPath);
      sends++;
      if (sends === 2) {
        expect(context.binding.executionScope).toBe('read-only');
        expect(context.projectContext).toContain('dashboard-native-review');
        const failed = { type: 'tool', title: 'Command', status: 'failed' } as const;
        emit({ ...failed, toolId: 'legacy' });
        emit({ type: 'message', messageId: 'progress', text: '正在核对变更' });
        emit({
          ...failed,
          toolId: 'git',
          command: 'git status --short',
          detail: 'sandbox unavailable',
          exitCode: 1,
        });
        emit({
          ...failed,
          toolId: 'read',
          command: 'Get-ChildItem',
          detail: 'service unavailable',
        });
        emit({ type: 'message', messageId: 'review', text: '只读检查完毕' });
        emit({ type: 'terminal', status: 'completed' });
        return;
      }
      expect(context.binding.executionScope).toBe('workspace-write');
      emit({
        type: 'references',
        platformSessionId: 'browser-thread',
        platformTurnId: 'browser-turn',
      });
      emit({ type: 'message', messageId: 'answer', text: '先读取项目' });
      await new Promise<void>((resolve) => {
        continueOutput = resolve;
      });
      emit({ type: 'message', messageId: 'answer', text: '配置。' });
      emit({
        type: 'tool',
        toolId: 'read',
        status: 'running',
        title: '读取文件',
        detail: '.comet/config.yaml',
      });
      await new Promise<void>((resolve) => {
        ask = resolve;
      });
      emit({
        type: 'interaction',
        request: {
          id: 'single',
          kind: 'question',
          input: 'single-select',
          prompt: '选一个项目',
          options: [
            { id: 'docs', label: '文档' },
            { id: 'src', label: '源码' },
          ],
        },
      });
      emit({
        type: 'interaction',
        request: {
          id: 'multi',
          kind: 'question',
          input: 'multi-select',
          prompt: '选择检查项',
          options: [
            { id: 'format', label: '格式' },
            { id: 'typecheck', label: '类型' },
          ],
        },
      });
      emit({
        type: 'interaction',
        request: { id: 'text', kind: 'question', input: 'text', prompt: '补充说明' },
      });
      emit({
        type: 'interaction',
        request: {
          id: 'permission',
          kind: 'permission',
          input: 'single-select',
          prompt: '允许读取配置文件？',
          options: [
            { id: 'deny', label: '拒绝' },
            { id: 'once', label: '允许本次' },
          ],
        },
      });
      emitLongOutput = () =>
        emit({ type: 'message', messageId: 'long', text: '长对话内容\n\n'.repeat(48) });
      emitBottomUpdate = () => emit({ type: 'message', messageId: 'bottom', text: '最新流式消息' });
      await new Promise<void>((resolve) => {
        finish = () => {
          emit({ type: 'tool', toolId: 'read', status: 'completed', detail: '读取完毕' });
          emit({ type: 'terminal', status: 'completed' });
          resolve();
        };
      });
    },
    async reply(_context, requestId, answer) {
      replies.push({ requestId, answer });
      if (requestId === 'permission') setTimeout(() => finish?.(), 30);
    },
    async stop() {
      continueOutput?.();
      setTimeout(() => {
        ask?.();
        setTimeout(() => finish?.(), 30);
      }, 30);
    },
  };
  const server = await startDashboardServer({
    projectPath,
    port: 0,
    pluginHost: createDefaultDashboardPluginHostFactory({ homeDirectory: home }),
    webRoot: path.resolve('dist/domains/dashboard/web'),
    agent: {
      dataDir: path.join(root, 'agent'),
      connections: {
        list: () =>
          connectionAvailable
            ? [
                connection,
                {
                  ...connection,
                  id: 'managed',
                  platformId: 'gemini',
                  label: 'Gemini CLI',
                  executionScopes: ['platform'] as const,
                },
              ]
            : [],
        resolveTransport: () => fixtureTransport,
      },
    },
  });
  try {
    const { runId, run } = await prepareDashboardAgentNativeWait(projectPath);
    await applicationObservationFixture(projectPath);
    const uncaught: Error[] = [];
    page.on('pageerror', (error) => uncaught.push(error));
    const base = `http://127.0.0.1:${server.port}`;
    expect((await (await request.get(base + API)).json()).enabled).toBe(false);
    await page.setViewportSize({ width: 1600, height: 950 });
    await page.goto(base);
    await expect(page.getByRole('menuitem', { name: '聊天', exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: '设置', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Agent', exact: true }).click();
    const enabled = page.getByRole('switch', { name: '启用 Agent' });
    await expect(enabled).toHaveAttribute('aria-checked', 'false');
    const panel = page.locator('.dashboard-agent-settings');
    await panel.screenshot({ path: testInfo.outputPath('agent-first-open.png') });
    const panelBox = (await panel.boundingBox())!;
    expect((await enabled.boundingBox())!.x).toBeGreaterThan(panelBox.x + panelBox.width / 2);
    const platform = page.getByRole('combobox', { name: '平台目录' });
    await platform.click();
    const logos = page.locator('.ant-select-dropdown:visible img');
    await expect(logos).toHaveCount(39);
    await expect
      .poll(() =>
        logos.evaluateAll((items) =>
          items.every((img) => (img as HTMLImageElement).naturalWidth > 0),
        ),
      )
      .toBe(true);
    await page.screenshot({ path: testInfo.outputPath('agent-platforms.png') });
    await platform.fill('Codex');
    await expect(page.getByRole('option', { name: 'Codex', exact: true })).toBeAttached();
    await expect(logos).toHaveCount(1);
    const codexLogo = await logos.getAttribute('src');
    await page.keyboard.press('Enter');
    await expect(panel.locator('.dashboard-agent-platforms .ant-select img')).toHaveAttribute(
      'src',
      codexLogo!,
    );
    await expect(page.getByText('Codex app-server', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: '检查连接' })).toBeDisabled();
    await enabled.click();
    await expect(enabled).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByRole('button', { name: '检查连接' })).toBeEnabled();
    await page.getByRole('combobox', { name: '默认连接' }).click();
    await page.keyboard.press('Enter');
    await expect(panel.locator('.dashboard-agent-setting .ant-select img')).toHaveAttribute(
      'src',
      codexLogo!,
    );
    await expect(page.locator('.ant-select-dropdown:visible')).toHaveCount(0);
    await expect(page.getByRole('combobox', { name: '默认连接' })).toBeEnabled();
    await panel.screenshot({ path: testInfo.outputPath('agent-selected.png') });
    await expect(
      page.locator('.dashboard-sidebar-navigation').getByRole('menuitem').first(),
    ).toHaveText('聊天');
    await page.getByRole('button', { name: '完成', exact: true }).click();
    await page.getByRole('menuitem', { name: '聊天', exact: true }).click();
    const nav = page.locator('.dashboard-sidebar-navigation');
    const chat = await nav.getByRole('menuitem', { name: '聊天' }).boundingBox();
    const group = await nav.locator('.dashboard-sidebar-label').first().boundingBox();
    expect.soft(group!.y - chat!.y - chat!.height).toBeGreaterThanOrEqual(16);
    const composer = page.locator('.dashboard-agent-composer');
    const modelPicker = page.locator('.dashboard-agent-model');
    await expect(composer).toBeVisible();
    await expect(composer.getByRole('combobox', { name: '工作目录' })).toHaveCount(0);
    for (const cwd of [otherProject, projectPath]) {
      await page.locator('.comet-project-select').click();
      await page
        .locator('.comet-project-select-dropdown')
        .getByText(path.basename(cwd), { exact: true })
        .click();
      await expect(page.locator('.dashboard-agent-chat-meta span[title]')).toHaveAttribute(
        'title',
        cwd,
      );
      await expect(modelPicker).toHaveText('模型');
      await modelPicker.click();
      await expect(page.getByRole('option', { name: 'Pro', exact: true })).toBeVisible();
      expect(modelDirectories.at(-1)).toBe(cwd);
      if (cwd === otherProject) {
        await page.getByRole('option', { name: 'Fast', exact: true }).click();
        await page.reload();
        await expect(modelPicker).toContainText('Fast');
        await expect(page.getByRole('button', { name: '推理强度' })).toHaveCount(0);
        expect(sends).toBe(0);
      } else {
        await page.keyboard.press('Escape');
      }
    }
    await expect(page.locator('.dashboard-agent-connection .ant-select img')).toHaveAttribute(
      'src',
      codexLogo!,
    );
    await expect(page.getByRole('heading', { name: '新对话' })).toBeVisible();
    const editor = page.getByRole('textbox', { name: '给 Agent 发消息' });
    const connectionPicker = composer.locator('.dashboard-agent-connection .ant-select').first();
    await connectionPicker.click();
    await page.getByRole('option', { name: 'Gemini CLI' }).click();
    await editor.fill('confirm before sending');
    await editor.press('Enter');
    const approval = page.getByRole('dialog', { name: '使用本机 CLI 权限？' });
    await expect(approval).toContainText('修改项目以外的文件');
    await approval.getByRole('button', { name: /取\s*消/u }).click();
    await expect(approval).toHaveCount(0);
    await expect(editor).toHaveValue('confirm before sending');
    expect(sends).toBe(0);
    await editor.fill('');
    await connectionPicker.click();
    await page.getByRole('option', { name: 'Codex', exact: true }).click();
    const branch = page.getByRole('combobox', { name: '切换分支' });
    await editor.fill('draft');
    await branch.click();
    await page.getByRole('option', { name: 'feature/chat' }).click();
    expect(runGitCommand(projectPath, ['branch', '--show-current'])).toBe('main');
    const switchButton = page.getByRole('dialog').getByRole('button', { name: '切换分支' });
    await switchButton.hover();
    await expect(page.getByRole('dialog').getByRole('button', { name: /取\s*消/ })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(runGitCommand(projectPath, ['branch', '--show-current'])).toBe('main');
    await branch.click();
    await page.getByRole('option', { name: 'feature/chat' }).click();
    await page.getByRole('dialog').getByRole('button', { name: '切换分支' }).click();
    await expect(page.locator('.dashboard-agent-branch')).toContainText('feature/chat');
    expect(runGitCommand(projectPath, ['branch', '--show-current'])).toBe('feature/chat');
    await expect(editor).toHaveValue('draft');
    await editor.fill('');
    const shadow = await composer.evaluate((el) => getComputedStyle(el).boxShadow);
    await editor.click();
    await expect(editor).toHaveCSS('outline-style', 'none');
    await expect(editor).toHaveCSS('box-shadow', 'none');
    await expect(composer).toHaveCSS('box-shadow', shadow);
    await page.screenshot({ path: testInfo.outputPath('empty-chat.png') });
    await editor.fill('拼音');
    await editor.dispatchEvent('compositionstart');
    await editor.press('Enter');
    await editor.dispatchEvent('compositionend');
    await editor.press('Shift+Enter');
    expect(sends).toBe(0);
    await editor.fill('测试多行输入\n'.repeat(12));
    await expect(editor).toHaveCSS('height', '175px');
    await editor.fill('');
    await expect(editor).toHaveCSS('height', '48px');
    const model = page.getByRole('combobox', { name: '模型', exact: true });
    await model.click();
    await expect(page.getByRole('option', { name: 'Pro', exact: true })).toBeVisible();
    await expect(page.locator('.dashboard-agent-model')).toHaveCSS('outline-style', 'none');
    await page.screenshot({
      path: testInfo.outputPath('model-options.png'),
      animations: 'disabled',
    });
    await page.getByRole('option', { name: 'Pro', exact: true }).click();
    await expect(page.locator('.dashboard-agent-model-menu:visible')).toHaveCount(0);
    const effort = page.getByRole('button', { name: '推理强度' });
    await expect(effort).toContainText('中');
    await effort.click();
    await page.getByRole('menuitem', { name: '高', exact: true }).click();
    await expect(effort).toContainText('高');
    const queriesBeforeReload = modelDirectories.length;
    await page.reload();
    await expect(modelPicker).toContainText('Pro');
    await expect(effort).toContainText('高');
    expect(modelDirectories).toHaveLength(queriesBeforeReload);
    expect(sends).toBe(0);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByRole('combobox', { name: '执行范围' })).toBeInViewport();
    await expect(page.getByRole('button', { name: '发送', exact: true })).toBeInViewport();
    await expect(page.locator('.dashboard-agent-model')).toContainText('Pro');
    expect(
      await page
        .locator('.dashboard-agent-model')
        .evaluate((el) =>
          Array.from(el.querySelectorAll('*')).every(
            (child) => child.clientWidth === 0 || child.scrollWidth <= child.clientWidth + 1,
          ),
        ),
    ).toBe(true);
    await expectAlignedComposer(composer);
    await page.mouse.move(0, 0);
    await composer.screenshot({ path: testInfo.outputPath('composer-read.png') });
    await page.screenshot({ path: testInfo.outputPath('empty-chat-narrow.png') });
    const scope = page.getByRole('combobox', { name: '执行范围' });
    await expect(composer.getByTitle('只读', { exact: true })).toBeVisible();
    await scope.click();
    await page.getByRole('option', { name: '工作区写入', exact: true }).click();
    await expect(page.locator('.dashboard-agent-model-menu:visible')).toHaveCount(0);
    await page.mouse.move(0, 0);
    await expect(composer.getByTitle('工作区写入', { exact: true })).toBeInViewport();
    await expectAlignedComposer(composer);
    await composer.screenshot({ path: testInfo.outputPath('composer-write.png') });
    await expect(page.getByRole('button', { name: '发送', exact: true })).toBeInViewport();
    await page.setViewportSize({ width: 1600, height: 950 });
    await page.getByRole('textbox', { name: '给 Agent 发消息' }).fill('查看当前项目配置。');
    await page.getByRole('button', { name: '发送', exact: true }).click();
    await expect(page.getByText('先读取项目', { exact: true })).toBeVisible();
    await expect(model).toBeDisabled();
    await expect(effort).toBeDisabled();
    await expect(branch).toBeDisabled();
    await expect(scope).toBeDisabled();
    await expect(composer.getByText('工作目录', { exact: true })).toHaveCount(0);
    await expect(composer.locator('.dashboard-agent-bound-directory')).toHaveCount(0);
    await expect(page.locator('.dashboard-agent-chat-meta span[title]')).toHaveAttribute(
      'title',
      projectPath,
    );
    await expect(page.locator('.dashboard-agent-user-message')).toHaveCSS('font-size', '16px');
    await expect(page.locator('.dashboard-agent-markdown')).toHaveCSS('font-size', '16px');
    const assistant = page.locator('.dashboard-agent-message.assistant');
    await assistant.hover();
    const copy = assistant.getByRole('button', { name: '复制消息' });
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: async (text: string) => {
            document.body.dataset.copied = text;
          },
        },
      });
    });
    await copy.click();
    await expect(page.locator('body')).toHaveAttribute('data-copied', /先读取项目/);
    await expect(assistant.getByRole('status')).toHaveText('消息已复制');
    const selectReply = () =>
      assistant.locator('.dashboard-agent-markdown p').evaluate((el) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        window.getSelection()!.removeAllRanges();
        window.getSelection()!.addRange(range);
      });
    await editor.fill('保留追问草稿');
    await page.reload();
    await expect(editor).toHaveValue('保留追问草稿');
    await page.getByRole('button', { name: '新建会话', exact: true }).click();
    await expect(editor).toHaveValue('');
    await editor.fill('新会话独立草稿');
    await page.getByRole('button', { name: '查看当前项目配置。', exact: true }).click();
    await expect(editor).toHaveValue('保留追问草稿');
    await editor.fill('已写的内容');
    await selectReply();
    const actions = page.getByRole('toolbar', { name: '划词操作' });
    await expect(actions).toBeInViewport();
    await page.screenshot({ path: testInfo.outputPath('selection.png'), animations: 'disabled' });
    await actions.getByRole('button', { name: '引用追问' }).click();
    await expect(editor).toBeFocused();
    await expect(editor).toHaveValue('已写的内容\n\n> 先读取项目\n\n');
    await editor.fill('');
    await selectReply();
    await actions.getByRole('button', { name: '要求修改' }).click();
    await expect(editor).toHaveValue('> 先读取项目\n\n请修改以上内容。');
    await editor.fill('');
    expect(sends).toBe(1);
    await expect(page.getByRole('textbox', { name: '给 Agent 发消息' })).toHaveCSS(
      'font-size',
      '16px',
    );
    const workflowControls = page
      .locator('.dashboard-agent-dock')
      .getByText(/关联工作流|切换工作流|解除关联|查看原提案|Dashboard native review/);
    await expect(workflowControls).toHaveCount(0);
    await expect(page.getByRole('combobox', { name: '选择工作流' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'approved', exact: true })).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath('reading.png') });
    continueOutput?.();
    await expect(page.getByText('先读取项目配置。', { exact: true })).toBeVisible();
    const tool = page.locator('summary').filter({ hasText: '读取文件' });
    await expect(tool).toHaveCount(1);
    await expect(tool.locator('..')).not.toHaveAttribute('open', '');
    await page.screenshot({ path: testInfo.outputPath('tool.png') });
    ask?.();
    const single = page.getByRole('group', { name: '选一个项目' });
    await expect(single).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('question.png') });
    await single.getByRole('radio', { name: '文档' }).check();
    await single.getByRole('button', { name: '提交答复' }).click();
    await expect(single).toBeHidden();
    const multi = page.getByRole('group', { name: '选择检查项' });
    const format = multi.getByRole('checkbox', { name: '格式' });
    await format.click();
    await expect(format).toBeChecked();
    const typecheck = multi.getByRole('checkbox', { name: '类型' });
    await typecheck.click();
    await expect(typecheck).toBeChecked();
    await multi.getByRole('button', { name: '提交答复' }).click();
    await expect(multi).toBeHidden();
    const text = page.getByRole('group', { name: '补充说明' });
    await text.getByRole('textbox', { name: '你的答复' }).fill('保留原文');
    await text.getByRole('button', { name: '提交答复' }).click();
    await expect(text).toBeHidden();
    await expect(page.getByRole('button', { name: '允许本次', exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByRole('button', { name: '允许本次', exact: true })).toBeVisible();
    await expect(modelPicker).toContainText('Pro');
    await expect(modelPicker.getByTitle('example-pro', { exact: true })).toBeVisible();
    expect(sends).toBe(1);
    expect(replies).toHaveLength(3);
    await expect(workflowControls).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath('permission.png') });
    await page.getByRole('button', { name: '设置', exact: true }).click();
    await expect(enabled).toHaveAttribute('aria-checked', 'true');
    await enabled.click();
    await expect(page.getByRole('button', { name: '完成后关闭' })).toBeVisible();
    await expect(enabled).toHaveAttribute('aria-checked', 'true');
    await page.getByRole('button', { name: '完成后关闭' }).click();
    await page.getByRole('button', { name: '完成', exact: true }).click();
    await expect(page.getByRole('dialog', { name: /Comet 设置/ })).toBeHidden();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect(page.getByRole('button', { name: '允许本次', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: '停止', exact: true })).toBeInViewport();
    await expectAlignedComposer(composer);
    await expect(workflowControls).toHaveCount(0);
    expect((await inspectNativeSdkRun(projectPath, runId, { readOnly: true })).run).toEqual(run);
    await composer.screenshot({ path: testInfo.outputPath('composer-active.png') });
    await page.screenshot({ path: testInfo.outputPath('permission-narrow.png') });
    const history = page.getByRole('button', { name: '打开会话列表' });
    await history.click();
    await page.getByRole('button', { name: '查看当前项目配置。', exact: true }).click();
    const transcript = page.getByLabel('会话记录');
    const latest = page.getByRole('button', { name: '回到最新消息' });
    const atBottom = () =>
      transcript.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop);
    await transcript.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    await expect(latest).toHaveCount(0);
    emitLongOutput?.();
    await expect(page.getByText('长对话内容', { exact: true }).first()).toBeAttached();
    await expect.poll(atBottom).toBeLessThan(2);
    await transcript.evaluate((el) => {
      el.scrollTop = 0;
    });
    await expect(latest).toBeVisible();
    emitBottomUpdate?.();
    await expect(page.getByText('最新流式消息')).toHaveCount(1);
    expect(await transcript.evaluate((el) => el.scrollTop)).toBe(0);
    await latest.click();
    await expect(latest).toHaveCount(0);
    expect(
      await transcript.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop),
    ).toBeLessThan(2);
    await page.getByRole('button', { name: '允许本次', exact: true }).click();
    await expect
      .poll(async () => (await (await request.get(base + API)).json()).enabled)
      .toBe(false);
    await page.setViewportSize({ width: 1280, height: 850 });
    await page.getByRole('button', { name: '设置', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Agent', exact: true }).click();
    await expect(enabled).toHaveAttribute('aria-checked', 'false');
    await enabled.click();
    await expect(enabled).toHaveAttribute('aria-checked', 'true');
    await page.getByRole('button', { name: '完成', exact: true }).click();
    await expect(page.getByText('先读取项目配置。', { exact: true })).toBeVisible();
    await expect(tool).toHaveCount(1);
    await expect(tool).toContainText('已完成');
    await tool.click();
    await expect(tool.locator('..').getByText('读取完毕')).toBeVisible();
    await page.reload();
    await expect(page.getByText('允许本次', { exact: true })).toBeVisible();
    expect(sends).toBe(1);
    expect(replies).toEqual([
      { requestId: 'single', answer: 'docs' },
      { requestId: 'multi', answer: ['format', 'typecheck'] },
      { requestId: 'text', answer: '保留原文' },
      { requestId: 'permission', answer: 'once' },
    ]);
    for (const history of [
      '选一个项目',
      '文档',
      '选择检查项',
      '格式、类型',
      '补充说明',
      '保留原文',
    ]) {
      await expect(page.getByText(history, { exact: true })).toBeVisible();
    }
    expect(
      await page
        .locator('.dashboard-agent-chat')
        .evaluate((el) => el.scrollWidth <= el.clientWidth),
    ).toBe(true);
    await expect(scope).toBeEnabled();
    await expect(composer.getByTitle('工作区写入', { exact: true })).toBeVisible();
    await scope.click();
    await expect(page.getByRole('option', { name: '只读', exact: true })).toBeInViewport();
    await page.screenshot({
      path: testInfo.outputPath('chat-permissions.png'),
      animations: 'disabled',
    });
    await page.getByRole('option', { name: '只读', exact: true }).click();
    await editor.fill('我当前项目有哪些comet change');
    await page.getByRole('button', { name: '发送', exact: true }).click();
    await expect(page.getByText('只读检查完毕', { exact: true })).toBeVisible();
    expect(sends).toBe(2);
    await expect(page.getByText('正在核对变更', { exact: true })).toBeVisible();
    const activityGroup = page.locator('.dashboard-agent-tool').filter({ hasText: '工具活动 · 3' });
    await expect(activityGroup).toHaveCount(1);
    await expect(page.locator('.dashboard-agent-tool')).toHaveCount(2);
    await expect(activityGroup.locator('.dashboard-agent-tool-entry')).toHaveCount(3);
    await expect(activityGroup.getByText('git status --short')).toBeHidden();
    await activityGroup.screenshot({ path: testInfo.outputPath('activity-closed.png') });
    await activityGroup.locator('summary').click();
    await expect(activityGroup.getByText('平台未返回执行详情')).toBeVisible();
    await expect(activityGroup.getByText('git status --short')).toBeVisible();
    await expect(activityGroup.getByText('sandbox unavailable')).toBeVisible();
    await expect(activityGroup.getByText('退出码 1')).toBeVisible();
    await activityGroup.screenshot({ path: testInfo.outputPath('activity-open.png') });
    await activityGroup.getByRole('button', { name: '查看项目变更' }).click();
    const drawer = page.getByRole('dialog', { name: '查看项目变更' });
    await expect(drawer.getByText('dashboard-native-review', { exact: true })).toBeVisible();
    await drawer.screenshot({
      path: testInfo.outputPath('activity-changes.png'),
      animations: 'disabled',
    });
    await page.keyboard.press('Escape');
    await expect(drawer).toBeHidden();
    await activityGroup.locator('summary').click();
    await expect(activityGroup.getByText('git status --short')).toBeHidden();
    const sessionList = page.getByRole('complementary', { name: '会话列表' });
    await sessionList.getByRole('button', { name: '新建会话', exact: true }).click();
    await expect(page.getByRole('heading', { name: '新对话' })).toBeVisible();
    await expect(modelPicker).toContainText('Pro');
    await sessionList.getByRole('button', { name: '查看当前项目配置。', exact: true }).click();
    await expect(page.getByText('只读检查完毕', { exact: true })).toBeVisible();
    await model.click();
    await page.getByRole('option', { name: '沿用 CLI 配置', exact: true }).click();
    await page.reload();
    await expect(modelPicker).toHaveText('模型');
    await expect(activityGroup).toHaveCount(1);
    await expect(activityGroup.getByText('git status --short')).toBeHidden();
    expect(sends).toBe(2);
    const divider = sessionList.getByRole('separator', { name: '调整会话列表宽度' });
    const baseWidth = (await sessionList.boundingBox())!.width;
    const dragBy = async (dx: number) => {
      const rect = (await divider.boundingBox())!;
      await page.mouse.move(rect.x + rect.width / 2, rect.y + 180);
      await page.mouse.down();
      await page.mouse.move(rect.x + rect.width / 2 + dx, rect.y + 180, { steps: 6 });
      await page.mouse.up();
    };
    const listWidth = async () => (await sessionList.boundingBox())!.width;
    await dragBy(96);
    await expect.poll(listWidth).toBe(baseWidth + 96);
    await page.reload();
    await expect(divider).toBeVisible();
    await expect.poll(listWidth).toBe(baseWidth + 96);
    await dragBy(-58);
    await expect.poll(listWidth).toBe(baseWidth + 38);
    await divider.press('ArrowRight');
    await expect.poll(listWidth).toBe(baseWidth + 48);
    await divider.press('End');
    await expect.poll(listWidth).toBe(480);
    await divider.dblclick();
    await expect.poll(listWidth).toBe(baseWidth);
    await expect(activityGroup).toHaveCount(1);
    expect(sends).toBe(2);
    const historyActions = sessionList.getByRole('button', {
      name: '会话操作：查看当前项目配置。',
    });
    await historyActions.click();
    await expect(page.getByRole('menuitem', { name: '归档会话' })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: '归档会话' })).toBeInViewport();
    await page.screenshot({ path: testInfo.outputPath('session-actions.png') });
    await page.getByRole('menuitem', { name: '归档会话' }).click();
    await expect(page.getByRole('heading', { name: '新对话' })).toBeVisible();
    await expect(historyActions).toHaveCount(0);
    await page.reload();
    const archived = sessionList.getByRole('button', { name: /已归档/ });
    await archived.click();
    await sessionList.getByRole('button', { name: '查看当前项目配置。', exact: true }).click();
    await expect(page.getByText('只读检查完毕', { exact: true })).toBeVisible();
    await expect(composer).toHaveCount(0);
    await page.getByRole('button', { name: '恢复会话', exact: true }).click();
    await expect(composer).toBeVisible();
    await expect(archived).toHaveCount(0);
    await expect(activityGroup).toHaveCount(1);
    await historyActions.click();
    await page.getByRole('menuitem', { name: '删除会话' }).click();
    const confirmation = page.getByRole('dialog', { name: '删除会话？' });
    await expect(confirmation).toContainText('项目文件和平台端的会话不受影响');
    await confirmation.getByRole('button', { name: /取\s*消/u }).click();
    await expect(confirmation).toBeHidden();
    await expect(historyActions).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    await history.click();
    await expect(divider).toBeHidden();
    const mobileHistory = page.getByRole('dialog', { name: '会话列表' });
    await mobileHistory.getByRole('button', { name: '会话操作：查看当前项目配置。' }).click();
    await page.getByRole('menuitem', { name: '删除会话' }).click();
    await expect(confirmation).toBeInViewport();
    await expect(mobileHistory).toBeHidden();
    await page.screenshot({ path: testInfo.outputPath('session-delete-mobile.png') });
    await confirmation.getByRole('button', { name: '删除会话' }).click();
    await expect(confirmation).toBeHidden();
    await expect(mobileHistory).toBeHidden();
    await page.setViewportSize({ width: 1600, height: 950 });
    await page.reload();
    await expect(sessionList.getByText('暂无会话')).toBeVisible();
    await expect(page.getByRole('heading', { name: '新对话' })).toBeVisible();
    expect(sends).toBe(2);
    connectionAvailable = false;
    await page.getByRole('button', { name: '立即刷新' }).click();
    await page
      .getByRole('complementary', { name: '会话列表' })
      .getByRole('button', { name: '新建会话', exact: true })
      .click();
    await page.getByRole('button', { name: '设置连接', exact: true }).click();
    await expect(page.getByText('暂无可用连接', { exact: true })).toBeVisible();
    expect(uncaught).toEqual([]);
  } finally {
    continueOutput?.();
    ask?.();
    finish?.();
    await page.close();
    await server.close();
    os.homedir = homedir;
    if (dataDir === undefined) delete process.env.COMET_DATA_DIR;
    else process.env.COMET_DATA_DIR = dataDir;
    await rm(root, { recursive: true, force: true });
  }
});

test('Agent and user bubbles wrap identical text at the same width', async ({ page }, testInfo) => {
  await page.goto('/?demo');
  await page.getByRole('menuitem', { name: '聊天', exact: true }).click();
  const input = page.getByRole('textbox', { name: '给 Agent 发消息' });
  const user = page.locator('.dashboard-agent-message.user .dashboard-agent-message-body').last();
  const agent = page
    .locator('.dashboard-agent-message.assistant .dashboard-agent-message-body')
    .last();
  await input.fill('示例');
  await input.press('Enter');
  await expect(agent).toContainText('这是演示回复');
  const text = await agent.innerText();
  await input.fill(text);
  await input.press('Enter');
  await expect(page.locator('.dashboard-agent-message.assistant')).toHaveCount(2);
  await expect(user).toHaveText(text);
  await expect(agent).toHaveText(text);
  // Stress the width cap with identical long content even on Linux without CJK fonts.
  for (const bubble of [user, agent]) {
    await bubble.evaluate((element, value) => {
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      let node;
      while ((node = walker.nextNode())) {
        if (node.textContent === value) {
          node.textContent = value.repeat(4);
          return;
        }
      }
      throw new Error('Missing chat message text');
    }, text);
  }
  for (const [width, fraction] of [
    [1440, 0.68],
    [390, 0.88],
  ]) {
    await page.setViewportSize({ width, height: 900 });
    const reading = page.locator('.dashboard-agent-reading');
    await expect
      .poll(async () => {
        const available = await reading.evaluate((el) => el.clientWidth);
        const expected = Math.round(available * fraction);
        const sizes = await Promise.all(
          [user, agent].map((locator) =>
            locator.evaluate((el) => [el.offsetWidth, el.offsetHeight]),
          ),
        );
        return (
          sizes[0][0] === expected &&
          sizes[0][1] > 50 &&
          sizes[1][0] === expected &&
          sizes[0][1] === sizes[1][1]
        );
      })
      .toBe(true);
    await page.screenshot({ path: testInfo.outputPath('matching-bubbles-' + width + '.png') });
  }
});

test('Agent demo exposes chat and settings without making Dashboard API requests', async ({
  page,
}, testInfo) => {
  const requests: string[] = [];
  await page.route('**/api/dashboard/**', (route) => {
    requests.push(route.request().url());
    return route.abort();
  });
  await page.setViewportSize({ width: 1444, height: 901 });
  await page.goto('/?demo');
  const chat = page.getByRole('menuitem', { name: '聊天', exact: true });
  const settings = page.getByRole('button', { name: '设置', exact: true });
  await expect(chat).toBeVisible();
  await settings.click();
  await page.getByRole('menuitem', { name: 'Agent', exact: true }).click();
  const enabled = page.getByRole('switch', { name: '启用 Agent' });
  await expect(enabled).toBeChecked();
  await enabled.click();
  await expect(chat).toHaveCount(0);
  await enabled.click();
  await expect(chat).toHaveCount(1);
  const platform = page.getByRole('combobox', { name: '平台目录' });
  await platform.click();
  await expect(page.locator('.ant-select-dropdown:visible img')).toHaveCount(39);
  await platform.fill('Oh My Pi');
  await page.getByRole('option', { name: 'Oh My Pi', exact: true }).click();
  await page.getByRole('button', { name: '检查连接' }).click();
  const details = page.locator('.dashboard-agent-platform-details');
  await expect(details).toContainText('已连接');
  for (const label of ['图片附件', '查询模型', '会话设置', '权限审批', '状态未知'])
    await expect(details).toContainText(label);
  await page.screenshot({ path: testInfo.outputPath('agent-demo-settings.png') });
  await page.getByRole('button', { name: '完成', exact: true }).click();
  await chat.click();
  await page.getByRole('button', { name: '总结当前项目的变更', exact: true }).click();
  const transcript = page.locator('.dashboard-agent-transcript');
  await expect(transcript).toContainText('4 个活跃变更');
  await page.locator('.dashboard-agent-tool summary').click();
  await expect(page.getByText('comet dashboard --json', { exact: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('agent-demo-chat.png') });
  const input = page.getByRole('textbox', { name: '给 Agent 发消息' });
  await input.fill('@auth');
  await page.getByRole('button', { name: 'src/auth.ts', exact: true }).click();
  await expect(input).toHaveValue('@src/auth.ts ');
  await input.fill('示例追问');
  await input.press('Enter');
  await expect(transcript).toContainText('这是演示回复');
  await page.getByRole('button', { name: '新建会话' }).click();
  await expect(page.locator('.dashboard-agent-start')).toBeVisible();
  await input.fill('示例新会话');
  await input.press('Enter');
  await expect(transcript).toContainText('这是演示回复');
  await expect(page.getByRole('heading', { name: '示例新会话' })).toBeVisible();
  await page.reload();
  await expect(page.locator('.dashboard-agent-start')).toBeVisible();
  await page.getByRole('menuitem', { name: 'Classic 工作流' }).click();
  await expect(transcript).toHaveCount(0);
  await page.reload();
  await chat.click();
  await expect(page.locator('.dashboard-agent-session-row')).toHaveCount(2);
  await page.getByRole('button', { name: '会话操作：认证限流还差哪些测试？' }).click();
  await page.getByRole('menuitem', { name: '置顶' }).click();
  await expect(page.locator('.dashboard-agent-session-row').first()).toContainText(
    '认证限流还差哪些测试？',
  );
  expect(requests).toEqual([]);
});

test('Agent confirms access, steers and queues, renders code, and keeps attachments on edits', async ({
  page,
  request,
}, testInfo) => {
  test.setTimeout(75000);
  const root = await mkdtemp(path.join(os.tmpdir(), 'comet-agent-chat-test-'));
  const projectPath = path.join(root, 'project');
  const home = os.homedir;
  const data = process.env.COMET_DATA_DIR;
  os.homedir = () => path.join(root, 'home');
  process.env.COMET_DATA_DIR = path.join(root, 'runtime');
  await mkdir(projectPath);
  await writeProjectConfig(projectPath, defaultProjectConfig('docs'));
  const fixture = {
    ...connection,
    supportsImages: true,
    executionScopes: [
      'on-request',
      'auto-review',
      'full-access',
      'read-only',
      'workspace-write',
    ] as const,
  };
  const sent: string[] = [];
  const instructions: string[] = [];
  const finish = Promise.withResolvers<void>();
  const transport: AgentTransport = {
    ...fixture,
    async steer(_, text) {
      instructions.push(text);
    },
    async send(ctx, text, emit) {
      sent.push(text);
      expect(ctx.binding.executionScope).toBe('full-access');
      emit({ type: 'references', platformSessionId: 'fixture' });
      emit({ type: 'usage', contextTokens: 512, contextWindow: 1024, totalTokens: 3200 });
      emit({
        type: 'turn-diff',
        diff: '+++ b/feature.ts\n+export const value = 1;',
        truncated: false,
      });
      if (sent.length === 1) {
        expect(ctx.images?.[0]).toMatch(/^data:image\/png/);
        await finish.promise;
      }
      emit({
        type: 'message',
        messageId: 'code',
        text: '~~~js\nconst x = 42;\n~~~\n\n[Docs](https://example.org/help) [X](javascript:alert) <script>no()</script>',
      });
      emit({ type: 'terminal', status: sent.length === 3 ? 'failed' : 'completed' });
    },
  };
  const server = await startDashboardServer({
    projectPath,
    port: 0,
    pluginHost: createDefaultDashboardPluginHostFactory({ homeDirectory: os.homedir() }),
    webRoot: path.resolve('dist/domains/dashboard/web'),
    agent: {
      dataDir: path.join(root, 'agent'),
      connections: { list: () => [fixture], resolveTransport: () => transport },
    },
  });
  try {
    const base = 'http://127.0.0.1:' + server.port;
    expect((await request.post(base + API, { data: { enabled: true } })).ok()).toBe(true);
    await page.setViewportSize({ width: 1444, height: 901 });
    await page.goto(base);
    await page.getByRole('menuitem', { name: '聊天', exact: true }).click();
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const input = page.getByRole('textbox', { name: '给 Agent 发消息' });
    await input.fill('检查文件');
    const picker = page.locator('.agent-input-line input[type=file]');
    await picker.setInputFiles({
      name: 'private.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('never-send'),
    });
    const remove = button('移除 private.txt');
    await expect(remove).toBeVisible();
    await page.evaluate(() => {
      const read = File.prototype.arrayBuffer;
      File.prototype.arrayBuffer = async function () {
        File.prototype.arrayBuffer = read;
        await new Promise<void>((resolve) =>
          document.addEventListener('finish-read', () => resolve(), { once: true }),
        );
        return read.call(this);
      };
    });
    await picker.setInputFiles({
      name: 'test.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('sample-data'),
    });
    await remove.click();
    await page.evaluate(() => document.dispatchEvent(new Event('finish-read')));
    await expect(page.getByText('test.txt', { exact: true })).toBeVisible();
    await expect(remove).toHaveCount(0);
    await input.evaluate(async (el) => {
      const dt = new DataTransfer();
      const canvas = document.createElement('canvas');
      const png = await new Promise<Blob>((resolve) => canvas.toBlob((blob) => resolve(blob!)));
      dt.items.add(new File([png], 'shot.png', { type: 'image/png' }));
      el.dispatchEvent(
        new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }),
      );
    });
    await expect(page.getByText('shot.png', { exact: true })).toBeVisible();
    const permissions = page.getByRole('combobox', { name: '执行范围' });
    await permissions.click();
    await page.getByRole('option', { name: /^请求批准/ }).click();
    await permissions.click();
    await page.getByRole('option', { name: '帮我批准' }).click();
    await input.press('Enter');
    await expect(page.getByRole('dialog')).toContainText('代你审核');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(sent).toEqual([]);
    await permissions.click();
    await page.getByRole('option', { name: '完全访问' }).click();
    for (const width of [1444, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await permissions.click();
      const popup = page.locator('.agent-scope-menu:visible');
      await expect(popup.getByRole('option')).toHaveCount(3);
      await expect(popup.getByRole('option', { selected: true })).toContainText('完全访问权限');
      await expect(popup.locator('.agent-full-option small')).toHaveCSS(
        'color',
        'rgb(194, 65, 12)',
      );
      await expect(popup.getByRole('link', { name: '了解更多' })).toBeVisible();
      await expect(popup).not.toHaveClass(/ant-slide-/);
      await expect(popup).toHaveCSS('background-color', 'rgb(255, 255, 255)');
      await expect(page.locator('.agent-scope-full .ant-select-content')).toHaveCSS('opacity', '1');
      await expect(popup.locator('.agent-full-option .anticon-check')).toHaveCSS(
        'color',
        'rgb(194, 65, 12)',
      );
      await expect(popup).toBeInViewport({ ratio: 1 });
      await page.screenshot({
        path: testInfo.outputPath('approvals-' + width + '.png'),
        animations: 'disabled',
      });
      await page.keyboard.press('Escape');
      await expect(popup).toHaveCount(0);
    }
    await page.setViewportSize({ width: 1444, height: 901 });
    await input.press('Enter');
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('沙箱外');
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    expect(sent).toEqual([]);
    await input.press('Enter');
    await button('确认发送').click();
    await expect(page.locator('.dashboard-agent-message.user img')).toHaveCount(1);
    expect(sent[0]).toContain('sample-data');
    expect(sent[0]).not.toContain('never-send');
    await input.fill('当前补充');
    const steered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    await page.route(
      '**/steer',
      async (route) => {
        const response = await route.fetch();
        steered.resolve();
        await release.promise;
        await route.fulfill({ response });
      },
      { times: 1 },
    );
    await button('追加到当前轮次').click();
    await steered.promise;
    await button('新建会话').click();
    await button('检查文件').click();
    await expect(input).toHaveValue('当前补充');
    await input.fill('后续草稿');
    release.resolve();
    await expect(button('追加到当前轮次')).toBeEnabled();
    await page.reload();
    await expect(input).toHaveValue('后续草稿');
    await input.fill('');
    await expect(input).toHaveValue('');
    expect(instructions).toEqual(['当前补充']);
    for (const text of ['跟进一', '跟进二', '暂停项', '去掉']) {
      await input.fill(text);
      await input.press('Enter');
    }
    await button('移除 去掉').click();
    expect(sent.length).toBe(1);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: testInfo.outputPath('queue-mobile.png') });
    const queuedReply = Promise.withResolvers<void>();
    const showReceipt = Promise.withResolvers<void>();
    await page.route('**/agent/send', async (route) => {
      if (route.request().postDataJSON().text !== '跟进二') return route.continue();
      const response = await route.fetch();
      queuedReply.resolve();
      await showReceipt.promise;
      await route.fulfill({ response });
    });
    finish.resolve();
    await queuedReply.promise;
    await page.setViewportSize({ width: 1444, height: 901 });
    await button('新建会话').click();
    await button('检查文件').click();
    await expect(button('移除 跟进二')).toBeVisible();
    await input.fill('保留新草稿');
    await button('编辑消息 跟进二').click();
    await dialog.getByRole('textbox').fill('修订跟进二');
    showReceipt.resolve();
    await expect(page.locator('.agent-queue [aria-label="移除 跟进二"]')).toHaveCount(0);
    await dialog.getByRole('button', { name: /保\s*存/ }).click();
    await expect(button('移除 跟进二')).toHaveCount(0);
    await button('移除 修订跟进二').click();
    await expect(input).toHaveValue('保留新草稿');
    await input.fill('');
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.locator('.dashboard-agent-status')).toHaveText('失败');
    expect(sent.slice(1)).toEqual(['跟进一', '跟进二']);
    await expect(page.locator('.agent-usage')).toContainText('50%');
    await expect(page.locator('.agent-queue')).toContainText('队列已暂停');
    await button('编辑消息 暂停项').click();
    await dialog.getByRole('textbox').fill('修改暂停项');
    await dialog.getByRole('button', { name: /保\s*存/ }).click();
    await button('移除 修改暂停项').click();
    await expect(page.locator('.agent-steering-label')).toHaveText('已追加到本轮');
    await page.locator('.agent-turn-diff summary').last().click();
    await expect(page.locator('.agent-turn-diff pre').last()).toContainText('feature.ts');
    await page.getByRole('button', { name: /重\s*试/ }).click();
    await expect(dialog.getByRole('textbox')).toHaveValue('跟进二');
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    const answer = page.locator('.dashboard-agent-message.assistant').first();
    await expect(answer.locator('a')).toHaveCount(1);
    await expect(answer.locator('script')).toHaveCount(0);
    await expect(answer.locator('.hljs-keyword')).toHaveText('const');
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await button('复制代码').first().click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('const x = 42;');
    await page.screenshot({ path: testInfo.outputPath('code-mobile.png') });
    await page.setViewportSize({ width: 1444, height: 901 });
    await page.locator('.dashboard-agent-message.user').first().hover();
    await button('编辑消息').first().click();
    await dialog.getByRole('textbox').fill('修改后的问题');
    await button('确认发送').click();
    await expect(page.locator('.dashboard-agent-user-message').last()).toHaveText('修改后的问题');
    expect(sent[3]).toContain('sample-data');
    await page.locator('.dashboard-agent-message.assistant').last().hover();
    await button('重新生成').last().click();
    await button('确认发送').click();
    await expect.poll(() => sent.length).toBe(5);
    expect(sent[4]).toBe(sent[3]);
    await button('会话操作：检查文件').click();
    await page.getByRole('menuitem', { name: '重命名会话' }).click();
    await dialog.getByRole('textbox').fill('回归测试');
    await dialog.getByRole('button', { name: /保\s*存/ }).click();
    await button('会话操作：回归测试').click();
    await page.getByRole('menuitem', { name: '置顶' }).click();
    await expect(page.locator('.dashboard-agent-session-group').first()).toContainText('置顶');
    const search = page.getByRole('textbox', { name: '搜索会话标题' });
    await search.fill('不会匹配');
    await expect(button('回归测试')).toHaveCount(0);
    await search.fill('回归');
    await expect(button('回归测试')).toBeVisible();
    await page.reload();
    await expect(page.locator('.dashboard-agent-session-group').first()).toContainText('置顶');
    await expect(input).toHaveValue('');
    await expect(page.locator('.dashboard-agent-message.user img')).toHaveCount(3);
    expect(sent.length).toBe(5);
    await button('聊天工具').click();
    await page.getByRole('menuitem', { name: '搜索消息' }).click();
    await dialog.getByRole('searchbox').fill('当前补充');
    await dialog.getByRole('searchbox').press('Enter');
    await dialog.getByRole('button', { name: /当前补充/ }).click();
    await expect(page.locator('.agent-steering-label')).toBeInViewport();
    await button('聊天工具').click();
    const download = page.waitForEvent('download');
    await page.getByRole('menuitem', { name: '导出对话' }).click();
    expect((await download).suggestedFilename()).toBe('回归测试.md');
    await button('聊天工具').click();
    await page.getByRole('menuitem', { name: '分支对话' }).click();
    await dialog.getByRole('button', { name: '新建会话' }).click();
    await expect(input).toHaveValue(/当前补充/);
    await expect(page.locator('.dashboard-agent-composer')).not.toContainText('完全访问');
    await expect(page.locator('.agent-files')).toHaveCount(0);
    expect(sent.length).toBe(5);
  } finally {
    finish.resolve();
    await page.close();
    await server.close();
    os.homedir = home;
    if (data === undefined) delete process.env.COMET_DATA_DIR;
    else process.env.COMET_DATA_DIR = data;
    await rm(root, { recursive: true, force: true });
  }
});

test('Agent timeline keeps native plans, permissions, files and commands across reloads', async ({
  page,
  request,
}, testInfo) => {
  test.setTimeout(75000);
  const root = await mkdtemp(path.join(os.tmpdir(), 'comet-agent-chat-test-'));
  const projectPath = path.join(root, 'project');
  const home = os.homedir;
  const data = process.env.COMET_DATA_DIR;
  os.homedir = () => path.join(root, 'home');
  process.env.COMET_DATA_DIR = path.join(root, 'runtime');
  await mkdir(projectPath);
  await writeProjectConfig(projectPath, defaultProjectConfig('docs'));
  const fixture = {
    ...connection,
    platformId: 'gemini',
    adapterId: 'gemini-acp',
    label: 'Gemini',
    executionScopes: ['read-only'] as const,
  };
  const replies: unknown[] = [];
  const answer = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<void>();
  const transport: AgentTransport = {
    ...fixture,
    async reply(_, id, value) {
      replies.push([id, value]);
      answer.resolve();
    },
    async send(_, text, emit) {
      emit({ type: 'references', platformSessionId: 'native' });
      if (text === 'interrupt') return;
      if (text.startsWith('follow-up')) {
        emit({ type: 'message', messageId: 'a', text: 'confirmed ' + text });
        emit({ type: 'terminal', status: 'completed' });
        return;
      }
      emit({
        type: 'commands',
        commands: [{ name: 'review', description: '检查本次变更', hint: 'path' }],
      });
      emit({ type: 'usage', contextTokens: 19900, contextWindow: 20000 });
      emit({ type: 'context-compacted' });
      emit({ type: 'usage', contextTokens: 5000, contextWindow: 20000 });
      emit({
        type: 'plan',
        entries: [
          { content: '读取配置', status: 'completed' },
          { content: '修改主题颜色', status: 'in_progress' },
        ],
      });
      emit({ type: 'message', messageId: 'a', text: '我已找到主题配置，准备更新按钮颜色。' });
      emit({
        type: 'tool',
        toolId: 'edit',
        title: '修改主题',
        status: 'running',
        pending: true,
        locations: [{ path: 'src/theme.ts', line: 8 }],
        input: '{"color":"orange"}',
      });
      emit({
        type: 'interaction',
        request: {
          id: 'p',
          kind: 'permission',
          input: 'single-select',
          prompt: '允许修改主题颜色？',
          options: [
            { id: 'always', label: '一直允许', persistent: true },
            { id: 'once', label: '允许本次' },
            { id: 'deny', label: '拒绝' },
          ],
        },
      });
      await answer.promise;
      emit({
        type: 'tool',
        toolId: 'edit',
        status: 'completed',
        pending: false,
        output: 'Updated theme',
        changes: [{ path: 'src/theme.ts', oldText: 'color: blue', newText: 'color: orange' }],
      });
      emit({
        type: 'resource',
        resource: { name: 'theme.txt', mimeType: 'text/plain', text: 'Updated color: orange' },
      });
      emit({
        type: 'resource',
        resource: {
          name: 'preview.png',
          image:
            'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
        },
      });
      await finish.promise;
      emit({
        type: 'plan',
        entries: [
          { content: '读取配置', status: 'completed' },
          { content: '修改主题颜色', status: 'completed' },
        ],
      });
      emit({ type: 'message', messageId: 'a', text: '按钮颜色已更新。' });
      emit({ type: 'terminal', status: 'completed' });
    },
  };
  const server = await startDashboardServer({
    projectPath,
    port: 0,
    pluginHost: createDefaultDashboardPluginHostFactory({ homeDirectory: os.homedir() }),
    webRoot: path.resolve('dist/domains/dashboard/web'),
    agent: {
      dataDir: path.join(root, 'agent'),
      connections: { list: () => [fixture], resolveTransport: () => transport },
    },
  });
  try {
    const base = 'http://127.0.0.1:' + server.port;
    expect((await request.post(base + API, { data: { enabled: true } })).ok()).toBe(true);
    await page.setViewportSize({ width: 1444, height: 901 });
    await page.goto(base);
    await page.getByRole('menuitem', { name: '聊天', exact: true }).click();
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const input = page.getByRole('textbox', { name: '给 Agent 发消息' });

    const sent: string[] = [];
    const queries: string[] = [];
    page.on('request', (r) => {
      if (r.url().endsWith('/agent/send')) sent.push(r.postDataJSON().text);
      if (r.url().endsWith('/agent/query')) queries.push(r.postDataJSON().query);
    });
    await input.fill('/');
    const local = page.locator('.agent-commands');
    await expect(local.getByRole('button')).toHaveCount(6);
    await page.screenshot({ path: testInfo.outputPath('comet-commands.png') });
    await input.press('ArrowDown');
    await input.press('Enter');
    const result = page.locator('.agent-query-output');
    await expect(result).toContainText(projectPath, { timeout: 10000 });
    await page.getByRole('dialog').getByRole('button', { name: '刷新' }).click();
    await expect.poll(() => queries.length).toBe(2);
    await expect(result).toContainText(projectPath);
    await page.screenshot({ path: testInfo.outputPath('comet-status.png') });
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(sent).toEqual([]);
    await expect(input).toHaveValue('');
    const start = page.waitForResponse(
      (response) => response.url().endsWith('/agent/send') && response.status() === 202,
    );
    await input.fill('把主题里的按钮颜色改成橙色');
    await input.press('Enter');
    await expect(page.locator('.agent-task-plan')).toContainText('1/2');
    await button('一直允许').click();
    await expect(page.getByRole('dialog')).toContainText('一直允许');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(replies).toEqual([]);
    await button('允许本次').click();
    const live = page.locator('.agent-task-plan.live');
    await expect(live).toContainText('1/2');
    const surfaces = await page
      .locator('.dashboard-agent-message-body')
      .evaluateAll((nodes) => nodes.map((el) => getComputedStyle(el).backgroundColor));
    expect(surfaces).toHaveLength(2);
    expect(surfaces[1]).not.toBe('rgba(0, 0, 0, 0)');
    expect(surfaces[1]).not.toBe(surfaces[0]);
    const reply = page.locator('.dashboard-agent-message.assistant .dashboard-agent-message-body');
    await expect(reply).toHaveCSS('background-color', 'rgb(242, 243, 244)');
    await expect(reply.locator('p')).toHaveCSS('color', 'rgb(26, 28, 31)');
    await expect(reply).toHaveCSS('border-radius', '24px');
    await expect(reply).toHaveCSS('border-top-width', '0px');
    const prompt = page.locator('.dashboard-agent-message.user .dashboard-agent-message-body');
    await expect(reply).toHaveCSS(
      'height',
      await prompt.evaluate((el) => getComputedStyle(el).height),
    );
    await expect(reply).toHaveCSS('padding', '10px 16px');
    await expect(page.locator('.dashboard-agent-thinking-bubble')).toHaveCSS(
      'background-color',
      surfaces[1],
    );
    const logo = page.locator('.dashboard-agent-connection .dashboard-agent-platform-label img');
    await expect(logo).toBeVisible();
    const gemini = await logo.evaluate(
      async (el) =>
        new DOMParser()
          .parseFromString(
            await (await fetch((el as HTMLImageElement).src)).text(),
            'image/svg+xml',
          )
          .querySelector('title')?.textContent,
    );
    expect(gemini).toBe('Gemini');
    expect(replies).toEqual([['p', 'once']]);
    await expect(page.locator('.agent-usage')).toContainText('25%');
    await expect(page.locator('.agent-usage')).toHaveAccessibleName(/剩余 15,?000/);
    await expect(page.getByText('平台已压缩上下文')).toHaveCount(1);
    await page.locator('.dashboard-agent-tool > summary').first().click();
    await expect(page.getByText('Updated theme')).toBeVisible();
    await page.locator('.agent-resource summary').click();
    await expect(page.getByText('Updated color: orange')).toBeVisible();
    await expect(page.getByAltText('preview.png')).toBeVisible();
    await page.locator('.dashboard-agent-tool > summary').first().click();
    await page.screenshot({ path: testInfo.outputPath('mvp-desktop.png') });
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.locator('.dashboard-agent-composer')).toBeVisible();
    expect(
      await page
        .locator('.dashboard-agent-reading')
        .evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1);
    await page.screenshot({ path: testInfo.outputPath('mvp-mobile.png') });
    await input.fill('/comet native status');
    await input.press('Enter');
    await expect(result).toContainText('Native', { timeout: 10000 });
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(live).toBeVisible();
    await expect(page.locator('.agent-queue')).toHaveCount(0);
    expect(queries).toEqual(['status', 'status', 'native']);
    expect(sent).toHaveLength(1);
    finish.resolve();
    await expect(page.getByText('按钮颜色已更新。')).toBeVisible();
    await page.reload();
    await expect(page.locator('.agent-task-plan')).toContainText('2/2');
    await expect(page.locator('.dashboard-agent-message.assistant')).toHaveCount(2);
    await page.locator('.agent-turn-diff > summary').click();
    await page.locator('.agent-turn-diff details summary').click();
    await expect(page.locator('.agent-turn-diff .removed')).toHaveText('-color: blue');
    await expect(page.locator('.agent-turn-diff .added')).toHaveText('+color: orange');
    await input.fill('/');
    await expect(local).toContainText('/review');
    await expect(local).toContainText('/comet status');
    await page.screenshot({ path: testInfo.outputPath('comet-commands-mobile.png') });
    await input.fill('/comet classic');
    await local.getByRole('button', { name: /classic state current/ }).click();
    await expect(result).toContainText(/no current change|未选择/i, { timeout: 10000 });
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(sent).toHaveLength(1);
    await input.fill('/rev');
    await page.getByRole('button', { name: /review.*检查本次变更/ }).click();
    await expect(input).toHaveValue('/review ');
    await input.fill('');
    const initial = await start;
    const { sessionId } = await initial.json();
    for (let i = 1; i <= 21; i++) {
      const res = await request.post(initial.url(), {
        data: { sessionId, submissionId: 'older-' + i, text: 'follow-up ' + i },
      });
      expect(res.status()).toBe(202);
    }
    await page.reload();
    await expect(page.locator('.dashboard-agent-message.user')).toHaveCount(20);
    await expect(page.locator('.agent-history-more')).toHaveCount(1);
    await page.setViewportSize({ width: 1444, height: 901 });
    const earlier = Promise.withResolvers<void>();
    const complete = Promise.withResolvers<void>();
    await page.route(
      '**/history?before=*',
      async (route) => {
        const response = await route.fetch();
        earlier.resolve();
        await complete.promise;
        await route.fulfill({ response });
      },
      { times: 1 },
    );
    await page.locator('.agent-history-more').click();
    await earlier.promise;
    await button('新建会话').click();
    await button('把主题里的按钮颜色改成橙色').click();
    await expect(page.locator('.dashboard-agent-message.user')).toHaveCount(20);
    complete.resolve();
    await expect(page.locator('.agent-history-more')).not.toHaveClass(/ant-btn-loading/);
    await expect(page.locator('.agent-history-more')).toHaveCount(1);
    await expect(page.locator('.dashboard-agent-message.user')).toHaveCount(20);
    await page.setViewportSize({ width: 390, height: 844 });
    await input.fill('/rev');
    await expect(page.getByRole('button', { name: /review.*检查本次变更/ })).toBeVisible();
    await input.fill('');
    await button('聊天工具').click();
    await page.getByRole('menuitem', { name: '搜索消息' }).click();
    const search = page.getByRole('searchbox');
    await search.fill('我已找到主题配置');
    await search.press('Enter');
    await page.getByRole('dialog').locator('mark').click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(
      page.locator('.dashboard-agent-reading').getByText('我已找到主题配置，准备更新按钮颜色。'),
    ).toBeInViewport();
    await expect(page.locator('.dashboard-agent-message.user')).toHaveCount(22);
    expect(replies).toHaveLength(1);
    await button('聊天工具').click();
    await page.getByRole('menuitem', { name: '本地会话存储' }).click();
    const usageDialog = page.getByRole('dialog');
    await expect(usageDialog).toContainText('搜索索引');
    await expect(usageDialog).toContainText(/事件记录 · \d+ · [1-9]/);
    await expect(usageDialog).toBeInViewport();
    await expect(usageDialog).toHaveCSS('opacity', '1');
    await expect(usageDialog).toHaveCSS('transform', 'none');
    await page.screenshot({ animations: 'disabled', path: testInfo.outputPath('storage.png') });
    await usageDialog.getByRole('button', { name: '删除会话' }).click();
    await expect(page.getByRole('dialog', { name: '删除会话？' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await input.fill('interrupt');
    await input.press('Enter');
    await button('带上记录新建会话').click();
    await expect(usageDialog.getByRole('textbox')).toHaveValue(/follow-up 21/);
    await expect(usageDialog.getByRole('textbox')).toBeInViewport();
    await expect(usageDialog).toHaveCSS('opacity', '1');
    await expect(usageDialog).toHaveCSS('transform', 'none');
    await page.screenshot({ animations: 'disabled', path: testInfo.outputPath('recovery.png') });
    await usageDialog.getByRole('button', { name: '新建会话' }).click();
    await expect(input).toHaveValue(/我已找到主题配置/);
    expect(sent).toEqual(['把主题里的按钮颜色改成橙色', 'interrupt']);
  } finally {
    answer.resolve();
    finish.resolve();
    await page.close();
    await server.close();
    os.homedir = home;
    if (data === undefined) delete process.env.COMET_DATA_DIR;
    else process.env.COMET_DATA_DIR = data;
    await rm(root, { recursive: true, force: true });
  }
});

test('ACP session options use the original connection and stay separate from full access', async ({
  page,
  request,
}, testInfo) => {
  test.setTimeout(75000);
  const root = await mkdtemp(path.join(os.tmpdir(), 'comet-agent-chat-test-'));
  const projectPath = path.join(root, 'project');
  const home = os.homedir;
  const data = process.env.COMET_DATA_DIR;
  os.homedir = () => path.join(root, 'home');
  process.env.COMET_DATA_DIR = path.join(root, 'runtime');
  await mkdir(projectPath);
  await writeProjectConfig(projectPath, defaultProjectConfig('docs'));
  const fixture = {
    ...connection,
    platformId: 'gemini',
    adapterId: 'gemini-acp',
    label: 'Gemini',
    supportsConfigOptions: true,
    executionScopes: ['platform', 'full-access'] as const,
  };
  const seen: (string | undefined)[] = [];
  const sent: unknown[] = [];
  const transport: AgentTransport = {
    ...fixture,
    async listConfigOptions(_, id) {
      seen.push(id);
      return [
        {
          id: 'mode',
          label: 'Mode',
          currentValue: id ? 'agent' : 'plan',
          options: [
            { id: 'plan', label: 'Plan', group: 'Standard' },
            { id: 'agent', label: 'Agent', description: 'Can edit files', group: 'Standard' },
          ],
        },
        { id: 'auto', label: 'Auto approve', currentValue: false },
      ];
    },
    async send(context, _, emit) {
      sent.push([context.binding.executionScope, context.configValues]);
      emit({ type: 'references', platformSessionId: 'original' });
      emit({
        type: 'session-config',
        values: [
          { id: 'mode', value: 'agent', label: 'Agent' },
          { id: 'auto', value: false, label: 'Auto approve' },
        ],
      });
      emit({ type: 'message', messageId: '1', text: 'done' });
      emit({ type: 'terminal', status: 'completed' });
    },
  };
  const server = await startDashboardServer({
    projectPath,
    port: 0,
    pluginHost: createDefaultDashboardPluginHostFactory({ homeDirectory: os.homedir() }),
    webRoot: path.resolve('dist/domains/dashboard/web'),
    agent: {
      dataDir: path.join(root, 'agent'),
      connections: { list: () => [fixture], resolveTransport: () => transport },
    },
  });
  try {
    const base = 'http://127.0.0.1:' + server.port;
    expect((await request.post(base + API, { data: { enabled: true } })).ok()).toBe(true);
    await page.setViewportSize({ width: 1444, height: 901 });
    await page.goto(base);
    await page.getByRole('menuitem', { name: '聊天', exact: true }).click();
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const input = page.getByRole('textbox', { name: '给 Agent 发消息' });

    const settings = page.getByRole('button', { name: /ACP 会话设置/ });
    const dialog = page.getByRole('dialog');
    await expect(settings).toBeEnabled();
    expect(seen).toEqual([]);
    await settings.click();
    await dialog.getByRole('switch', { name: 'Auto approve' }).click();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await settings.click();
    await expect(dialog.getByRole('switch', { name: 'Auto approve' })).not.toBeChecked();
    await dialog.getByRole('combobox', { name: 'Mode' }).click();
    await page.getByRole('option', { name: 'Agent', exact: true }).click();
    await expect(dialog).toContainText('Can edit files');
    await expect(page.locator('.ant-select-dropdown:visible')).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath('acp-options.png') });
    await button('确认保存').click();
    await expect(settings).toContainText('Agent');
    await expect(dialog).toHaveCount(0);
    expect(sent).toEqual([]);
    await input.fill('hello');
    await input.press('Enter');
    await expect(dialog).toContainText('本机 CLI 权限');
    await button('确认发送').click();
    await expect(settings).toContainText('Auto approve');
    expect(sent).toEqual([['platform', [{ id: 'mode', value: 'agent' }]]]);
    await page.reload();
    await expect(settings).toContainText('Agent');
    await page.setViewportSize({ width: 390, height: 844 });
    await settings.click();
    await expect(dialog).toContainText('Can edit files');
    expect(seen).toEqual([undefined, undefined, 'original']);
    await page.screenshot({ path: testInfo.outputPath('acp-options-mobile.png') });
    await button('沿用 CLI 配置').click();
    await button('确认保存').click();
    await expect(dialog).toHaveCount(0);
    await input.fill('follow up');
    await input.press('Enter');
    await expect.poll(() => sent.length).toBe(2);
    expect(sent[1]).toEqual(['platform', undefined]);
    expect(
      await page
        .locator('.dashboard-agent-composer')
        .evaluate((el) => el.scrollWidth <= el.clientWidth),
    ).toBe(true);
  } finally {
    await page.close();
    await server.close();
    os.homedir = home;
    if (data === undefined) delete process.env.COMET_DATA_DIR;
    else process.env.COMET_DATA_DIR = data;
    await rm(root, { recursive: true, force: true });
  }
});
