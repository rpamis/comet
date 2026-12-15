import React, { useEffect, useState } from 'react';
import { Button, Collapse, Tag, Typography } from 'antd';
import { t } from './dashboard-i18n.js';
import { useDashboardLanguage } from './dashboard-language.jsx';

const guidance = {
  reconcile: '继续前先核对原执行结果，避免重复操作。',
  blocked: '请先解决当前阻塞。',
  'in-progress': '保留原任务，等待或核对已领取动作的实际结果。',
  decision: '核对当前提案和授权范围，按原工作流记录用户决定。',
  evidence: '等待所需证据。',
  child: '通过父工作流继续子流程。',
  action: '在所示工作区沿用当前 Run 的继续指引。',
  ready: '在所示工作区沿用当前 Run 的继续指引。',
  waiting: '在原工作区检查当前 Run 和最近一次动作结果。',
  completed: '当前 Run 已结束。',
  cancelled: '在原工作区检查当前 Run 和最近一次动作结果。',
  failed: '在原工作区检查当前 Run 和最近一次动作结果。',
};

function Disclosure({ title, summary, children }) {
  return (
    <Collapse
      size="small"
      className="dashboard-insights"
      items={[
        {
          key: 'details',
          label: (
            <span className="dashboard-insights-label">
              <strong>{title}</strong>
              {summary && <Typography.Text type="secondary">{summary}</Typography.Text>}
            </span>
          ),
          children: <div className="dashboard-insights-body">{children}</div>,
        },
      ]}
    />
  );
}

function Row({ label, children }) {
  return (
    <div className="dashboard-insights-row">
      <Typography.Text type="secondary">{label}</Typography.Text>
      <span>{children}</span>
    </div>
  );
}

function Values({ label, values }) {
  return values?.length ? <Row label={label}>{values.join(' · ')}</Row> : null;
}

const statusText = {
  'in-progress': '执行中',
  decision: '等待确认',
  evidence: '等待证据',
  child: '等待子流程',
  reconcile: '需要核对原工作流状态。',
  blocked: '阻塞',
  completed: '已完成',
  cancelled: '已取消',
  failed: '失败',
  succeeded: '已完成',
  resolved: '已处理',
  invalidated: '已失效',
  running: '执行中',
  passed: '通过',
  pending: '等待执行',
  'not-run': '未执行',
  unknown: '未知',
  timeout: '超时',
};

export function RunProgress({ progress }) {
  useDashboardLanguage();
  if (!progress) return null;
  const { kind, latestSettled, active, blocker } = progress;
  return (
    <Disclosure title={t('任务进度')} summary={t(statusText[kind] ?? '等待执行')}>
      <strong>{t(guidance[kind] ?? '需要核对原工作流状态。')}</strong>
      {blocker && <Row label={t('阻塞')}>{blocker}</Row>}
      <Row label={t('最近已处理步骤')}>
        {latestSettled
          ? [
              latestSettled.stepId,
              t(statusText[latestSettled.status] ?? latestSettled.status),
            ].join(' · ')
          : t(progress.historyIncomplete ? '未知' : '未记录')}
      </Row>
      <Row label={t('执行记录')}>
        {t('已完成')} {progress.succeeded} · {t('失败')} {progress.failed}
      </Row>
      {active?.map((a, index) => (
        <Row key={index} label={t(statusText[a.status] ?? a.status)}>
          {[a.stepId, a.executorId, a.sessionId].filter(Boolean).join(' · ')}
        </Row>
      ))}
      <Values label={t('等待确认')} values={progress.decisions} />
      <Values label={t('等待证据')} values={progress.evidence} />
      <Values label={t('等待子流程')} values={progress.children} />
    </Disclosure>
  );
}

const roles = { requirements: '需求仓', implementation: '实施仓', reference: '参考仓' };
const remainingLabels = {
  'check-evidence': '证据缺失',
  'review-delivery': '待核对交付',
  'review-reference-edits': '计划外改动',
  'review-unplanned': '计划外改动',
  'explicit-checkout-required': '请用 CLI 显式指定项目外仓库。',
  'checkout-unavailable': '状态未知',
};

