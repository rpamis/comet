import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  ArrowUpOutlined,
  CopyOutlined,
  CheckOutlined,
  ExclamationCircleOutlined,
} from '@ant-design/icons';
import { t } from './dashboard-i18n.js';

export function ComposerInput({ textField, text, onChange, onSubmit }) {
  const composing = useRef(false);
  useLayoutEffect(() => {
    const area = textField.current;
    if (!area || window.CSS.supports('field-sizing', 'content')) return;
    area.style.height = 'auto';
    area.style.height = Math.min(area.scrollHeight, 175) + 'px';
  }, [text]);
  useLayoutEffect(() => {
    const area = textField.current;
    if (!area || window.CSS.supports('field-sizing', 'content')) return;
    let width = area.clientWidth;
    const observer = new ResizeObserver(() => {
      if (area.clientWidth !== width) {
        width = area.clientWidth;
        area.style.height = 'auto';
        area.style.height = Math.min(area.scrollHeight, 175) + 'px';
      }
    });
    observer.observe(area);
    return () => observer.disconnect();
  }, []);
  return (
    <textarea
      ref={textField}
      value={text}
      aria-label={t('给 Agent 发消息')}
      placeholder={t('给 Agent 发消息…')}
      onChange={(event) => onChange(event.target.value)}
      onCompositionStart={() => {
        composing.current = true;
      }}
      onCompositionEnd={() => {
        composing.current = false;
      }}
      onKeyDown={(event) => {
        const notComposing =
          !composing.current && !event.nativeEvent.isComposing && event.keyCode !== 229;
        if (event.key === 'Enter' && !event.shiftKey && notComposing) {
          event.preventDefault();
          void onSubmit();
        }
      }}
    />
  );
}

export function SendButton({ primaryStops, onStop, disabled }) {
  const label = t(primaryStops ? '停止' : '发送');
  return (
    <button
      type={primaryStops ? 'button' : 'submit'}
      title={label}
      aria-label={label}
      className="dashboard-agent-send"
      onClick={primaryStops ? onStop : undefined}
      disabled={disabled}
    >
      <span className="dashboard-agent-send-glyphs" aria-hidden="true">
        <span
          className="dashboard-agent-send-glyph dashboard-agent-send-glyph-arrow"
          data-visible={!primaryStops || undefined}
        >
          <ArrowUpOutlined />
        </span>
        <span
          className="dashboard-agent-send-glyph dashboard-agent-send-glyph-stop"
          data-visible={primaryStops || undefined}
        >
          <i />
        </span>
      </span>
    </button>
  );
}

export function ThinkingBubble({ label }) {
  return (
    <div className="dashboard-agent-thinking-bubble" role="status">
      <span className="dashboard-agent-thinking-dots" aria-hidden="true">
        <i />
        <i />
        <i />
      </span>
      <span className="dashboard-agent-sr">{label}</span>
    </div>
  );
}

export function CopyMessage({ text }) {
  const [status, setStatus] = useState();
  const reset = useRef();
  useEffect(() => () => clearTimeout(reset.current), []);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setStatus('copied');
    } catch {
      setStatus('failed');
    }
    clearTimeout(reset.current);
    reset.current = setTimeout(() => setStatus(undefined), 1600);
  }
  const feedback = status === 'copied' ? t('消息已复制') : status === 'failed' ? t('复制失败') : '';
  return (
    <>
      <button
        type="button"
        className="dashboard-agent-copy-message"
        aria-label={t('复制消息')}
        title={feedback || t('复制消息')}
        data-state={status}
        onClick={() => void copy()}
      >
        {status === 'failed' ? (
          <ExclamationCircleOutlined aria-hidden />
        ) : (
          <CopyOutlined aria-hidden />
        )}
        <CheckOutlined className="dashboard-agent-copy-message-check" aria-hidden />
      </button>
      <span className="dashboard-agent-sr" role="status">
        {feedback}
      </span>
    </>
  );
}
