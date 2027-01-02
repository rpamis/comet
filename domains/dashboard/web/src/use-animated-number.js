import { useEffect, useRef, useState } from 'react';

/** 首次进入或切换对象从零开始，轮询更新沿用当前读数。 */
export function useAnimatedNumber(target, duration = 800, resetKey) {
  const [value, setValue] = useState(0);
  const current = useRef(0);
  const previousKey = useRef(resetKey);

  useEffect(() => {
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const from = previousKey.current === resetKey ? current.current : 0;
    previousKey.current = resetKey;
    const update = (next) => {
      current.current = next;
      setValue(next);
    };
    if (motion.matches || from === target || duration <= 0) {
      update(target);
      return;
    }

    const startedAt = performance.now();
    let frame;
    const tick = (now) => {
      const t = Math.max(0, Math.min(1, (now - startedAt) / duration));
      update(from + (target - from) * (1 - (1 - t) ** 3));
      if (t < 1) frame = requestAnimationFrame(tick);
    };
    const finish = () => {
      cancelAnimationFrame(frame);
      update(target);
    };
    update(from);
    frame = requestAnimationFrame(tick);
    motion.addEventListener('change', finish, { once: true });
    return () => {
      motion.removeEventListener('change', finish);
      cancelAnimationFrame(frame);
    };
  }, [duration, resetKey, target]);

  return value;
}
