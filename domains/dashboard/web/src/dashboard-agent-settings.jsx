import React from 'react';
import { Alert, Button, Select, Space, Switch } from 'antd';
import { t } from './dashboard-i18n.js';

export function DashboardAgentSettings({ agent }) {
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
            <div>{t('仅用于新会话。')}</div>
          </div>
          <Select
            aria-label={t('默认连接')}
            allowClear
            disabled={!enabled || busy || closing || !connections.length}
            placeholder={t('选择连接')}
            options={connections.map(({ id, label }) => ({ value: id, label }))}
            value={
              config?.defaultConnection &&
              (connections.some(({ id }) => id === config.defaultConnection.id)
                ? config.defaultConnection.id
                : {
                    value: config.defaultConnection.id,
                    label: config.defaultConnection.platformId,
                  })
            }
            labelInValue
            onChange={(option) => agent.update({ defaultConnectionId: option?.value ?? null })}
          />
        </div>
        {enabled && !connections.length && (
          <div className="dashboard-agent-settings-note">{t('暂无可用连接')}</div>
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