export function RepositoryDelivery({ change }) {
  useDashboardLanguage();
  const plan = change.repositoryPlan;
  const [result, setResult] = useState(null);
  const [pending, setPending] = useState(null);
  useEffect(() => () => pending?.abort(), [pending, plan]);
  if (!plan) return null;
  if (plan.unavailable) return <Typography.Text type="warning">{t('清单不可用')}</Typography.Text>;
  const current = result?.source === plan ? result.value : plan;
  async function inspect() {
    const controller = new AbortController();
    setPending(controller);
    const query = new URLSearchParams({
      changeLocator: change.locator,
      status: change.status,
      delivery: '1',
    });
    const endpoint = plan.workflow === 'native' ? 'native-change' : 'change';
    try {
      const response = await fetch(
        `/api/dashboard/projects/${encodeURIComponent(change.dashboardProjectId)}/${endpoint}?${query}`,
        { cache: 'no-store', signal: controller.signal },
      );
      const detail = response.ok ? await response.json() : null;
      if (!controller.signal.aborted)
        setResult({
          source: plan,
          value: detail?.repositoryPlan?.readOnly ? detail.repositoryPlan : null,
        });
    } catch {
      if (!controller.signal.aborted) setResult({ source: plan, value: null });
    } finally {
      setPending((previous) => (previous === controller ? null : previous));
    }
  }
  return (
    <Disclosure title={t('多仓交付清单')} summary={String(plan.repositories.length)}>
      {change.dashboardProjectId && (
        <div>
          <Button size="small" loading={!!pending} onClick={inspect}>
            {t('检查本地改动')}
          </Button>
        </div>
      )}
      {!current && <Typography.Text type="warning">{t('清单不可用')}</Typography.Text>}
      {(current ?? plan).repositories.map((repo) => (
        <div className="dashboard-insights-group" key={repo.path}>
          <strong className="dashboard-insights-label">
            <Tag>{t(roles[repo.role])}</Tag>
            <span>{repo.path}</span>
          </strong>
          <div>{repo.purpose}</div>
          <Values label={t('范围')} values={repo.paths} />
          {repo.checks?.map((check, i) => (
            <Row key={i} label={t(statusText[check.result] ?? check.result)}>
              {check.name} · {check.evidence ?? t('证据缺失')}
            </Row>
          ))}
          {repo.delivery && <Row label={t('交付')}>{repo.delivery}</Row>}
          {repo.observed && (
            <>
              <Row label={t('变更工作区')}>
                {[repo.observed.branch, repo.observed.root].filter(Boolean).join(' · ')}
              </Row>
              <Values label={t('计划内改动')} values={repo.observed.plannedChanges} />
              <Values label={t('计划外改动')} values={repo.observed.otherChanges} />
              {!repo.observed.plannedChanges.length && !repo.observed.otherChanges.length && (
                <Row label={t('未提交文件')}>0</Row>
              )}
            </>
          )}
          {repo.remaining
            ?.filter(
              (key) =>
                !repo.observed?.otherChanges?.length ||
                !['review-unplanned', 'review-reference-edits'].includes(key),
            )
            .map((key) => (
              <Row key={key} label={t('下一步')}>
                {t(remainingLabels[key] ?? key)}
              </Row>
            ))}
        </div>
      ))}
    </Disclosure>
  );
}

