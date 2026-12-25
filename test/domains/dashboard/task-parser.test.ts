import { describe, expect, it } from 'vitest';
import { parseTasksMarkdown } from '../../../domains/dashboard/task-parser.js';

describe('parseTasksMarkdown', () => {
  it('returns empty summary for missing or blank content', () => {
    expect(parseTasksMarkdown('')).toEqual({
      completed: 0,
      total: 0,
      incomplete: [],
      sections: [],
    });
  });

  it('parses checkboxes under the default section when no headings exist', () => {
    const md = ['- [x] First done', '- [ ] Second todo', '- [X] Third done'].join('\n');

    const result = parseTasksMarkdown(md);

    expect(result.completed).toBe(2);
    expect(result.total).toBe(3);
    expect(result.incomplete).toEqual(['Second todo']);
    expect(result.sections).toEqual([{ title: 'Tasks', completed: 2, total: 3, status: 'active' }]);
  });

  it('groups tasks under preceding markdown headings', () => {
    const md = [
      '## Command Entry',
      '- [x] Wire CLI',
      '- [x] Register option',
      '',
      '## Dashboard API',
      '- [x] Implement endpoint',
      '- [ ] Document payload',
      '- [ ] Add error path',
      '',
      '## Refresh Flow',
      '- [ ] Manual refresh button',
    ].join('\n');

    const result = parseTasksMarkdown(md);

    expect(result.completed).toBe(3);
    expect(result.total).toBe(6);
    expect(result.incomplete).toEqual([
      'Document payload',
      'Add error path',
      'Manual refresh button',
    ]);
    expect(result.sections).toEqual([
      { title: 'Command Entry', completed: 2, total: 2, status: 'done' },
      { title: 'Dashboard API', completed: 1, total: 3, status: 'active' },
      { title: 'Refresh Flow', completed: 0, total: 1, status: 'pending' },
    ]);
  });

  it('skips sections with no checkboxes', () => {
    const md = ['## Scope Review', 'Some narrative.', '', '## Inventory', '- [ ] Listing'].join(
      '\n',
    );

    const result = parseTasksMarkdown(md);

    expect(result.sections).toEqual([
      { title: 'Inventory', completed: 0, total: 1, status: 'pending' },
    ]);
  });

  it('handles nested checkboxes with arbitrary indentation', () => {
    const md = [
      '## Plan',
      '- [x] Top-level done',
      '    - [ ] Nested undone',
      '  - [x] Nested done',
    ].join('\n');

    const result = parseTasksMarkdown(md);

    expect(result.completed).toBe(2);
    expect(result.total).toBe(3);
    expect(result.incomplete).toEqual(['Nested undone']);
    expect(result.sections[0]).toEqual({
      title: 'Plan',
      completed: 2,
      total: 3,
      status: 'active',
    });
  });

  it('skips empty parent headings', () => {
    const md = ['# Top', '## Sub A', '- [ ] task one', '## Sub B', '- [x] task two'].join('\n');

    const result = parseTasksMarkdown(md);

    expect(result.sections).toEqual([
      { title: 'Sub A', completed: 0, total: 1, status: 'pending' },
      { title: 'Sub B', completed: 1, total: 1, status: 'done' },
    ]);
  });

  it('strips trailing checkbox text but preserves inline punctuation', () => {
    const md = ['- [ ] Implement `/api/dashboard` endpoint (P0)'].join('\n');

    const result = parseTasksMarkdown(md);

    expect(result.incomplete).toEqual(['Implement `/api/dashboard` endpoint (P0)']);
  });

  it('counts three completed child groups under an empty parent as 3 of 3', () => {
    const md = [
      '# Parent',
      '## Group A',
      '- [x] a',
      '## Group B',
      '- [x] b',
      '## Group C',
      '- [x] c',
    ].join('\n');
    const result = parseTasksMarkdown(md);
    expect(result.completed).toBe(3);
    expect(result.total).toBe(3);
    expect(result.sections).toHaveLength(3);
    expect(result.sections.every((s) => s.total > 0)).toBe(true);
  });

  it('returns no sections for heading-only content', () => {
    const result = parseTasksMarkdown('# Only Heading');
    expect(result.sections).toEqual([]);
    expect(result.total).toBe(0);
  });

  it('keeps child groups and skips empty parents in mixed content', () => {
    const md = [
      '# Empty Parent',
      '## Real Group',
      '- [x] done',
      '# Another Empty',
      '## Second Group',
      '- [ ] todo',
    ].join('\n');
    const result = parseTasksMarkdown(md);
    expect(result.sections.map((s) => s.title)).toEqual(['Real Group', 'Second Group']);
  });
});
