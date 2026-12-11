import { expect, test } from '@playwright/test';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createDefaultDashboardPluginHostFactory } from '../../../domains/dashboard/default-plugin-host.js';
import {
  defaultProjectConfig,
  writeProjectConfig,
} from '../../../domains/comet-native/native-config.js';
import { startDashboardServer } from '../../../domains/dashboard/server.js';
import { prepareDashboardAgentNativeWait } from '../../helpers/dashboard-agent-native-wait-fixture.js';
import { inspectNativeSdkRun } from '../../../domains/comet-native/native-runtime-ownership.js';
import type { AgentTransport } from '../../../domains/comet-agent/index.js';

const API = '/api/dashboard/agent';
const connection = {
  id: 'browser-fixture',
  platformId: 'codex',
  adapterId: 'fixture',
  label: 'Codex Fixture',
  executionScopes: ['read-only'] as const,
  supportsFollowUp: true,
  supportsStop: true,
};

test('Agent settings, live chat, receipts, refresh and narrow history use the session service', async ({
  page,
  request,
}, testInfo) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'comet-dashboard-chat-'));
  const home = path.join(root, 'home');
  const projectPath = path.join(root, 'Project');
  await mkdir(projectPath);
  const homedir = os.homedir;
  const dataDir = process.env.COMET_DATA_DIR;
  process.env.COMET_DATA_DIR = path.join(root, 'runtime');
  os.homedir = () => home;
  await writeProjectConfig(projectPath, defaultProjectConfig('docs'));
  let connectionAvailable = true;
  let sends = 0;
  const replies: Array<{ requestId: string; answer: unknown }> = [];
  let continueOutput: (() => void) | undefined;
  let finish: (() => void) | undefined;
  let ask: (() => void) | undefined;
  let emitLongOutput: (() => void) | undefined;
  let emitBottomUpdate: (() => void) | undefined;
  const fixtureTransport: AgentTransport = {
    executionScopes: ['read-only'],
    supportsFollowUp: true,
    async send(_context, _text, emit) {
      sends++;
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
        list: () => (connectionAvailable ? [connection] : []),
        resolveTransport: () => fixtureTransport,
      },
    },
  });
  try {
    const { runId, wait } = await prepareDashboardAgentNativeWait(projectPath);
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
    const platform = page.getByRole('combobox', { name: '平台目录' });
    await platform.click();
    await platform.fill('Codex');
    await expect(page.getByRole('option', { name: 'Codex', exact: true })).toBeAttached();
    await page.keyboard.press('Enter');
    await expect(page.getByText('Codex app-server', { exact: true })).toBeVisible();
    await enabled.click();
    await expect(enabled).toHaveAttribute('aria-checked', 'true');
    await expect(
      page.locator('.dashboard-sidebar-navigation').getByRole('menuitem').first(),
    ).toHaveText('聊天');
    await page.getByRole('button', { name: '完成', exact: true }).click();
    await page.getByRole('menuitem', { name: '聊天', exact: true }).click();
    await expect(page.getByRole('combobox', { name: '工作目录' })).toBeVisible();
    await page.getByRole('textbox', { name: '给 Agent 发消息' }).fill('查看当前项目配置。');
    await page.getByRole('button', { name: '发送', exact: true }).click();
    await expect(page.getByText('先读取项目', { exact: true })).toBeVisible();
    await page.getByText('关联工作流 Run', { exact: true }).click();
    await page.getByRole('textbox', { name: 'Run ID' }).fill(runId);
    await page.getByRole('button', { name: '关联 Run', exact: true }).click();
    await page.getByRole('button', { name: 'approved', exact: true }).click();
    await expect(page.getByText('已记录决定 · approved')).toBeVisible();
    expect(
      (await inspectNativeSdkRun(projectPath, runId, { readOnly: true })).run.waits.find(
        ({ id }) => id === wait.id,
      )?.decision?.choice,
    ).toBe('approved');
    await page.getByText(`Run · ${runId}`, { exact: true }).click();
    await page.screenshot({ path: testInfo.outputPath('reading.png') });
    continueOutput?.();
    await expect(page.getByText('先读取项目配置。', { exact: true })).toBeVisible();
    const tool = page.locator('summary').filter({ hasText: '读取文件' });
    await expect(tool).toHaveCount(1);
    await expect(tool.locator('..')).not.toHaveAttribute('open', '');
    await page.screenshot({ path: testInfo.outputPath('tool.png') });
    ask?.();
    const single = page.getByRole('group', { name: '选一个项目' });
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
    expect(sends).toBe(1);
    expect(replies).toHaveLength(3);
    await page.getByText(`Run · ${runId}`, { exact: true }).click();
    await expect(page.getByText('已记录决定 · approved')).toBeVisible();
    await page.getByText(`Run · ${runId}`, { exact: true }).click();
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