const usage = {
  reused: '已复用',
  new: '新增',
  rerun: '已重跑',
  invalidated: '已失效',
  unknown: '未知',
};
const timingLabels = { checksMs: '检查耗时', waitingMs: '等待耗时', verificationMs: '验收总耗时' };
export function VerificationActivity({ evidence }) {
  useDashboardLanguage();
  const selected = evidence?.previousCandidate ?? evidence;
  const activity = selected?.activity;
  const review = selected?.review;
  if (!activity && !review) return null;
  return (
    <Disclosure
      title={t('检查复用与耗时')}
      summary={activity ? t('已复用') + ' ' + activity.counts.reused : t('未记录')}
    >
      {evidence.previousCandidate && <strong>{t('上一个候选的验收结果')}</strong>}
      <Values label={t('证据缺失')} values={review?.missingEvidenceIds} />
      <Values label={t('待验证')} values={review?.needsAttentionIds} />
      {review?.unlinkedChecks > 0 && <Row label={t('未关联检查')}>{review.unlinkedChecks}</Row>}
      {activity && (
        <>
          <div>
            {Object.entries(usage).map(([key, label]) => (
              <Tag key={key}>
                {t(label)} {activity.counts[key]}
              </Tag>
            ))}
          </div>
          {activity.outsideScope > 0 && <Row label={t('范围外问题')}>{activity.outsideScope}</Row>}
          {Object.entries(timingLabels).map(([key, label]) => (
            <Row key={key} label={t(label)}>
              {activity.timing[key] == null ? t('未知') : activity.timing[key] + ' ms'}
            </Row>
          ))}
          {activity.checks.map((check, index) => (
            <div className="dashboard-insights-group" key={index}>
              <strong>{check.name}</strong>
              <div>
                {[
                  t(usage[check.usage ?? 'unknown']),
                  t(statusText[check.result] ?? check.result),
                  check.buildCheckIndex != null ? 'Builder [' + check.buildCheckIndex + ']' : null,
                  check.scope === 'out-of-scope' ? t('范围外问题') : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </div>
              {check.reason && <div>{check.reason}</div>}
              {check.note && <div>{check.note}</div>}
            </div>
          ))}
        </>
      )}
    </Disclosure>
  );
}

const categories = {
  skill: 'Skill',
  runtime: 'Runtime',
  model: '模型',
  environment: '环境',
  evaluator: '评估器',
  inconclusive: '未知',
};
const investigate = {
  skill: '核对调用的 Skill 及其版本。',
  runtime: '核对原执行者、状态变化和阻塞原因。',
  model: '核对模型回复和工具调用记录。',
  environment: '核对执行环境和输入。',
  evaluator: '核对判定规则和用例假设。',
  inconclusive: '核对原始报告与执行记录。',
};
export function EvalFindings({ findings }) {
  useDashboardLanguage();
  if (!findings?.length) return null;
  return (
    <Disclosure title={t('失败诊断')} summary={String(findings.length)}>
      {findings.map((f, i) => (
        <div className="dashboard-insights-group" key={i}>
          <strong className="dashboard-insights-label">
            <Tag>{t(categories[f.category] ?? '未知')}</Tag>
            {[f.caseId, f.check].filter(Boolean).join(' · ')}
          </strong>
          {f.basis !== 'recorded' && (
            <Typography.Text type="warning">
              {t(f.basis === 'conflicting' ? '证据冲突' : '依据不足')}
            </Typography.Text>
          )}
          <Values label={t('执行证据')} values={f.evidence} />
          <Values label={t('日志与产物')} values={f.artifacts} />
          <div>{t(investigate[f.category] ?? investigate.inconclusive)}</div>
        </div>
      ))}
    </Disclosure>
  );
}

const changeLabels = {
  added: '新增',
  removed: '删除',
  changed: '修改',
  gained: '新增覆盖',
  lost: '失去覆盖',
};
function Changes({ groups, labels = {} }) {
  const rows = Object.entries(groups).flatMap(([name, group]) =>
    Object.entries(group)
      .filter(([, entries]) => entries.length)
      .map(([kind, values]) => (
        <Values
          key={name + kind}
          label={t(labels[name] ?? name) + ' · ' + t(changeLabels[kind])}
          values={values}
        />
      )),
  );
  return rows.length ? rows : <Typography.Text type="secondary">{t('未记录')}</Typography.Text>;
}
export function CoverageChanges({ comparison }) {
  useDashboardLanguage();
  if (!comparison) return null;
  const { steps, executedSteps, choices, recoveredActions } = comparison;
  return (
    <Disclosure
      title={t('覆盖变化')}
      summary={!comparison.comparable ? t('当前结果不满足可比条件') : null}
    >
      {comparison.comparable ? (
        <Changes
          groups={{ steps, executedSteps, choices, recoveredActions }}
          labels={{
            steps: '步骤覆盖',
            executedSteps: '实际执行步骤',
            choices: '决策覆盖',
            recoveredActions: '恢复行为',
          }}
        />
      ) : (
        <Typography.Text type="secondary">{t('请先核对目标版本和评估报告。')}</Typography.Text>
      )}
    </Disclosure>
  );
}

const kindLabels = {
  choice: '未覆盖决策',
  step: '未覆盖步骤',
  observed: '仅到达',
  recovery: '恢复行为',
};
export function CreatorSuggestions({ preview }) {
  useDashboardLanguage();
  if (!preview) return null;
  const { planDiff, status, suggestions } = preview;
  return (
    <>
      {planDiff && (
        <Disclosure
          title={t('方案变化')}
          summary={planDiff.base.actionId + ' → ' + planDiff.current.actionId}
        >
          <Changes groups={planDiff.changes} />
        </Disclosure>
      )}
      <Disclosure
        title={t('修订建议')}
        summary={
          status === 'missing'
            ? t('未记录')
            : status === 'stale'
              ? t('对应旧内容')
              : status === 'unavailable'
                ? t('证据缺失')
                : String(suggestions.length)
        }
      >
        {preview.evalRunId && <Row label={t('关联记录')}>{preview.evalRunId}</Row>}
        {['stale', 'unavailable', 'missing'].includes(status) && (
          <Typography.Text type="secondary">{t('请先核对目标版本和评估报告。')}</Typography.Text>
        )}
        {status === 'partial' && <Values label={t('证据缺失')} values={preview.missingFields} />}
        {suggestions.map((s, i) => (
          <div className="dashboard-insights-group" key={i}>
            <strong>
              {t(kindLabels[s.kind])} {s.target}
            </strong>
            {s.test && (
              <Row label={t('下一步建议')}>
                {s.test.name} · {s.test.requires.join(', ')}
              </Row>
            )}
            {s.existingTest && <Row label={t('关联记录')}>{s.existingTest}</Row>}
            {s.kind === 'recovery' && <div>{t('继续前先核对原执行结果，避免重复操作。')}</div>}
          </div>
        ))}
        {preview.reviseAt && <Row label={t('用户确认')}>{preview.reviseAt} · revise</Row>}
      </Disclosure>
      <EvalFindings findings={preview.findings} />
    </>
  );
}
