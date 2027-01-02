import { useLayoutEffect, useRef } from 'react';

export function useDrawerFocus(open) {
  const panelRef = useRef(null);
  const trigger = useRef(null);
  useLayoutEffect(() => {
    if (open) trigger.current = document.activeElement;
  }, [open]);
  const afterOpenChange = (visible) => {
    if (visible) return;
    const active = document.activeElement;
    // 关闭动画期间用户可能已经聚焦其他控件，保留这次选择。
    if (active === document.body || panelRef.current?.closest('.ant-drawer')?.contains(active))
      trigger.current?.focus({ preventScroll: true });
    trigger.current = null;
  };

  return { panelRef, focusable: { focusTriggerAfterClose: false }, afterOpenChange };
}
