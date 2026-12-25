import type { TaskSectionSummary, TasksSummary } from './types.js';

/**
 * Parse a `tasks.md` file into structured progress data.
 *
 * Rules:
 *  - Markdown headings (`#` ~ `######`) become section titles. Tasks without
 *    a preceding heading land in a default section called `Tasks`.
 *  - Checkboxes (`- [x]`, `- [X]`, `- [ ]`) at any indentation count.
 *  - Headings with no checkboxes are skipped.
 *  - Section status: `done` when completed === total > 0, `active` when
 *    completed > 0 and < total, otherwise `pending`.
 */
export function parseTasksMarkdown(content: string): TasksSummary {
  if (!content || !content.trim()) {
    return { completed: 0, total: 0, incomplete: [], sections: [] };
  }

  const lines = content.split(/\r?\n/u);
  const sections: TaskSectionSummary[] = [];
  const incomplete: string[] = [];
  let completed = 0;
  let total = 0;

  let currentTitle: string | null = null;
  let currentSection: TaskSectionSummary | null = null;

  const ensureCurrentSection = (): TaskSectionSummary => {
    if (currentSection) return currentSection;
    const title = currentTitle ?? 'Tasks';
    currentSection = { title, completed: 0, total: 0, status: 'pending' };
    sections.push(currentSection);
    return currentSection;
  };

  for (const rawLine of lines) {
    const headingMatch = rawLine.match(/^(#{1,6})\s+(.+?)\s*$/u);
    if (headingMatch) {
      currentTitle = headingMatch[2].trim();
      currentSection = null;
      const placeholder: TaskSectionSummary = {
        title: currentTitle,
        completed: 0,
        total: 0,
        status: 'pending',
      };
      sections.push(placeholder);
      currentSection = placeholder;
      continue;
    }

    const checkboxMatch = rawLine.match(/^\s*[-*+]\s+\[( |x|X)\]\s*(.*)$/u);
    if (!checkboxMatch) continue;

    const section = ensureCurrentSection();
    const isDone = checkboxMatch[1] === 'x' || checkboxMatch[1] === 'X';
    const text = checkboxMatch[2].trim();

    section.total += 1;
    total += 1;
    if (isDone) {
      section.completed += 1;
      completed += 1;
    } else if (text) {
      incomplete.push(text);
    }
  }

  for (const section of sections) {
    if (section.total === 0) {
      section.status = 'pending';
    } else if (section.completed === section.total) {
      section.status = 'done';
    } else if (section.completed === 0) {
      section.status = 'pending';
    } else {
      section.status = 'active';
    }
  }

  return {
    completed,
    total,
    incomplete,
    sections: sections.filter((section) => section.total > 0),
  };
}
