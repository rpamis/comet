import { memo, useMemo, useRef, useState, useEffect } from 'react';
import { Button, Segmented, Empty } from 'antd';
import { ArrowDownOutlined, ArrowUpOutlined } from '@ant-design/icons';
import { diffLines } from 'diff';
import hljs from 'highlight.js/lib/core';
import ts from 'highlight.js/lib/languages/typescript';
import css from 'highlight.js/lib/languages/css';
import xml from 'highlight.js/lib/languages/xml';
import json from 'highlight.js/lib/languages/json';
import python from 'highlight.js/lib/languages/python';
import { GitLoadState, useGitPreview } from './git-review.jsx';
import { t } from './dashboard-i18n.js';
import { useDashboardLanguage } from './dashboard-language.jsx';

const syntax = hljs.newInstance();
for (const [id, grammar] of Object.entries({ ts, css, xml, json, python }))
  syntax.registerLanguage(id, grammar);

function splitLines(value) {
  if (!value) return [];
  const lines = value.split('\n');
  if (lines.at(-1) === '') lines.pop();
  return lines;
}

function compare(before, after) {
  const parts = diffLines(before, after, { timeout: 250 });
  if (!parts) return null;
  let old = 0,
    next = 0;
  const rows = [];
  for (const part of parts) {
    for (const line of splitLines(part.value)) {
      rows.push({
        text: line,
        old: part.added ? null : ++old,
        next: part.removed ? null : ++next,
        kind: part.added ? 'add' : part.removed ? 'remove' : '',
      });
    }
  }
  return {
    rows,
    added: rows.length - old,
    removed: rows.length - next,
  };
}

function displayRows(rows, split) {
  const result = [];
  for (let i = 0; i < rows.length;) {
    if (!rows[i].kind) {
      const row = rows[i++];
      result.push({ left: row, right: split ? row : null });
      continue;
    }
    const from = i;
    while (i < rows.length && rows[i].kind) i++;
    const block = rows.slice(from, i);
    if (!split) block.forEach((left, j) => result.push({ left, start: j === 0 }));
    else {
      const minus = block.filter((row) => row.kind === 'remove');
      const plus = block.filter((row) => row.kind === 'add');
      for (let j = 0; j < Math.max(minus.length, plus.length); j++)
        result.push({ left: minus[j], right: plus[j], start: j === 0 });
    }
  }
  return result;
}

const Source = memo(function Source({ text, language }) {
  if (typeof language !== 'string' || !text || text.length > 800) return <span>{text}</span>;
  // Only render escaped markup from the bundled highlight.js grammars.
  return (
    <span
      dangerouslySetInnerHTML={{
        __html: syntax.highlight(text, { language, ignoreIllegals: true }).value,
      }}
    />
  );
});

function Line({ row, mode, side, language }) {
  const kind = row?.kind;
  return (
    <div className="git-line" data-kind={row ? kind : 'blank'}>
      {mode === 'inline' && <i>{row?.old}</i>}
      <i>{side === 'left' ? row?.old : row?.next}</i>
      <b>{kind === 'add' ? '+' : kind === 'remove' ? '−' : ''}</b>
      <Source language={language} text={row?.text} />
    </div>
  );
}

