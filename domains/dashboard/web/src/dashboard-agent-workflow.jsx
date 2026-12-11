import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Input, Select, Space } from 'antd';
import { agentRequest } from './dashboard-agent-data.js';
import { t } from './dashboard-i18n.js';

export function AgentWorkflow({ sessionUrl, linked, disabled }) {
  const [source, setSource] = useState('native');
  const [runId, setRunId] = useState('');
  const [applicationId, setApplicationId] = useState('');
  const [view, setView] = useState(null);
  const [expanded, setExpanded] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const link = view?.workflow ?? linked;
  const open = expanded ?? Boolean(view?.waits.some(({ status }) => status === 'pending'));

  const update = useCallback((next) => {
    setView((previous) => (previous?.revision > next.revision ? previous : next));
  }, []);
  const read = useCallback(async () => {
    try {
      update(await agentRequest(`${sessionUrl}/workflow`));
      setError('');
    } catch (failure) {
      setError(failure.message);
    }
  }, [sessionUrl, update]);

  useEffect(() => {
    if (!link) return undefined;
    void read();
    const timer = setInterval(read, 5000);
    return () => clearInterval(timer);
  }, [Boolean(link), read]);

  async function submit(path, body) {
    setBusy(true);
    setError('');
    try {
      update(await agentRequest(`${sessionUrl}/${path}`, body));
    } catch (failure) {
      setError(failure.message);
      if (path === 'decision') {
        try {
          update(await agentRequest(`${sessionUrl}/workflow`));
        } catch {
          // Keep the delivery error until the next explicit or scheduled read.
        }
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className="dashboard-agent-workflow" open={open}>
      <summary
        onClick={(event) => {
          event.preventDefault();
          setExpanded(!open);
        }}
      >
        {link ? `Run · ${link.runId}` : t('关联工作流 Run')}
      </summary>
      <div className="dashboard-agent-workflow-content">
        {!link ? (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (runId.trim() && (source !== 'application' || applicationId.trim())) {
                void submit('workflow', {
                  workflow: source,
                  runId: runId.trim(),
                  applicationId: applicationId.trim(),
                });
              }
            }}
          >
            <Space wrap>
              <Select
                aria-label={t('工作流')}
                value={source}
                onChange={setSource}
                options={[
                  { value: 'native', label: 'Native' },
                  { value: 'classic', label: 'Classic' },
                  { value: 'application', label: t('SDK 应用') },
                ]}
              />
              {source === 'application' && (
                <Input
                  aria-label={t('应用 ID')}
                  placeholder={t('应用 ID')}
                  value={applicationId}
                  onChange={(event) => setApplicationId(event.target.value)}
                  required
                />
              )}
              <Input
                aria-label="Run ID"
                placeholder="Run ID"
                value={runId}
                onChange={(event) => setRunId(event.target.value)}
                required
              />
              <Button htmlType="submit" disabled={disabled} loading={busy}>
                {t('关联 Run')}
              </Button>
            </Space>
          </form>
        ) : (
          <>
            <Space wrap>
              {view?.observeOnly && <span>{t('当前 Run 仅可观察')}</span>}
              <Button size="small" onClick={read}>
                {t('刷新 Run')}
              </Button>
            </Space>
            {view?.waits.map((wait) => (
              <section key={wait.id} className="dashboard-agent-wait" aria-label={wait.id}>
                <strong>{wait.stepId}</strong>
                <details open={wait.status === 'pending' ? true : undefined}>
                  <summary>{t('查看原提案')}</summary>
                  <pre>
                    {typeof wait.proposal === 'string'
                      ? wait.proposal
                      : JSON.stringify(wait.proposal, null, 2)}
                  </pre>
                </details>
                {wait.decision ? (
                  <div>
                    {t('已记录决定')} · {wait.decision.choice}
                  </div>
                ) : (
                  wait.status === 'pending' &&
                  (wait.canDecide ? (
                    <Space wrap>
                      {wait.choices.map((choice) => (
                        <Button
                          key={choice}
                          size="small"
                          disabled={disabled || Boolean(error)}
                          loading={busy}
                          onClick={() =>
                            submit('decision', {
                              waitId: wait.id,
                              proposalHash: wait.proposalHash,
                              revision: view.revision,
                              choice,
                            })
                          }
                        >
                          {choice}
                        </Button>
                      ))}
                    </Space>
                  ) : (
                    <span>{t('请在原 Runtime 处理此决定')}</span>
                  ))
                )}
              </section>
            ))}
          </>
        )}
        {error && <Alert type="warning" description={error} />}
      </div>
    </details>
  );
}
