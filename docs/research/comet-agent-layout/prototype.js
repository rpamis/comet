const platforms = [
  {
    id: 'claude',
    name: 'Claude Code',
    route: '专用 SDK',
  },
  {
    id: 'cursor',
    name: 'Cursor',
    route: 'ACP 目录候选',
  },
  {
    id: 'codex',
    name: 'Codex',
    route: '专用 RPC',
  },
  {
    id: 'opencode',
    name: 'OpenCode',
    route: 'ACP 目录候选',
  },
  {
    id: 'windsurf',
    name: 'Devin Desktop (formerly Windsurf)',
    route: '身份待核',
  },
  {
    id: 'cline',
    name: 'Cline',
    route: 'ACP 目录候选',
  },
  {
    id: 'roocode',
    name: 'RooCode',
    route: '旧版桥接候选',
  },
  {
    id: 'continue',
    name: 'Continue',
    route: '非交互 CLI',
  },
  {
    id: 'github-copilot',
    name: 'GitHub Copilot',
    route: 'ACP 目录候选',
  },
  {
    id: 'gemini',
    name: 'Gemini CLI',
    route: 'ACP 目录候选',
  },
  {
    id: 'grok',
    name: 'Grok',
    route: '身份待核',
  },
  {
    id: 'amazon-q',
    name: 'Amazon Q Developer',
    route: '旧版 CLI 候选',
  },
  {
    id: 'qwen',
    name: 'Qwen Code',
    route: 'ACP 目录候选',
  },
  {
    id: 'kilocode',
    name: 'Kilo Code',
    route: 'ACP 目录候选',
  },
  {
    id: 'auggie',
    name: 'Auggie (Augment CLI)',
    route: 'ACP 目录候选',
  },
  {
    id: 'kiro',
    name: 'Kiro',
    route: 'ACP 目录候选',
  },
  {
    id: 'kimicode',
    name: 'Kimi Code',
    route: 'ACP 目录候选',
  },
  {
    id: 'minimax-code',
    name: 'MiniMax Code',
    route: 'ACP 目录候选',
  },
  {
    id: 'lingma',
    name: 'Lingma',
    route: '身份待核',
  },
  {
    id: 'junie',
    name: 'Junie',
    route: 'ACP 目录候选',
  },
  {
    id: 'codebuddy',
    name: 'CodeBuddy',
    route: 'ACP 目录候选',
  },
  {
    id: 'workbuddy',
    name: 'WorkBuddy',
    route: 'SDK / CLI 候选',
  },
  {
    id: 'costrict',
    name: 'CoStrict',
    route: 'ACP 文档',
  },
  {
    id: 'crush',
    name: 'Crush',
    route: 'CLI 待核',
  },
  {
    id: 'factory',
    name: 'Factory Droid',
    route: 'ACP 目录候选',
  },
  {
    id: 'iflow',
    name: 'iFlow',
    route: '服务已停',
  },
  {
    id: 'pi',
    name: 'Pi',
    route: 'ACP 目录候选',
  },
  {
    id: 'prime-agent',
    name: 'Prime Agent',
    route: 'ACP 候选',
  },
  {
    id: 'oh-my-pi',
    name: 'Oh My Pi',
    route: '专用 RPC',
  },
  {
    id: 'qoder',
    name: 'Qoder',
    route: 'ACP 目录候选',
  },
  {
    id: 'antigravity',
    name: 'Antigravity',
    route: '身份待核',
  },
  {
    id: 'antigravity2',
    name: 'Antigravity 2.0',
    route: '身份待核',
  },
  {
    id: 'bob',
    name: 'Bob Shell',
    route: '身份待核',
  },
  {
    id: 'forgecode',
    name: 'ForgeCode',
    route: 'CLI 待核',
  },
  {
    id: 'trae',
    name: 'Trae',
    route: '地区版待核',
  },
  {
    id: 'trae-cn',
    name: 'Trae CN',
    route: 'ACP 文档',
  },
  {
    id: 'zcode',
    name: 'ZCode',
    route: '非交互 CLI',
  },
  {
    id: 'mimocode',
    name: 'MimoCode',
    route: 'CLI 待核',
  },
  {
    id: 'dsh',
    name: 'DeepSeek Harness',
    route: '结构化 CLI',
  },
];

