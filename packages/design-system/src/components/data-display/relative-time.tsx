import * as React from "react";
import { cn } from "../../lib/utils";

/** Intl.RelativeTimeFormat 出文案，绝对时间放 title，刷新间隔随时长放宽 */

const DIVISIONS: Array<{ amount: number; unit: Intl.RelativeTimeFormatUnit }> = [
  { amount: 60, unit: "second" },
  { amount: 60, unit: "minute" },
  { amount: 24, unit: "hour" },
  { amount: 7, unit: "day" },
  { amount: 4.34524, unit: "week" },
  { amount: 12, unit: "month" },
  { amount: Number.POSITIVE_INFINITY, unit: "year" },
];

function formatRelative(value: Date, now: number, locale?: string): string {
  const formatter = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  let duration = (value.getTime() - now) / 1000;

  for (const division of DIVISIONS) {
    if (Math.abs(duration) < division.amount) {
      return formatter.format(Math.round(duration), division.unit);
    }
    duration /= division.amount;
  }
  return formatter.format(Math.round(duration), "year");
}

/** Re-render cadence: sub-minute values need seconds, older ones do not. */
function nextDelay(value: Date, now: number): number {
  const seconds = Math.abs((now - value.getTime()) / 1000);
  if (seconds < 60) return 1000;
  if (seconds < 3600) return 30_000;
  if (seconds < 86_400) return 300_000;
  return 3_600_000;
}

export interface RelativeTimeProps
  extends Omit<React.TimeHTMLAttributes<HTMLTimeElement>, "dateTime"> {
  /** The instant to describe. */
  value: Date | string | number;
  /** BCP 47 locale. Defaults to the browser's. */
  locale?: string;
  /** Re-render on a timer. Off for static archives. */
  live?: boolean;
}

export const RelativeTime = React.forwardRef<HTMLTimeElement, RelativeTimeProps>(
  ({ className, value, locale, live = true, ...props }, ref) => {
    const date = React.useMemo(
      () => (value instanceof Date ? value : new Date(value)),
      [value],
    );
    const [now, setNow] = React.useState(() => Date.now());

    React.useEffect(() => {
      if (!live) return;
      let timer: ReturnType<typeof setTimeout>;
      const tick = () => {
        const current = Date.now();
        setNow(current);
        timer = setTimeout(tick, nextDelay(date, current));
      };
      // 首次延迟必须现读 Date.now()，用 state 会每次 tick 重置成 1 秒
      timer = setTimeout(tick, nextDelay(date, Date.now()));
      return () => clearTimeout(timer);
    }, [date, live]);

    return (
      <time
        ref={ref}
        dateTime={date.toISOString()}
        title={date.toLocaleString(locale)}
        className={cn("tabular-nums", className)}
        {...props}
      >
        {formatRelative(date, now, locale)}
      </time>
    );
  },
);
RelativeTime.displayName = "RelativeTime";
