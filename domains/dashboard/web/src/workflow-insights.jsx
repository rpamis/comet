import React from 'react';
import { Collapse, Tag, Typography } from 'antd';
import { t } from './dashboard-i18n.js';
import { useDashboardLanguage } from './dashboard-language.jsx';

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

const checkResultText = {
  failed: '失败',
  passed: '通过',
  'not-run': '未执行',
  unknown: '未知',
  timeout: '超时',
};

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
                  t(checkResultText[check.result] ?? check.result),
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