const scenes = {
  off: '设置 · 默认关闭',
  settingsHome: '设置 · 已连接的平台',
  catalog: '设置 · 平台目录',
  connection: '设置 · 检查连接',
  empty: '聊天 · 新会话',
  offline: '聊天 · 无可用连接',
  reading: '聊天 · 普通对话',
  question: '聊天 · 回答问题',
  running: '聊天 · 执行中',
  permission: '聊天 · 工具审批',
  workflow: '聊天 · Run 决定',
  recovery: '聊天 · 恢复连接',
  done: '聊天 · 原决定回执',
  stopped: '聊天 · 已停止',
  run: '工作流 · 查看原 Run',
};
const logo = '../../../domains/dashboard/web/public/favicon.png';
const app = document.getElementById('app'),
  picker = document.getElementById('scene');
for (const [id, label] of Object.entries(scenes)) picker.add(new Option(label, id));
let returnScene = 'run',
  title = '配置解析流程',
  openMenu = false,
  current,
  browsing = 'codex',
  searchText = '',
  connectionTab = 'connection',
  detailParent = 'catalog',
  focusAction = '',
  receiptSource = 'Native · 方案确认',
  receiptQuestion = '确认配置解析方案',
  selected = 'codex',
  defaultPlatform = 'codex',
  linkedConversation = 'workflow',
  enabled = true,
  activity = '',
  userText = '',
  cancelled = false,
  answer = '',
  draft = '',
  worktree = '060';
const dirs = { '060': 'D:\\Project\\Comet', 'docs-preview': 'D:\\Project\\Comet-docs' };
const ready = new Set(['codex', 'claude']); // Example connections, never machine discovery.
const html = (text) =>
  String(text).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
const button = (copy, act, kind = 'btn') =>
  '<button type="button" class="' + kind + '" data-act="' + act + '">' + copy + '</button>';
const badge = (copy, tone = '') => '<span class="tag ' + tone + '">' + copy + '</span>';
const opt = (v, t, active) =>
  '<option value="' + v + '" ' + (active ? 'selected' : '') + '>' + html(t) + '</option>';