function Editor({ data, file, commit, mode, setMode }) {
  useDashboardLanguage();
  const [selectedLayer, setLayer] = useState('all');
  const layer = data.index === undefined ? 'all' : selectedLayer;
  const view = useRef(null);
  const before = (layer === 'work' ? data.index : data.before).replace(/\r\n/g, '\n');
  const after = (layer === 'stage' ? data.index : data.after).replace(/\r\n/g, '\n');
  const diff = useMemo(() => compare(before, after), [before, after]);
  const split = mode === 'split';
  const raw = mode === 'file';
  const deleted = file.status?.includes('D') && !after;
  const language = {
    ts: 'ts',
    tsx: 'ts',
    jsx: 'ts',
    js: 'ts',
    mjs: 'ts',
    cjs: 'ts',
    css: 'css',
    html: 'xml',
    xml: 'xml',
    svg: 'xml',
    json: 'json',
    py: 'python',
  }[file.path.split('.').at(-1).toLowerCase()];
  const rows = useMemo(() => {
    if (raw)
      return splitLines(deleted ? before : after).map((text, i) => ({
        left: { text, next: i + 1, kind: '' },
      }));
    return diff ? displayRows(diff.rows, split) : [];
  }, [raw, deleted, before, after, diff, split]);
  const starts = useMemo(() => rows.flatMap((row, i) => (row.start ? [i] : [])), [rows]);
  const initial = starts[0] ?? 0;
  const [cursor, setCursor] = useState(null);
  const line = cursor?.rows === rows ? cursor.line : initial;
  const pageSize = 400;
  const page = Math.floor(line / pageSize);
  const offset = page * pageSize;
  const move = (step) => {
    const target =
      step > 0
        ? (starts.find((n) => n > line) ?? starts[0])
        : (starts.findLast((n) => n < line) ?? starts.at(-1));
    if (target !== undefined) setCursor({ rows, line: target });
  };
  useEffect(() => {
    const el = view.current;
    if (!el) return;
    const block = el.querySelector('[data-current]');
    el.scrollTop = block ? Math.max(0, block.offsetTop - el.offsetTop - 70) : 0;
    el.scrollLeft = 0;
  }, [line, rows]);
  return (
    <>
      <div className="git-editor-head">
        <span className="git-tab-name" title={file.path}>
          {file.path.split('/').at(-1)}
        </span>
        {diff && (
          <span className="git-numstat">
            <b>+{diff.added}</b> −{diff.removed}
          </span>
        )}
        {!raw && diff && diff.added + diff.removed > 0 && (
          <div className="git-jump">
            <Button
              type="text"
              size="small"
              icon={<ArrowUpOutlined />}
              title={t('上一处更改')}
              aria-label={t('上一处更改')}
              onClick={() => move(-1)}
            />
            <Button
              type="text"
              size="small"
              icon={<ArrowDownOutlined />}
              title={t('下一处更改')}
              aria-label={t('下一处更改')}
              onClick={() => move(1)}
            />
          </div>
        )}
        <Segmented
          size="small"
          value={mode}
          onChange={setMode}
          options={[
            { value: 'inline', label: t('差异') },
            { value: 'split', label: t('并排') },
            { value: 'file', label: t('完整文件') },
          ]}
        />
      </div>
      <div className="git-editor-path">
        <span title={file.path}>{file.path}</span>
        {data.index !== undefined && (
          <Segmented
            size="small"
            value={layer}
            onChange={setLayer}
            options={[
              { value: 'all', label: t('全部') },
              { value: 'stage', label: t('已暂存') },
              { value: 'work', label: t('未暂存') },
            ]}
          />
        )}
        <span>{t('只读')}</span>
      </div>
      {rows.length ? (
        <div ref={view} className="git-scroll" tabIndex={0} data-mode={mode}>
          {split && (
            <div className="git-versions">
              <span>− {commit ? commit + '^' : layer === 'work' ? t('已暂存') : 'HEAD'}</span>
              <span>+ {commit ?? (layer === 'stage' ? t('已暂存') : t('工作区状态'))}</span>
            </div>
          )}
          <div className="git-lines">
            {rows.slice(offset, offset + pageSize).map(({ left, right, start }, i) => (
              <div
                className="git-line-pair"
                data-current={(start && offset + i === line) || undefined}
                key={i}
              >
                <Line row={left} mode={mode} side={split ? 'left' : 'both'} language={language} />
                {split && <Line row={right} mode={mode} side="right" language={language} />}
              </div>
            ))}
          </div>
        </div>
      ) : (
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description={!diff ? t('无法预览此文件或提交') : t('空文件')}
        />
      )}
      {rows.length > pageSize && (
        <div className="git-pages">
          <Button
            size="small"
            type="text"
            disabled={!page}
            onClick={() => setCursor({ rows, line: offset - pageSize })}
          >
            {t('上一页')}
          </Button>
          <span>
            {page + 1} / {Math.ceil(rows.length / pageSize)}
          </span>
          <Button
            size="small"
            type="text"
            disabled={offset + pageSize >= rows.length}
            onClick={() => setCursor({ rows, line: offset + pageSize })}
          >
            {t('下一页')}
          </Button>
        </div>
      )}
    </>
  );
}

export default function GitCodePane({ projectId, demo, commit, file, mode, setMode, git }) {
  const request = useGitPreview(projectId, demo, commit, file.path, git);
  return typeof request.data?.before === 'string' && typeof request.data?.after === 'string' ? (
    <Editor file={file} data={request.data} commit={commit} mode={mode} setMode={setMode} />
  ) : (
    <GitLoadState request={request.data ? { ...request, error: true } : request} />
  );
}
