import React, { useEffect, useState } from 'react';
import { Alert, Button, Descriptions, Select, Space, Switch, Tooltip } from 'antd';
import { ExclamationCircleOutlined } from '@ant-design/icons';
import { AgentPlatformLabel, connectionOptions } from './agent-platform-label.jsx';
import { agentRequest } from './dashboard-agent-data.js';
import { t } from './dashboard-i18n.js';

const connectionStatuses = {
  'upstream-unavailable': '上游已停止服务',
  'not-found': '未找到可执行文件',
  'pending-adapter': '等待适配',
  'scope-unavailable': '执行范围待验证',
  'check-failed': '连接检查失败',
  'needs-login': '需要登录',
  'protocol-ready': '协议已就绪，聊天待验证',
  verified: '已验证聊天',
};

const capabilities = {
  streaming: '流式输出',
  multiTurn: '多轮会话',
  tools: '工具活动',
  questions: '平台提问',
  stop: '停止',
  recover: '核对原轮次',
};
const support = { supported: '支持', unsupported: '不支持', unknown: '待验证' };
const installation = { found: '已找到', 'not-found': '未找到', unknown: '待验证' };
const authentication = { configured: '已配置', required: '需要登录', unknown: '待验证' };

function PlatformDetails({ entry, details }) {
  const rows = [
    { key: 'protocol', label: t('候选协议'), children: entry.candidate.protocol },
    {
      key: 'status',
      label: t('连接状态'),
      children: t(details ? connectionStatuses[details.status] : '待检查'),
    },
  ];
  if (details) {
    rows.push(
      { key: 'install', label: t('安装状态'), children: t(installation[details.installation]) },
      { key: 'system', label: t('系统'), children: details.system },
      {
        key: 'auth',
        label: t('认证'),
        children: [t(authentication[details.authentication.status]), details.authentication.method]
          .filter(Boolean)
          .join(' · '),
      },
      {
        key: 'model',
        label: t('模型'),
        children:
          details.model.id ??
          t(details.model.source === 'cli-default' ? '沿用 CLI 配置' : '待验证'),
      },
    );
    if (details.distribution)
      rows.push({ key: 'distribution', label: t('发行物'), children: details.distribution });
    if (details.version) rows.push({ key: 'version', label: t('版本'), children: details.version });
    for (const [key, value] of Object.entries(details.capabilities)) {
      rows.push({ key, label: t(capabilities[key]), children: t(support[value]) });
    }
  }
  return (
    <div className="dashboard-agent-platform-details">
      <Descriptions size="small" column={{ xs: 1, sm: 2 }} items={rows} />
      <div>{details?.reason ?? entry.candidate.nextStep}</div>
      <a href={entry.candidate.source} target="_blank" rel="noreferrer">
        {t('平台协议文档')}
      </a>
    </div>
  );
}

function AgentPlatformCatalog({ projectId, enabled, onChecked }) {
  const url = `/api/dashboard/projects/${encodeURIComponent(projectId)}/agent`;
  const [platformId, setPlatformId] = useState(null);
  const [platforms, setPlatforms] = useState([]);
  const [workspace, setWorkspace] = useState(null);
  const [details, setDetails] = useState(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let current = true;
    Promise.all([agentRequest(`${url}/platforms`), agentRequest(url)]).then(
      ([catalog, project]) => {
        if (current) {
          setPlatforms(catalog.platforms);
          setWorkspace(project.workspaces.find(({ current }) => current));
        }
      },
      (failure) => {
        if (current) setError(failure.message);
      },
    );
    return () => {
      current = false;
    };
  }, [url]);
  const selected = platforms.find((entry) => entry.platformId === platformId);

  async function inspect() {
    setChecking(true);
    setError('');
    try {
      setDetails(
        await agentRequest(`${url}/platforms/inspect`, {
          platformId,
          workspaceId: workspace.id,
        }),
      );
      await onChecked();
    } catch (failure) {
      setError(failure.message);
    } finally {
      setChecking(false);
    }
  }

  return (
    <div className="dashboard-agent-platforms">
      <div className="dashboard-agent-platform-fields">
        <div className="dashboard-agent-platform-heading">
          <strong>{t('平台目录')}</strong>
          <Tooltip
            trigger={['hover', 'focus']}
            title={
              <>
                {t('检查连接时使用顶部选中的项目。')}
                {workspace && <div style={{ overflowWrap: 'anywhere' }}>{workspace.cwd}</div>}
              </>
            }
          >
            <Button
              type="text"
              size="small"
              aria-label={t('工作目录')}
              icon={<ExclamationCircleOutlined aria-hidden="true" />}
            />
          </Tooltip>
        </div>
        <div className="dashboard-agent-platform-actions">
          <Select
            aria-label={t('平台目录')}
            virtual={false}
            classNames={{ popup: { root: 'dashboard-agent-platform-menu' } }}
            placeholder={t('搜索平台')}
            showSearch={{
              filterOption: (query, option) => option.search.includes(query.toLowerCase().trim()),
            }}
            options={platforms.map(({ platformId, name, candidate }) => ({
              value: platformId,
              title: name,
              label: <AgentPlatformLabel platformId={platformId} label={name} />,
              search: `${platformId} ${name} ${candidate.protocol}`.toLowerCase(),
            }))}
            value={platformId}
            onChange={(id) => {
              setPlatformId(id);
              setDetails(null);
              setError('');
            }}
            disabled={checking}
          />
          <Button
            onClick={inspect}
            loading={checking}
            disabled={!enabled || !selected || !workspace}
          >
            {t('检查连接')}
          </Button>
        </div>
      </div>
      {selected && <PlatformDetails entry={selected} details={details} />}
      {error && <Alert type="error" description={error} />}
    </div>
  );
}