const provider = (id) => platforms.find((p) => p.id === id);
const isSettings = () => ['off', 'settingsHome', 'catalog', 'connection'].includes(current);
function go(to) {
  if (!scenes[to]) to = 'off';
  openMenu = false;
  location.hash = to;
  if (current === to) render();
}
function display() {
  current = location.hash.slice(1);
  if (!scenes[current]) current = 'off';
  enabled = current !== 'off';
  picker.value = current;
  render();
}
picker.onchange = () => {
  searchText = '';
  connectionTab = 'connection';
  receiptSource = 'Native · 方案确认';
  receiptQuestion = '确认配置解析方案';
  title = '配置解析流程';
  linkedConversation = 'workflow';
  overviewOff = false;
  activity = '';
  userText = '';
  answer = '';
  cancelled = false;
  draft = '';
  go(picker.value);
};
window.onhashchange = display;
function item(label, symbol, action = '', sel = false) {
  const body = '<i>' + symbol + '</i>' + label;
  return action
    ? button(body, action, 'item ' + (sel ? 'sel' : ''))
    : '<div class="item"><i>' + symbol + '</i>' + label + '</div>';
}
function rail() {
  return (
    '<aside class="rail">' +
    (enabled ? item('聊天', '◌', 'empty', !isSettings() && current !== 'run') : '') +
    '<small>工作流</small>' +
    item('Classic 工作流', '⑂') +
    item('Native 工作流', '▤', 'run', isSettings() || current === 'run') +
    item('Comet Any', '⊞') +
    '<small>评估</small>' +
    item('评估 Eval', '⚐') +
    '<small>插件中心</small>' +
    item('个人记忆', '♧') +
    item('项目知识', '▥') +
    item('可观测', '▧') +
    '<div class="last">' +
    item('设置', '⚙', 'settings') +
    '</div></aside>'
  );
}
function listBody() {
  return (
    '<div class="between"><h3>会话</h3>' +
    button(openMenu ? '收起' : '‹', 'sessions', 'mini') +
    '</div>' +
    button('＋ 新建会话', 'new', 'btn new') +
    '<small>今天</small>' +
    button('配置读取顺序', 'reading', 'session ' + (current === 'empty' ? '' : 'sel')) +
    button('整理发布说明', 'history', 'session') +
    '<small>昨天</small>' +
    button('工作区切换规则', 'history2', 'session')
  );
}
function overview() {
  return (
    '<section class="overview"><div class="between"><h2>' +
    (current === 'run' ? 'Native 工作流' : '项目概览') +
    '</h2>' +
    (current === 'run' && enabled ? button('← 返回原会话', linkedConversation) : '') +
    '</div><div class="statrow">' +
    ['活跃变更', '已归档变更', '待验收项']
      .map((t, i) => '<div class="stat">' + t + '<b>' + [3, 9, 1][i] + '</b></div>')
      .join('') +
    '</div><div class="ovbox"><h3>配置解析顺序</h3><p class="note">Native · config-resolution</p><hr><p>Shape　→　Build　→　Verify　→　Archive</p><p>需求材料　/　实施方案　/　验收记录</p></div></section>'
  );
}
function rowStatus(p) {
  return ready.has(p.id)
    ? ['可用', 'good']
    : ['服务已停', '旧版桥接候选'].includes(p.route)
      ? ['旧版待核', 'warn']
      : ['待检查', ''];
}
function providers(query = '', connectedOnly = false) {
  const list = [
    provider('codex'),
    provider('claude'),
    ...platforms.filter((p) => !ready.has(p.id)),
  ].filter(
    (p) =>
      (!connectedOnly || ready.has(p.id)) &&
      (p.name + ' ' + p.id).toLowerCase().includes(query.toLowerCase()),
  );
  return (
    list
      .map((p) => {
        const s = rowStatus(p);
        return (
          '<div class="provider"><span class="avatar">' +
          html(p.name.slice(0, 1)) +
          '</span><div><b>' +
          html(p.name) +
          '</b><p>' +
          html(p.route) +
          '</p></div><span class="right">' +
          badge(s[0], s[1]) +
          '</span>' +
          button('详情', 'detail-' + p.id, 'mini') +
          '</div>'
        );
      })
      .join('') || '<p class="note">没有匹配的平台。请尝试产品名或平台 ID。</p>'
  );
}
function preferences() {
  let p = provider(browsing),
    ok = ready.has(p.id),
    con = current === 'connection';
  const common =
    '<div class="field"><div><b>启用 Agent</b><p>开启后，主侧栏显示聊天入口。</p></div><button class="switch right ' +
    (enabled ? 'on' : '') +
    '" role="switch" aria-checked="' +
    enabled +
    '" aria-label="启用 Agent" data-act="' +
    (enabled ? 'off' : 'settingsHome') +
    '"><span></span></button></div>';
  const def =
    '<div class="field"><div><b>默认平台</b><p>仅用于新建会话。</p></div><select id="default" aria-label="默认平台" class="right" ' +
    (enabled ? '' : 'disabled') +
    '>' +
    (!enabled
      ? opt('', '启用后选择', true)
      : ['codex', 'claude'].map((v) => opt(v, provider(v).name, v === defaultPlatform)).join('')) +
    '</select></div>';
  const catalog =
    '<section class="catalog">' +
    button('‹ Agent 设置', 'settingsHome', 'mini') +
    '<div class="between"><h3>平台目录</h3><span class="note">39 个平台</span></div><input id="find" aria-label="搜索平台" placeholder="搜索平台名称或 ID" value="' +
    html(searchText) +
    '"><div class="list" id="list">' +
    providers(searchText) +
    '</div></section>';
  const installed =
    '<section class="catalog"><h4>已连接的平台</h4><div class="connectionGroup">' +
    providers('', true) +
    button('＋ 添加平台连接', 'catalog', 'browse') +
    '</div></section>';
  const detail =
    '<div class="detail">' +
    button(detailParent === 'catalog' ? '‹ 平台目录' : '‹ Agent 设置', 'back-detail', 'mini') +
    '<div class="headrow"><h3>' +
    html(p.name) +
    '</h3>' +
    badge(ok ? '连接可用' : '待检查', ok ? 'good' : '') +
    '</div><p class="note">' +
    html(p.id) +
    ' · ' +
    html(p.route) +
    '</p><div class="segmented" role="group" aria-label="连接详情视图">' +
    ['connection', 'models']
      .map(
        (tab) =>
          '<button aria-pressed="' +
          (connectionTab === tab) +
          '" data-act="tab-' +
          tab +
          '">' +
          (tab === 'models' ? '模型' : '连接与能力') +
          '</button>',
      )
      .join('') +
    '</div>' +
    (connectionTab === 'models'
      ? '<div class="field"><div><b>' +
        (ok ? 'CLI 默认模型' : '尚无可选模型') +
        '</b><p>' +
        (ok ? '发送时沿用此连接的模型配置。' : '建立连接后读取可用模型。') +
        '</p></div></div>'
      : '<dl><div><dt>执行位置</dt><dd>本机 · 当前工作目录</dd></div><div><dt>平台连接</dt><dd>' +
        (ok ? '本机 CLI' : '等待核对可用入口') +
        '</dd></div><div><dt>对话和工具事件</dt><dd>' +
        (ok ? '可用' : '待验证') +
        '</dd></div><div><dt>审批 / 停止 / 续接</dt><dd>' +
        (ok ? '可用 / 可用 / 可用' : '待验证') +
        '</dd></div></dl>') +
    '<p class="note" role="status">' +
    html(
      activity ||
        (ok ? '能力来自此示例连接的握手记录。' : '登记的平台可见，连接通过后才能开始会话。'),
    ) +
    '</p><div class="actions">' +
    button('重新检查', 'check') +
    (ok ? button('用于新会话', 'use', 'primary') : '') +
    '</div></div>';
  return (
    '<div class="backdrop"><section class="modal" role="dialog" aria-label="Comet 设置"><div class="modalhead"><h2>Comet 设置</h2>' +
    button('✕', 'close', 'plain') +
    '</div><div class="modalbody"><nav class="settingsnav">' +
    ['外观', 'Agent', '个人记忆', '项目知识', 'Comet 配置', 'Eval']
      .map(
        (x, i) =>
          '<div class="navbtn ' +
          (i === 1 ? 'sel' : '') +
          '"><i>' +
          ['☼', '◉', '♧', '▥', '⚙', '✓'][i] +
          '</i>' +
          x +
          '</div>',
      )
      .join('') +
    '</nav><section class="preferences">' +
    (con
      ? detail
      : current === 'catalog'
        ? catalog
        : '<h3>Agent</h3>' + common + def + (enabled ? installed : '')) +
    '</section></div><div class="modalfoot">Esc 关闭设置' +
    button('完成', 'close', 'primary') +
    '</div></section></div>'
  );
}
function approval(kind) {
  const wf = kind === 'workflow';
  return (
    '<section class="card">' +
    badge(wf ? 'Native · 方案确认' : '平台工具许可', 'warn') +
    '<h3>' +
    (wf ? '确认配置解析方案' : '允许读取文件？') +
    '</h3><p>' +
    (wf ? '先读项目配置，再应用当前工作目录的覆盖项。' : '') +
    '</p><code>' +
    (wf ? 'config-resolution · Shape' : '.comet/config.yaml') +
    '</code><div class="actions">' +
    button(wf ? '确认方案' : '允许本次', wf ? 'accept-run' : 'accept-tool', 'primary') +
    button(wf ? '提出修改' : '拒绝', wf ? 'revise' : 'deny') +
    (wf ? button('查看 Run ↗', 'run', 'mini') : '') +
    '</div></section>'
  );
}
function pendingRequest() {
  if (current === 'permission') return approval('tool');
  if (current === 'workflow') return approval('workflow');
  if (current === 'question')
    return (
      '<section class="card">' +
      badge('平台提问', 'warn') +
      '<h3>覆盖规则应用到哪里？</h3><fieldset><legend class="sr">选择范围</legend><label><input type="radio" name="scope" value="当前工作目录" checked> 当前工作目录</label><label><input type="radio" name="scope" value="整个项目"> 整个项目</label></fieldset><div class="actions">' +
      button('提交回答', 'reply-question', 'primary') +
      '</div></section>'
    );
  return '';
}
// Public output fixtures for the design review. The renderer preserves their order and text.
const readingEvents = [
  { type: 'user', text: '配置从哪里读取？' },
  {
    type: 'assistant',
    text: '先读取项目配置，再应用当前工作目录的覆盖项。',
    file: '.comet/config.yaml',
  },
  { type: 'user', text: '修改后需要重新启动吗？' },
  { type: 'assistant', text: '下次读取时生效。' },
];
const toolEvents = [
  { type: 'user', text: '帮我核对配置读取顺序。' },
  { type: 'assistant', text: '我先查看配置读取逻辑。' },
  {
    type: 'tool',
    name: '读取文件',
    file: 'project-config-reader.ts',
    path: 'domains/workflow-contract/project-config-reader.ts',
  },
];
function eventView(event) {
  if (event.type === 'user') return '<div class="userbox">' + html(event.text) + '</div>';
  if (event.type === 'tool')
    return (
      '<details class="toolEvent"><summary><span class="activeDot" aria-label="执行中"></span>' +
      html(event.name) +
      ' <code>' +
      html(event.file) +
      '</code></summary><code>' +
      html(event.path) +
      '</code></details>'
    );
  return (
    '<div class="author"><b>' +
    html(provider(selected).name) +
    '</b></div><div class="reply"><p>' +
    html(event.text) +
    '</p>' +
    (event.file ? '<code>' + html(event.file) + '</code>' : '') +
    '</div>'
  );
}
function messageBody() {
  if (current === 'reading') return readingEvents.map(eventView).join('');
  if (current === 'running')
    return toolEvents
      .map((event) =>
        eventView(event.type === 'user' && userText ? { ...event, text: userText } : event),
      )
      .join('');
  if (current === 'offline')
    return (
      '<div class="empty"><img class="agentLogo" src="' +
      logo +
      '" alt=""><h2>请选择一个可用的平台</h2><p class="note">此示例项目尚未建立连接。可以在平台目录中检查本机 CLI，或连接已打开的平台。</p><div class="actions">' +
      button('打开平台目录', 'catalog', 'primary') +
      '</div></div>'
    );
  if (current === 'empty')
    return (
      '<div class="empty"><img class="agentLogo" src="' + logo + '" alt=""><h2>新对话</h2></div>'
    );
  const user =
    userText ||
    (current === 'workflow' || (current === 'done' && receiptSource.startsWith('Native'))
      ? '把配置解析方案交给 Native 确认。'
      : '查看当前项目配置。');
  let body = '';
  if (current === 'question') body = '<p>需要确定配置覆盖规则的范围。</p>';
  if (current === 'permission') body = '<p>需要读取当前项目的 Comet 配置，才能核对覆盖项。</p>';
  if (current === 'workflow')
    body = '<p>已整理配置解析方案。你可以查看原 Run，再决定是否开始实施。</p>';
  if (current === 'recovery')
    body =
      '<p>上次更新停留在读取配置阶段。</p><div class="notice"><b>执行结果待核对</b><p>连接中断，尚未收到原轮次的最终回执。</p><div class="actions">' +
      button('核对原轮次', 'recheck', 'btn') +
      '</div><small>' +
      html(activity || '重新打开会话会先读取原记录。') +
      '</small></div>';
  if (current === 'done')
    body =
      '<div class="fold"><h3>' +
      html(receiptQuestion) +
      '</h3><b>' +
      html(activity || '原请求已答复') +
      '</b><p class="note">' +
      html(answer || '方案已确认，决定已记录到原 Run。') +
      '</p>' +
      (receiptSource.startsWith('Native') ? button('查看 Run ↗', 'run', 'mini') : '') +
      '</div>';
  if (current === 'stopped')
    body =
      '<p>' +
      html(cancelled ? '已收到后端的终止回执。' : '本轮已停止。') +
      '</p><p class="note">可以在本会话中继续发送消息。</p>';
  return (
    '<div class="userbox">' +
    html(user) +
    '</div><div class="author"><b>' +
    html(
      ['recovery', 'done', 'stopped'].includes(current)
        ? current === 'done'
          ? receiptSource
          : '会话状态'
        : provider(selected).name,
    ) +
    '</b></div><div class="reply">' +
    body +
    '</div>'
  );
}
let collapsed = false,
  overviewOff = false;
