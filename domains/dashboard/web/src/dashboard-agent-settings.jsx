import React, { useEffect, useState } from 'react';
import { Alert, Button, Descriptions, Select, Space, Switch, Tooltip } from 'antd';
import { ExclamationCircleOutlined } from '@ant-design/icons';
import { AgentPlatformLabel, connectionOptions } from './agent-platform-label.jsx';
import { useAgentClient } from './dashboard-agent-data.js';
import { t } from './dashboard-i18n.js';

const connectionStatuses = {
  'upstream-unavailable': '上游已停止服务',
  'not-found': '未找到可执行文件',
  'pending-adapter': '暂不支持聊天',
  'scope-unavailable': '暂不支持聊天',
  'check-failed': '连接检查失败',
  'needs-login': '请先在 CLI 中登录，再检查连接。',
  'needs-model': '请在 CLI 中登录并选择默认模型，再检查连接。',
  'protocol-ready': '已连接，可在聊天中选择',
  verified: '已验证聊天',
};

function PlatformDetails({ entry, details }) {
  const status = details?.status;
  const rows = [
    {
      key: 'status',
      label: t('连接状态'),
      children: t(
        status ? connectionStatuses[status] : entry.adapterId ? '待检查' : '暂不支持聊天',
      ),
    },
    {
      key: 'protocol',
      label: t('连接协议'),
      children: entry.candidate.protocol,
    },
  ];
  if (details?.version) rows.push({ key: 'version', label: t('版本'), children: details.version });
  if (details?.model.id) rows.push({ key: 'model', label: t('模型'), children: details.model.id });
  if (details?.connection) {
    const labels = [
      ['streaming', t('流式输出')],
      ['multiTurn', t('多轮会话')],
      ['images', t('图片附件')],
      ['tools', t('工具活动')],
      ['questions', t('平台提问')],
      ['approvals', t('权限审批')],
      ['modelList', t('查询模型')],
      ['sessionOptions', t('会话设置')],
      ['stop', t('停止')],
      ['recover', t('核对原轮次')],
    ];
    for (const [state, label] of [
      ['supported', t('支持')],
      ['unsupported', t('不支持')],
      ['unknown', t('状态未知')],
    ]) {
      const items = labels
        .filter(([key]) => (details.capabilities?.[key] ?? 'unknown') === state)
        .map(([, text]) => text);
      if (items.length) rows.push({ key: state, label, children: items.join(' · '), span: 2 });
    }
  }
  return (
    <div className="dashboard-agent-platform-details">
      <Descriptions size="small" column={{ xs: 1, sm: 2 }} items={rows} />
      {details?.executionScopes.includes('platform') && (
        <div>{t('此会话沿用本机 CLI 权限，可能执行命令并修改项目以外的文件。')}</div>
      )}
      <a href={entry.candidate.source} target="_blank" rel="noreferrer">
        {t('平台协议文档')}
      </a>
    </div>
  );
}

function AgentPlatformCatalog({ projectId, enabled, onChecked }) {
  const { request: agentRequest } = useAgentClient();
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
          setPlatforms(
            [...catalog.platforms].sort(
              (a, b) => Number(Boolean(b.adapterId)) - Number(Boolean(a.adapterId)),
            ),
          );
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
  }, [url, agentRequest]);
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
            optionRender={({ data }) => (
              <Space>
                {data.label}
                {!data.adapterId && (
                  <small>{t(data.disabled ? '上游已停止服务' : '暂不支持聊天')}</small>
                )}
              </Space>
            )}
            options={platforms.map(({ platformId, name, candidate, adapterId }) => ({
              adapterId,
              disabled: platformId === 'iflow' || platformId === 'roocode',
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
