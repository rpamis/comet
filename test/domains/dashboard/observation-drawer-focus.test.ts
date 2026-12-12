// @vitest-environment jsdom

import { act, createElement, type Ref, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ApplicationObservationDrawer,
  ApplicationRecordInspector,
} from '../../../domains/dashboard/web/src/application-record-inspector.jsx';

let drawerProps: {
  afterOpenChange: (visible: boolean) => void;
  focusable: { focusTriggerAfterClose: boolean };
};

vi.mock('antd', async (importOriginal) => ({
  ...(await importOriginal<typeof import('antd')>()),
  Drawer: (props: typeof drawerProps & { panelRef: Ref<HTMLElement>; children: ReactNode }) => {
    drawerProps = props;
    return createElement(
      'div',
      { className: 'ant-drawer' },
      createElement(
        'section',
        { ref: props.panelRef },
        createElement('button', { 'data-close': true }, 'Close'),
        props.children,
      ),
    );
  },
  Skeleton: () => createElement('span', null, 'Loading'),
}));

let container: HTMLDivElement;
let root: Root;
let trigger: HTMLButtonElement;
let nextControl: HTMLInputElement;
const pending = { title: 'Evidence', loading: true };

function render(data: typeof pending | null) {
  act(() => root.render(createElement(ApplicationObservationDrawer, { data, onClose: vi.fn() })));
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  trigger = document.createElement('button');
  nextControl = document.createElement('input');
  document.body.append(trigger, nextControl, container);
  root = createRoot(container);
  render(null);
  trigger.focus();
  render(pending);
  container.querySelector<HTMLButtonElement>('[data-close]')!.focus();
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  trigger.remove();
  nextControl.remove();
  vi.unstubAllGlobals();
});

it('groups step status with the title and shows the shared evidence version once', () => {
  const onEvidence = vi.fn();
  const evidence = [
    { kind: 'local', status: 'passed', version: '2.1.0', summary: 'Local checks' },
    {
      kind: 'model',
      status: 'stale',
      version: '2.0.0',
      sourceRunId: 'review-one',
      summary: 'Previous validation',
    },
    { kind: 'host', status: 'not-recorded', version: '2.1.0', summary: 'No report' },
  ];
  act(() =>
    root.render(
      createElement(ApplicationRecordInspector, {
        detail: { application: { version: '2.1.0' }, evidence, artifacts: [] },
        record: {
          id: 'approval',
          stepId: 'approve',
          title: 'Publish',
          type: 'ask_user',
          sequence: 3,
          status: 'waiting',
          kind: 'decision',
          attempt: null,
        },
        definitionStep: null,
        onChild: vi.fn(),
        onArtifact: vi.fn(),
        onEvidence,
        onEvidenceTab: vi.fn(),
        onAttempt: vi.fn(),
        children: createElement('div', { className: 'any-step-extra' }, 'History'),
      }),
    ),
  );
  expect(container.querySelector('.any-step-title h3')?.textContent).toBe('Publish');
  expect(container.querySelector('.any-step-title .ant-tag')).not.toBeNull();
  expect(container.querySelector('.any-step-meta')?.textContent).toContain('#3');
  expect(container.querySelectorAll('.any-step-meta > span')).toHaveLength(2);
  expect(container.querySelector('.any-step-extra + .any-step-evidence')).not.toBeNull();
  expect(container.textContent?.match(/v2\.1\.0/gu)).toHaveLength(1);
  expect(container.textContent).toContain('v2.0.0 · review-one');
  const rows = container.querySelectorAll<HTMLButtonElement>('.any-evidence-card');
  expect(rows).toHaveLength(3);
  rows[1].click();
  expect(onEvidence).toHaveBeenCalledWith(evidence[1]);
});

describe('Application observation drawer focus', () => {
  it.each(['drawer', 'body'])(
    'restores the trigger when closing leaves focus on the %s',
    (target) => {
      render(null);
      if (target === 'body') (document.activeElement as HTMLElement).blur();
      expect(drawerProps.focusable.focusTriggerAfterClose).toBe(false);
      drawerProps.afterOpenChange(false);
      expect(document.activeElement).toBe(trigger);
    },
  );

  it('preserves the next control focused before the closing animation ends', () => {
    render(null);
    nextControl.focus();
    drawerProps.afterOpenChange(false);
    expect(document.activeElement).toBe(nextControl);
  });

  it('retains the original trigger when evidence updates while the drawer is open', () => {
    render({ ...pending, title: 'Updated evidence' });
    drawerProps.afterOpenChange(true);
    expect(document.activeElement).toBe(container.querySelector('[data-close]'));
    render(null);
    drawerProps.afterOpenChange(false);
    expect(document.activeElement).toBe(trigger);
  });
});