function chat() {
  let active = current === 'running',
    waiting = ['workflow', 'permission', 'question'].includes(current);
  const head =
    '<div class="chathead"><h3>' +
    (['empty', 'offline'].includes(current)
      ? '新建会话'
      : current === 'reading'
        ? '配置读取顺序'
        : html(title)) +
    '</h3></div>';
  const composer =
    '<div class="compose"><div class="composeInner">' +
    (waiting
      ? '<section class="requestDock" aria-label="当前待处理事项">' +
        pendingRequest() +
        '</section>'
      : '') +
    '<div class="composer">' +
    (current === 'empty'
      ? '<label class="workspacePick">工作目录 <select id="cwd">' +
        Object.keys(dirs)
          .map((k) => opt(k, dirs[k] + ' · ' + k, k === worktree))
          .join('') +
        '</select></label>'
      : '') +
    '<textarea id="draft" aria-label="消息" placeholder="' +
    (waiting ? '可先查看上方待处理事项…' : '给 Agent 发消息…') +
    '">' +
    html(draft) +
    '</textarea><div class="between"><div class="meta">' +
    (current === 'empty'
      ? '<select id="backend" aria-label="本次会话平台">' +
        ['codex', 'claude'].map((k) => opt(k, provider(k).name, k === selected)).join('') +
        '</select>'
      : '<span>' + html(provider(selected).name) + '</span>') +
    '<span>·</span><span>' +
    html(worktree) +
    '</span></div>' +
    (active
      ? button('■ 停止', 'stop', 'btn')
      : '<button class="primary" data-act="send" ' +
        (waiting ? 'disabled' : '') +
        '>发送 ↑</button>') +
    '</div></div></div></div>';
  return (
    (collapsed
      ? button('›', 'sessions', 'mini')
      : '<aside class="sessions">' + listBody() + '</aside>') +
    '<section class="chat">' +
    head +
    '<div class="thread"><div class="threadInner">' +
    messageBody() +
    '</div></div>' +
    (current === 'offline' ? '' : composer) +
    '</section>'
  );
}
function render() {
  const settings = isSettings(),
    off = current === 'off' || (overviewOff && current === 'run');
  if (off) enabled = false;
  app.innerHTML =
    '<div class="brand"><img alt="" src="' +
    logo +
    '"><div><b>Comet Dashboard</b><small>Agent 工作台</small></div></div><header class="top">' +
    button('☰', 'mobile', 'mobile-only mini') +
    '<b>Comet</b><span class="path">' +
    html(dirs[worktree]) +
    '</span><div class="search">⌕　搜索变更、产物或文件…</div><span class="lang">简体中文</span>' +
    button('⚙', 'settings', 'mini') +
    '</header>' +
    rail() +
    '<main class="main">' +
    (settings || current === 'run' ? overview() : chat()) +
    '</main>' +
    (settings ? preferences() : '') +
    (openMenu
      ? '<aside class="mobileSessions">' + listBody() + button('设置', 'settings') + '</aside>'
      : '');
  const find = document.getElementById('find');
  if (find)
    find.oninput = () => {
      searchText = find.value;
      document.getElementById('list').innerHTML = providers(searchText);
    };
  if (focusAction) {
    app.querySelector('[data-act="' + focusAction + '"]')?.focus();
    focusAction = '';
  }
  for (const key of ['default', 'backend', 'cwd']) {
    const el = document.getElementById(key);
    if (el)
      el.onchange = () => {
        if (key === 'cwd') worktree = el.value;
        else if (key === 'default') defaultPlatform = el.value;
        else selected = el.value;
        render();
      };
  }
  const input = document.getElementById('draft');
  if (input) input.oninput = () => (draft = input.value);
}
app.onclick = (e) => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  let a = el.dataset.act;
  if (a === 'back-detail') {
    focusAction = 'detail-' + browsing;
    go(detailParent);
    return;
  }
  if (a === 'tab-models' || a === 'tab-connection') {
    connectionTab = a.slice(4);
    focusAction = a;
    render();
    return;
  }
  if (a.startsWith('detail-')) {
    detailParent = current;
    connectionTab = 'connection';
    focusAction = 'back-detail';
    browsing = a.slice(7);
    activity = '';
    go('connection');
    return;
  }
  if (a === 'reply-question') {
    receiptSource = '平台提问';
    receiptQuestion = '覆盖规则应用到哪里？';
    activity = '已回答：覆盖规则应用到哪里？';
    answer =
      '选择了「' +
      document.querySelector('input[name=scope]:checked').value +
      '」。回答已交给原平台请求。';
    go('done');
    return;
  }
  if (a === 'stop') {
    cancelled = true;
    go('stopped');
    return;
  }
  if (a === 'recheck') {
    activity = '仍未取得原轮次回执。请稍后再查。';
    render();
    return;
  }
  if (a === 'check') {
    activity = ready.has(browsing)
      ? '示例检查完成，已读取连接能力。'
      : '示例环境中未发现已验证的连接。';
    render();
    return;
  }
  if (a === 'use') {
    selected = browsing;
    go('empty');
    return;
  }
  if (a === 'close') {
    overviewOff = !enabled;
    go(enabled ? returnScene : 'run');
    return;
  }
  if (a === 'settings') {
    returnScene = isSettings() ? 'run' : current;
    activity = '';
    go(enabled ? 'settingsHome' : 'off');
    return;
  }
  if (a === 'catalog') {
    overviewOff = false;
  }
  if (a === 'send' && draft.trim()) {
    if (current === 'empty') title = draft.trim().slice(0, 20);
    userText = draft.trim();
    draft = '';
    go('running');
    return;
  }
  if (a === 'send') {
    document.getElementById('draft')?.focus();
    return;
  }
  if (a === 'suggest') {
    draft = '梳理当前项目的配置解析流程。';
    render();
    document.getElementById('draft')?.focus();
    return;
  }
  if (a === 'new') {
    selected = defaultPlatform;
    userText = '';
    draft = '';
    go('empty');
    return;
  }
  if (a === 'mobile' || a === 'sessions') {
    if (matchMedia('(max-width:760px)').matches) openMenu = !openMenu;
    else collapsed = !collapsed;
    render();
    return;
  }
  if (a === 'history' || a === 'history2') {
    title = a === 'history' ? '整理发布说明' : '工作区切换规则';
    userText = a === 'history' ? '整理发布说明。' : '解释工作区切换规则。';
    answer = '这段对话已完成。可以在下方继续发送消息。';
    activity = '历史消息';
    receiptSource = '普通对话';
    receiptQuestion = title;
    go('done');
    return;
  }
  if (['accept-run', 'revise', 'accept-tool', 'deny'].includes(a)) {
    const business = ['accept-run', 'revise'].includes(a);
    receiptSource = business ? 'Native · 方案确认' : '平台工具许可';
    receiptQuestion = business ? '确认配置解析方案' : '允许读取文件？';
    if (['accept-run', 'revise'].includes(a)) linkedConversation = 'done';
    activity = {
      'accept-run': '方案已确认',
      revise: '已要求修改',
      'accept-tool': '已允许本次读取',
      deny: '已拒绝读取',
    }[a];
    answer = ['accept-run', 'revise'].includes(a)
      ? '决定已提交给原 Run 的等待项。'
      : '决定已提交给这次平台工具请求。';
    go('done');
    return;
  }
  if (a === 'workflow') {
    title = '配置解析流程';
    a = linkedConversation;
  }
  if (scenes[a]) go(a);
};
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && isSettings()) app.querySelector('[data-act=close]')?.click();
  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && document.activeElement?.id === 'draft')
    app.querySelector('[data-act=send]')?.click();
});
display();
