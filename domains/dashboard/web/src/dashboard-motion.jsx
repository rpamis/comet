import React, { useCallback, useLayoutEffect, useRef } from 'react';
import './dashboard-motion.css';

const presets = {
  fade: { duration: 180, offset: null, opacity: 0.65 },
  page: { duration: 280, offset: '0, 8px' },
  panel: { duration: 240, offset: '0, 6px' },
  tab: { duration: 200, offset: '0, 4px' },
  detail: { duration: 220, offset: '5px, 0' },
};

function measureOffsetWithin(element, ancestor) {
  let x = 0;
  let y = 0;
  let node = element;
  while (node && node !== ancestor) {
    x += node.offsetLeft;
    y += node.offsetTop;
    node = node.offsetParent;
  }
  if (node !== ancestor) return null;
  return { x, y, width: element.offsetWidth, height: element.offsetHeight };
}

/** 驱动侧栏单一选中底色与左侧指示条的 GPU 平滑滑动，兼容网页、桌面端、插件与缩放后的官网内嵌演示。 */
export function useSidebarIndicator(activeKey) {
  const navRef = useRef(null);
  const indicatorRef = useRef(null);

  useLayoutEffect(() => {
    const nav = navRef.current;
    const indicator = indicatorRef.current;
    if (!nav || !indicator) return undefined;

    let frame = 0;
    const sync = () => {
      const selected = nav.querySelector('.ant-menu-item-selected');
      const rect = selected ? measureOffsetWithin(selected, nav) : null;
      if (!rect || rect.width <= 0 || rect.height <= 0) {
        indicator.style.opacity = '0';
        delete nav.dataset.indicator;
        delete indicator.dataset.animate;
        return;
      }
      indicator.style.transform = `translate3d(${rect.x}px, ${rect.y}px, 0)`;
      indicator.style.width = `${rect.width}px`;
      indicator.style.height = `${rect.height}px`;
      indicator.style.opacity = '1';
      nav.dataset.indicator = 'ready';
      if (indicator.dataset.animate !== 'true') {
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(() => {
          indicator.dataset.animate = 'true';
        });
      }
    };

    sync();
    if (typeof ResizeObserver !== 'function') {
      return () => cancelAnimationFrame(frame);
    }
    const observer = new ResizeObserver(sync);
    observer.observe(nav);
    const selected = nav.querySelector('.ant-menu-item-selected');
    if (selected) observer.observe(selected);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [activeKey]);

  return { navRef, indicatorRef };
}

/** 仅随视图身份切换，保留 DOM、焦点和阅读状态；刷新数据不重播。 */
export function useDashboardMotion(motionKey, kind = 'panel', active = true) {
  const stop = useRef(null);
  return useCallback(
    (element) => {
      stop.current?.();
      stop.current = null;
      if (!element || !active || typeof element.animate !== 'function') return;
      const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
      if (preference.matches) return;
      const preset = presets[kind] ?? presets.panel;
      const animation = element.animate(
        preset.offset === null
          ? [{ opacity: preset.opacity ?? 0.85 }, { opacity: 1 }]
          : [
              { opacity: 0.58, transform: `translate(${preset.offset})` },
              { opacity: 1, transform: 'translate(0, 0)' },
            ],
        { duration: preset.duration, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
      );
      const reduce = () => {
        if (preference.matches) animation.cancel();
      };
      preference.addEventListener('change', reduce);
      const detach = () => preference.removeEventListener('change', reduce);
      animation.finished.then(detach, detach);
      stop.current = () => {
        detach();
        animation.cancel();
      };
    },
    [motionKey, kind, active],
  );
}

export function DashboardMotion({ motionKey, kind = 'tab', active = true, children }) {
  const ref = useDashboardMotion(motionKey, kind, active);
  return (
    <div ref={ref} className="dashboard-motion-surface" data-dashboard-motion={kind}>
      {children}
    </div>
  );
}
