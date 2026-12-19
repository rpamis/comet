import React from 'react';
import { t } from './dashboard-i18n.js';

const labels = new Map(
  Object.entries({
    input: '输入字段',
    outputs: '输出字段',
    output: '输出字段',
    artifactRootRef: '产物根目录',
    name: '名称',
    title: '标题',
    version: '版本',
    summary: '摘要',
    scope: '范围',
    status: '状态',
    target: '目标',
    content: '内容',
    steps: '步骤',
    artifacts: '产物',
    kind: '类型',
    receipt: '回执',
    invalidation: '失效原因',
    reason: '原因',
    description: '描述',
  }),
);

export function ApplicationValue({ value }) {
  if (value == null || value === '') return <span className="any-muted">{t('未提供')}</span>;
  if (typeof value === 'boolean') return t(value ? '是' : '否');
  if (typeof value !== 'object') return <span className="any-value-text">{String(value)}</span>;
  if (Array.isArray(value))
    return value.length ? (
      <ul className="any-value-list">
        {value.map((item, index) => (
          <li key={index}>
            <ApplicationValue value={item} />
          </li>
        ))}
      </ul>
    ) : (
      t('无')
    );

  const fields = Object.entries(value).filter(([, item]) => item !== undefined);
  if (!fields.length) return t('无');
  return (
    <dl className="any-value-fields">
      {fields.map(([key, item]) => (
        <div
          key={key}
          className={
            item !== null && typeof item === 'object'
              ? 'any-value-group'
              : ['summary', 'description', 'content'].includes(key)
                ? 'any-value-paragraph'
                : undefined
          }
        >
          <dt>{labels.has(key) ? t(labels.get(key)) : key}</dt>
          <dd>
            <ApplicationValue value={item} />
          </dd>
        </div>
      ))}
    </dl>
  );
}
