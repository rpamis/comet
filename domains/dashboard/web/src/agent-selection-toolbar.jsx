import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  CheckOutlined,
  ExclamationCircleOutlined,
  CopyOutlined,
  CommentOutlined,
  EditOutlined,
} from '@ant-design/icons';
import { t } from './dashboard-i18n.js';
const viewportMargin = 10;
const defaultToolbarWidth = 264;
const selector = '.dashboard-agent-message-body';
function nodeToElement(node) {
  if (!node) return null;
  return node.nodeType === window.Node.ELEMENT_NODE ? node : node.parentElement;
}
function isContainerVisible(node) {
  if (!node.isConnected || node.closest('[hidden], [inert]')) return false;
  const rect = node.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}
function readSelectionRect(range) {
  const rect = range.getBoundingClientRect();
  if (rect.width > 0 || rect.height > 0) return rect;
  const first = Array.from(range.getClientRects()).find(
    (item) => item.width > 0 || item.height > 0,
  );
  return first ?? null;
}
export function SelectionToolbar({ containerRef, onQuote }) {
  const [state, setState] = useState(null);
  const [clampedLeft, setClampedLeft] = useState();
  const [copyStatus, setCopyStatus] = useState();
  const toolbarRef = useRef(null);
  const copyTimer = useRef(undefined);
  const rafId = useRef(undefined);
  useEffect(
    () => () => {
      clearTimeout(copyTimer.current);
      if (rafId.current !== undefined) cancelAnimationFrame(rafId.current);
    },
    [],
  );
  useEffect(() => {
    const evaluate = () => {
      const container = containerRef.current;
      if (!container || !isContainerVisible(container)) {
        setState(null);
        return;
      }
      const selection = window.getSelection();
      if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
        setState(null);
        return;
      }
      const text = selection.toString().trim();
      if (!text) {
        setState(null);
        return;
      }
      const anchorEl = nodeToElement(selection.anchorNode);
      const focusEl = nodeToElement(selection.focusNode);
      if (!anchorEl || !focusEl || !container.contains(anchorEl) || !container.contains(focusEl)) {
        setState(null);
        return;
      }
      if (!anchorEl.closest(selector) || anchorEl.closest(selector) !== focusEl.closest(selector)) {
        setState(null);
        return;
      }
      const range = selection.getRangeAt(0);
      const rect = readSelectionRect(range);
      if (!rect || rect.bottom < 0 || rect.top > window.innerHeight) {
        setState(null);
        return;
      }
      const placement = rect.top < 58 ? 'bottom' : 'top';
      const top = placement === 'top' ? rect.top - 10 : rect.bottom + 10;
      const anchorX = rect.left + rect.width / 2;
      setCopyStatus(undefined);
      setState({
        text,
        anchorX,
        top,
        placement,
      });
    };
    const scheduleEvaluate = () => {
      if (rafId.current !== undefined) cancelAnimationFrame(rafId.current);
      rafId.current = requestAnimationFrame(() => {
        rafId.current = undefined;
        evaluate();
      });
    };
    const onPointerDown = (event) => {
      if (toolbarRef.current?.contains(event.target)) return;
      setState(null);
    };
    const onKeyDown = (event) => {
      if (event.key !== 'Escape') return;
      setState((current) => {
        if (!current) return null;
        event.preventDefault();
        event.stopPropagation();
        window.getSelection()?.removeAllRanges();
        return null;
      });
    };
    const onScroll = () => {
      setState((current) => {
        if (!current) return null;
        scheduleEvaluate();
        return current;
      });
    };
    const container = containerRef.current;
    document.addEventListener('selectionchange', scheduleEvaluate);
    document.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('resize', scheduleEvaluate);
    container?.addEventListener('mouseup', evaluate);
    container?.addEventListener('keyup', scheduleEvaluate);
    container?.addEventListener('scroll', onScroll, true);
    return () => {
      if (rafId.current !== undefined) cancelAnimationFrame(rafId.current);
      document.removeEventListener('selectionchange', scheduleEvaluate);
      document.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('resize', scheduleEvaluate);
      container?.removeEventListener('mouseup', evaluate);
      container?.removeEventListener('keyup', scheduleEvaluate);
      container?.removeEventListener('scroll', onScroll, true);
    };
  }, [containerRef]);
  useLayoutEffect(() => {
    if (!state) {
      setClampedLeft(undefined);
      return;
    }
    const width = toolbarRef.current?.getBoundingClientRect().width || defaultToolbarWidth;
    const half = width / 2;
    const minLeft = Math.min(window.innerWidth / 2, viewportMargin + half);
    const maxLeft = Math.max(window.innerWidth / 2, window.innerWidth - viewportMargin - half);
    setClampedLeft(Math.min(maxLeft, Math.max(minLeft, state.anchorX)));
  }, [state, copyStatus]);
  if (!state) return null;
  function dismiss() {
    window.getSelection()?.removeAllRanges();
    setState(null);
  }
  function quote(revise) {
    onQuote(state.text, revise);
    dismiss();
  }
  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(state.text);
      setCopyStatus('copied');
    } catch {
      setCopyStatus('failed');
    }
    clearTimeout(copyTimer.current);
    copyTimer.current = setTimeout(() => {
      setCopyStatus(undefined);
      dismiss();
    }, 1200);
  }
  const left =
    clampedLeft ??
    Math.min(
      Math.max(viewportMargin + defaultToolbarWidth / 2, state.anchorX),
      Math.max(
        viewportMargin + defaultToolbarWidth / 2,
        window.innerWidth - viewportMargin - defaultToolbarWidth / 2,
      ),
    );
  return createPortal(
    <div
      ref={toolbarRef}
      className="dashboard-agent-selection-toolbar"
      role="toolbar"
      aria-label={t('划词操作')}
      data-placement={state.placement}
      style={{ left: `${Math.round(left)}px`, top: `${Math.round(state.top)}px` }}
      onMouseDown={(event) => event.preventDefault()}
    >
      <button
        type="button"
        className="dashboard-agent-selection-action"
        onClick={() => quote(false)}
      >
        <CommentOutlined aria-hidden />
        {t('引用追问')}
      </button>
      <button
        type="button"
        className="dashboard-agent-selection-action"
        onClick={() => quote(true)}
      >
        <EditOutlined aria-hidden />
        {t('要求修改')}
      </button>
      <button
        type="button"
        className="dashboard-agent-selection-action"
        data-state={copyStatus}
        onClick={() => void handleCopy()}
      >
        {copyStatus === 'copied' ? (
          <CheckOutlined aria-hidden="true" />
        ) : copyStatus === 'failed' ? (
          <ExclamationCircleOutlined aria-hidden="true" />
        ) : (
          <CopyOutlined aria-hidden="true" />
        )}
        <span>
          {copyStatus === 'copied'
            ? t('消息已复制')
            : copyStatus === 'failed'
              ? t('复制失败')
              : t('复制选中内容')}
        </span>
      </button>
      <span className="dashboard-agent-sr" role="status">
        {copyStatus === 'copied' ? t('消息已复制') : copyStatus === 'failed' ? t('复制失败') : ''}
      </span>
    </div>,
    document.body,
  );
}
