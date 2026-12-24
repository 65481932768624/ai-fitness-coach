/**
 * AnimatedNumber —— 60fps 丝滑缓动滚动数字组件（Apple Health / Whoop 同款动态数值感）。
 * 当拖动身高体重滑条、切换性别、记录饮水或打卡餐食时，卡路里和克重自然滚动到位。
 */
import { useEffect, useRef, useState } from 'react';

export function AnimatedNumber({
  value,
  duration = 280,
  decimals = 0,
  className = '',
  suffix = '',
}: {
  value: number;
  duration?: number;
  decimals?: number;
  className?: string;
  suffix?: string;
}): JSX.Element {
  const [display, setDisplay] = useState(value);
  const prevRef = useRef(value);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    const startVal = prevRef.current;
    const diff = value - startVal;
    if (Math.abs(diff) < 0.001) {
      setDisplay(value);
      return;
    }

    const startTime = performance.now();
    const tick = (now: number) => {
      const elapsed = now - startTime;
      const t = Math.min(1, elapsed / duration);
      // easeOutExpo
      const eased = t === 1 ? 1 : 1 - Math.pow(2, -10 * t);
      const curr = startVal + diff * eased;
      setDisplay(curr);
      if (t < 1) {
        rafRef.current = requestAnimationFrame(tick);
      } else {
        prevRef.current = value;
        setDisplay(value);
      }
    };

    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      prevRef.current = value;
    };
  }, [value, duration]);

  const formatted =
    decimals > 0
      ? display.toFixed(decimals)
      : Math.round(display).toString();

  return (
    <span className={`num ${className}`}>
      {formatted}
      {suffix}
    </span>
  );
}
