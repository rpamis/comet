import { useEffect, useLayoutEffect, useState } from 'react';

const GLASS_STORAGE_KEY = 'comet-dashboard-glass';

function readGlass() {
  try {
    return localStorage.getItem(GLASS_STORAGE_KEY) !== 'false';
  } catch {
    return true;
  }
}

export function useDashboardGlass({ embedded = false, themeRoot = null, initialGlass } = {}) {
  const [glass, setGlass] = useState(() => (embedded ? true : (initialGlass ?? readGlass())));
  const updateGlass = (enabled) => {
    setGlass(enabled);
    if (embedded) return;
    if (window.cometDesktop?.setGlass) {
      void window.cometDesktop.setGlass(enabled).catch(() => {});
      return;
    }
    try {
      localStorage.setItem(GLASS_STORAGE_KEY, String(enabled));
    } catch {
      // Storage may be unavailable. Keep the preference for this session.
    }
  };
  useLayoutEffect(() => {
    const root = embedded ? themeRoot : document.documentElement;
    if (!root) return undefined;
    root.toggleAttribute('data-dashboard-glass', glass);
    return () => root.removeAttribute('data-dashboard-glass');
  }, [embedded, themeRoot, glass]);

  useEffect(() => {
    if (embedded || window.cometDesktop?.setGlass) return undefined;
    const sync = (event) => {
      if (event.key === GLASS_STORAGE_KEY || event.key === null) setGlass(readGlass());
    };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, [embedded]);

  return { glass, updateGlass };
}
