import { t, localized } from './dashboard-i18n.js';
const PHASE_PRESENTATIONS = localized({
  open: { label: '已启动', tone: 'neutral', running: false },
  design: { label: '设计中', tone: 'info', running: true },
  build: { label: '构建中', tone: 'info', running: true },
  archive: { label: '可归档', tone: 'ok', running: false },
});

const VERIFY_PRESENTATIONS = localized({
  pass: { label: '验收通过', tone: 'ok', running: false },
  fail: { label: '验证失败', tone: 'danger', running: false },
  pending: { label: '等待验证', tone: 'warn', running: false },
  unknown: { label: '验证状态未知', tone: 'neutral', running: false },
});

// Scheduled work, pending verification and informational notices do not block the Supervisor.
export function classicSupervisorBlockers(change) {
  const children = change.supervisorChild ? [change.supervisorChild] : (change.children ?? []);
  return [
    ...(change.risks ?? [])
      .filter(
        (risk) =>
          risk.level === 'error' ||
          [
            'MISSING_SUPERVISOR_PLAN',
            'MISSING_SUPERVISOR_CHILD',
            'SUPERVISOR_UNAVAILABLE',
          ].includes(risk.code),
      )
      .map((risk) => t(risk.message)),
    ...children
      .filter((item) => item.status === 'blocked')
      .map((item) => item.name + ' · ' + (item.message || t('子变更需要处理阻塞。'))),
  ];
}

export function classicChangeStatusPresentation(change) {
  if (change.status === 'archived') {
    return { label: t('已归档'), tone: 'neutral', running: false };
  }

  if (change.children?.some((child) => child.status === 'blocked'))
    return { label: t('已阻塞'), tone: 'danger', running: false };
  if (change.phase === 'verify') {
    return (
      VERIFY_PRESENTATIONS[change.verify?.result] ?? {
        label: t('验证状态未知'),
        tone: 'neutral',
        running: false,
      }
    );
  }

  return (
    PHASE_PRESENTATIONS[change.phase] ?? {
      label: t('状态未知'),
      tone: 'neutral',
      running: false,
    }
  );
}

export function isClassicPhaseRunning(change) {
  return classicChangeStatusPresentation(change).running;
}
