import * as React from "react";
import { cn } from "../../lib/utils";

export interface LineChartPoint {
  /** 横轴刻度与提示框里显示的文字，如日期 */
  label: string;
  value: number;
}

export interface LineChartProps extends Omit<React.HTMLAttributes<HTMLDivElement>, "children"> {
  points: LineChartPoint[];
  /** 读屏与提示框里的数值名称，如「活跃成员」 */
  valueLabel: string;
  /** 数值格式化；默认千位以上压成 1.2K */
  formatValue?: (value: number) => string;
  /** 绘图区高度（px），宽度随容器 */
  height?: number;
}

const PAD = { top: 12, right: 12, bottom: 24, left: 40 };

function compact(value: number): string {
  if (Math.abs(value) >= 1000) return `${(value / 1000).toFixed(value % 1000 === 0 ? 0 : 1)}K`;
  return String(Math.round(value * 100) / 100);
}

/** 1/2/5×10ⁿ 的整洁刻度，最多约 4 格 */
function niceTicks(max: number): number[] {
  if (max <= 0) return [0, 1];
  const rough = max / 4;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((m) => m * power).find((s) => s >= rough) ?? power * 10;
  const top = Math.ceil(max / step) * step;
  const ticks: number[] = [];
  for (let v = 0; v <= top + step / 2; v += step) ticks.push(v);
  return ticks;
}

/**
 * 单序列折线图：2px 线、10% 面积、细网格、悬停十字线 + 提示框、键盘左右逐点。
 * 单序列不出图例（标题已说明）；数值表格由调用方另给，图不承担唯一信息来源。
 */
export const LineChart = React.forwardRef<HTMLDivElement, LineChartProps>(
  ({ points, valueLabel, formatValue = compact, height = 180, className, ...props }, ref) => {
    const boxRef = React.useRef<HTMLDivElement | null>(null);
    const [width, setWidth] = React.useState(0);
    const [active, setActive] = React.useState<number | null>(null);

    React.useImperativeHandle(ref, () => boxRef.current as HTMLDivElement);
    React.useLayoutEffect(() => {
      const node = boxRef.current;
      if (!node) return;
      const observer = new ResizeObserver(([entry]) => {
        if (entry) setWidth(entry.contentRect.width);
      });
      observer.observe(node);
      return () => observer.disconnect();
    }, []);

    const total = height + PAD.top + PAD.bottom;
    const innerW = Math.max(0, width - PAD.left - PAD.right);
    const ticks = niceTicks(Math.max(0, ...points.map((p) => p.value)));
    const top = ticks[ticks.length - 1] ?? 1;
    const x = (i: number) => PAD.left + (points.length <= 1 ? innerW / 2 : (i / (points.length - 1)) * innerW);
    const y = (v: number) => PAD.top + height - (v / top) * height;

    const line = points.map((p, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join("");
    const area =
      points.length > 0
        ? `${line}L${x(points.length - 1).toFixed(1)},${y(0)}L${x(0).toFixed(1)},${y(0)}Z`
        : "";
    // 横轴标签只放首、中、尾三处，避免挤在一起
    const labelIdx = [...new Set([0, Math.floor((points.length - 1) / 2), points.length - 1])].filter(
      (i) => i >= 0,
    );

    function pick(clientX: number) {
      const node = boxRef.current;
      if (!node || points.length === 0) return;
      const rel = clientX - node.getBoundingClientRect().left - PAD.left;
      const ratio = innerW > 0 ? rel / innerW : 0;
      setActive(Math.min(points.length - 1, Math.max(0, Math.round(ratio * (points.length - 1)))));
    }

    const current = active !== null ? points[active] : undefined;
    const last = points[points.length - 1];

    return (
      <div
        ref={boxRef}
        role="img"
        aria-label={
          last ? `${valueLabel}折线图，共 ${points.length} 个点，最新 ${last.label} 为 ${formatValue(last.value)}` : valueLabel
        }
        tabIndex={0}
        onKeyDown={(event) => {
          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
          event.preventDefault();
          const base = active ?? points.length - 1;
          setActive(Math.min(points.length - 1, Math.max(0, base + (event.key === "ArrowRight" ? 1 : -1))));
        }}
        onBlur={() => setActive(null)}
        onPointerMove={(event) => pick(event.clientX)}
        onPointerLeave={() => setActive(null)}
        className={cn(
          "relative w-full touch-none select-none rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          className,
        )}
        {...props}
      >
        {width > 0 ? (
          <svg width={width} height={total} className="block overflow-visible" aria-hidden>
            {ticks.map((tick) => (
              <g key={tick}>
                <line
                  x1={PAD.left}
                  x2={width - PAD.right}
                  y1={y(tick)}
                  y2={y(tick)}
                  className="stroke-border"
                  strokeWidth={1}
                />
                <text
                  x={PAD.left - 8}
                  y={y(tick)}
                  textAnchor="end"
                  dominantBaseline="middle"
                  className="fill-subtle-foreground font-mono text-2xs"
                >
                  {formatValue(tick)}
                </text>
              </g>
            ))}
            {labelIdx.map((i) => (
              <text
                key={i}
                x={x(i)}
                y={total - 6}
                textAnchor={i === 0 ? "start" : i === points.length - 1 ? "end" : "middle"}
                className="fill-subtle-foreground font-mono text-2xs"
              >
                {points[i]?.label}
              </text>
            ))}
            <path d={area} className="fill-primary" fillOpacity={0.1} />
            <path
              d={line}
              fill="none"
              className="stroke-primary"
              strokeWidth={2}
              strokeLinejoin="round"
              strokeLinecap="round"
            />
            {active !== null && current ? (
              <>
                <line
                  x1={x(active)}
                  x2={x(active)}
                  y1={PAD.top}
                  y2={PAD.top + height}
                  className="stroke-border-strong"
                  strokeWidth={1}
                />
                <circle
                  cx={x(active)}
                  cy={y(current.value)}
                  r={4}
                  className="fill-primary stroke-card"
                  strokeWidth={2}
                />
              </>
            ) : last ? (
              // 无悬停时只标末端点：最新值是这张图要说的事
              <circle
                cx={x(points.length - 1)}
                cy={y(last.value)}
                r={4}
                className="fill-primary stroke-card"
                strokeWidth={2}
              />
            ) : null}
          </svg>
        ) : (
          <div style={{ height: total }} />
        )}
        {active !== null && current ? (
          <div
            className="pointer-events-none absolute top-0 z-10 -translate-x-1/2 rounded-md border border-border bg-popover px-2 py-1 text-xs text-popover-foreground shadow-md"
            style={{ left: Math.min(Math.max(x(active), 60), width - 60) }}
          >
            <div className="font-mono text-2xs text-muted-foreground">{current.label}</div>
            <div className="font-mono font-semibold tabular-nums">
              {valueLabel} {formatValue(current.value)}
            </div>
          </div>
        ) : null}
      </div>
    );
  },
);
LineChart.displayName = "LineChart";