export function DashboardAgentSettings({ agent, projectId }) {
  const { config, error, busy, closing } = agent;
  const enabled = config?.enabled === true;
  const active = config?.active ?? [];
  const connections = config?.connections ?? [];
  return (
    <div className="dashboard-settings-stack">
      <div className="dashboard-settings-section-head">
        <div className="dashboard-settings-section-copy">
          <h3>Agent</h3>
        </div>
      </div>
      {error && (
        <Alert
          type="error"
          description={error}
          action={<Button onClick={agent.refresh}>{t('重试')}</Button>}
        />
      )}
      <section className="dashboard-settings-panel dashboard-agent-settings">
        <div className="dashboard-agent-setting">
          <div>
            <strong>{t('启用 Agent')}</strong>
            <div>{t('开启后，聊天显示在侧栏首位。')}</div>
          </div>
          <Switch
            aria-label={t('启用 Agent')}
            checked={enabled}
            loading={busy || (!config && !error)}
            disabled={!config || closing}
            onChange={(enabled) => agent.update({ enabled })}
          />
        </div>
        <div className="dashboard-agent-setting">
          <div>
            <strong>{t('默认连接')}</strong>
            <div>
              {t(
                enabled && !connections.length && config.defaultConnection
                  ? '暂无可用连接'
                  : '仅用于新会话。',
              )}
            </div>
          </div>
          <Select
            aria-label={t('默认连接')}
            allowClear
            disabled={!enabled || busy || closing || !connections.length}
            placeholder={t(enabled && !connections.length ? '暂无可用连接' : '选择连接')}
            options={connectionOptions(connections)}
            value={
              config?.defaultConnection &&
              (connections.some(({ id }) => id === config.defaultConnection.id)
                ? config.defaultConnection.id
                : {
                    value: config.defaultConnection.id,
                    label: (
                      <AgentPlatformLabel
                        platformId={config.defaultConnection.platformId}
                        label={config.defaultConnection.platformId}
                      />
                    ),
                  })
            }
            labelInValue
            onChange={(option) => agent.update({ defaultConnectionId: option?.value ?? null })}
          />
        </div>
        {projectId && (
          <AgentPlatformCatalog
            key={projectId}
            projectId={projectId}
            enabled={enabled}
            onChecked={agent.refresh}
          />
        )}
      </section>
      {(active.length > 0 || closing) && (
        <Alert
          type="info"
          message={closing ? t('将在活动轮次结束后关闭 Agent') : t('有会话正在运行')}
          description={
            <>
              {active.length > 0 && (
                <ul>
                  {active.map(({ id, title }) => (
                    <li key={id}>{title}</li>
                  ))}
                </ul>
              )}
              <Space wrap>
                {closing ? (
                  <Button onClick={agent.cancelClose}>{t('取消关闭')}</Button>
                ) : (
                  <>
                    <Button onClick={agent.closeWhenIdle}>{t('完成后关闭')}</Button>
                    {active.every(({ canStop }) => canStop) && (
                      <Button loading={busy} onClick={agent.stopAndClose}>
                        {t('停止并关闭')}
                      </Button>
                    )}
                  </>
                )}
              </Space>
            </>
          }
        />
      )}
    </div>
  );
}
