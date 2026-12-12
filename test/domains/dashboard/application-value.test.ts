import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { ApplicationValue } from '../../../domains/dashboard/web/src/application-value.jsx';

it('renders proposal data as readable nested fields and lists without raw JSON', () => {
  const value = {
    input: { artifactRootRef: 'docs', name: 'dashboard-native-review' },
    outputs: { changes: ['a.md', 'b.md'], count: 0, complete: false },
    summary: 'First line\n<second>',
    custom: null,
  };
  const html = renderToStaticMarkup(createElement(ApplicationValue, { value }));
  expect(html).toContain('<dt>输入字段</dt>');
  expect(html).toContain('<dt>产物根目录</dt>');
  expect(html).toContain('dashboard-native-review');
  expect(html).toContain('<dt>输出字段</dt>');
  expect(html.match(/<li>/gu)).toHaveLength(2);
  expect(html).toContain('a.md');
  expect(html).toContain('b.md');
  expect(html).toContain('>0<');
  expect(html).toContain('>否<');
  expect(html).toContain('First line\n&lt;second&gt;');
  expect(html).toContain('未提供');
  expect(html).not.toMatch(/<pre|artifactRootRef|\{"input"/u);
});
