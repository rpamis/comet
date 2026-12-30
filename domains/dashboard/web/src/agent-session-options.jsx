import React, { useState } from 'react';
import { Alert, Button, Modal, Select, Spin, Switch } from 'antd';
import { SettingOutlined } from '@ant-design/icons';
import { useAgentClient } from './dashboard-agent-data.js';
import { t } from './dashboard-i18n.js';

function choices(items) {
  const groups = new Map();
  const options = [];
  for (const { id, label, group, description } of items) {
    const item = { value: id, label, title: description ?? label };
    if (!group) options.push(item);
    else {
      if (!groups.has(group)) {
        const section = { label: group, options: [] };
        groups.set(group, section);
        options.push(section);
      }
      groups.get(group).options.push(item);
    }
  }
  return options;
}

function OptionField({ option, value, onChange }) {
  const { label, description, options } = option;
  const detail = options?.find((item) => item.id === value)?.description;
  return (
    <div className="agent-config-field">
      <strong>{label}</strong>
      {description && <span>{description}</span>}
      {options ? (
        <Select
          aria-label={label}
          value={value}
          options={choices(options)}
          onChange={onChange}
          virtual={false}
        />
      ) : (
        <Switch aria-label={label} checked={value} onChange={onChange} />
      )}
      {detail && <span>{detail}</span>}
    </div>
  );
}

export function AgentSessionOptions({ projectUrl, target, disabled, selected, active, onChange }) {
  const { request } = useAgentClient();
  const [open, setOpen] = useState(false);
  const [options, setOptions] = useState();
  const [draft, setDraft] = useState([]);
  const [failed, setFailed] = useState(false);
  async function load() {
    setOpen(true);
    setFailed(false);
    setOptions(undefined);
    try {
      const { options } = await request(projectUrl + '/config-options', target);
      setOptions(options);
      setDraft(
        selected.filter(({ id, value }) =>
          options.some(
            (option) =>
              option.id === id &&
              (option.options
                ? option.options.some((item) => item.id === value)
                : typeof value === 'boolean'),
          ),
        ),
      );
    } catch {
      setFailed(true);
    }
  }
  function change(option, value) {
    const { id, label, options } = option;
    const other = draft.filter((item) => item.id !== id);
    setDraft([
      ...other,
      { id, value, label: options?.find((item) => item.id === value)?.label ?? label },
    ]);
  }
  const summary = [
    ...selected,
    ...(active ?? []).filter((item) => !selected.some((row) => row.id === item.id)),
  ]
    .map((item) =>
      typeof item.value === 'boolean'
        ? (item.value ? '✓ ' : '✕ ') + (item.label ?? item.id)
        : (item.label ?? item.value),
    )
    .join(' · ');
  return (
    <>
      <Button
        className="agent-config-trigger"
        type="text"
        size="small"
        icon={<SettingOutlined />}
        onClick={load}
        disabled={disabled}
        title={summary || undefined}
      >
        <span>
          {t('ACP 会话设置')}
          {summary && ' · ' + summary}
        </span>
      </Button>
      <Modal
        title={t('ACP 会话设置')}
        open={open}
        onCancel={() => setOpen(false)}
        cancelText={t('取消')}
        okText={t('确认保存')}
        okButtonProps={{ disabled: disabled || !options }}
        onOk={() => {
          onChange(draft);
          setOpen(false);
        }}
      >
        {failed ? (
          <Alert
            type="error"
            title={t('连接检查失败')}
            action={<Button onClick={load}>{t('重试')}</Button>}
          />
        ) : !options ? (
          <Spin />
        ) : !options.length ? (
          <p>{t('当前后端没有提供可选设置。')}</p>
        ) : (
          <>
            <Alert
              showIcon
              type="warning"
              title={t('发送时应用所选设置。后端可能自动执行工具或修改文件。')}
            />
            {options.map((option) => (
              <OptionField
                key={option.id}
                option={option}
                value={draft.find((item) => item.id === option.id)?.value ?? option.currentValue}
                onChange={(value) => change(option, value)}
              />
            ))}
            <Button disabled={!draft.length} onClick={() => setDraft([])}>
              {t('沿用 CLI 配置')}
            </Button>
          </>
        )}
      </Modal>
    </>
  );
}
