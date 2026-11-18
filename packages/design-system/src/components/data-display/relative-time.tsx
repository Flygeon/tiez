import * as React from "react";
import { cn } from "../../lib/utils";

/**
 * RelativeTime — "3 分钟前" with the absolute timestamp always reachable.
 *
 * Intl.RelativeTimeFormat does the wording (so the locale is the browser's, not
 * a hand-written lookup table), and <time dateTime> carries the machine-readable
 * instant. The absolute value goes in `title` rather than a tooltip so it works
 * on touch and without a provider.
 *
 * Ticks on an interval that widens with age: a timestamp 3 days old does not
 * need a re-render every second, and a list of 50 of them would otherwise
 * schedule 50 timers that mostly do nothing visible.
 */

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
      // The first delay is read from the clock, not from `now`: depending on
      // the state value here would restart the timer on every tick and pin the
      // cadence to one second forever.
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
