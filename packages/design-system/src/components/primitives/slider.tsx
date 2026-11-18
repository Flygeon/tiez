import * as React from "react";
import { cn } from "../../lib/utils";

export interface SliderProps
  extends Omit<
    React.HTMLAttributes<HTMLDivElement>,
    // `aria-label` is widened below so one label can cover several thumbs;
    // `defaultValue`/`onChange` are replaced by array-typed equivalents.
    "defaultValue" | "onChange" | "aria-label"
  > {
  /** Controlled thumb values. */
  value?: number[];
  /** Initial thumb values when uncontrolled. Defaults to `[min]`. */
  defaultValue?: number[];
  min?: number;
  max?: number;
  step?: number;
  disabled?: boolean;
  onValueChange?: (value: number[]) => void;
  /**
   * Accessible name for every thumb. A bare `role="slider"` has no text, so
   * without this each thumb is an unnamed form control (axe:
   * `aria-input-field-name`). Pass a single label for one thumb, or an array
   * to name each thumb individually — e.g. a range gets `["最小值", "最大值"]`.
   */
  "aria-label"?: string | string[];
}

export const Slider = React.forwardRef<HTMLDivElement, SliderProps>(
  (
    {
      className,
      value,
      defaultValue,
      min = 0,
      max = 100,
      step = 1,
      disabled = false,
      onValueChange,
      "aria-label": ariaLabel,
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onPointerCancel,
      ...props
    },
    ref,
  ) => {
    const [uncontrolledValue, setUncontrolledValue] = React.useState<number[]>(
      () => defaultValue ?? [min],
    );
    const isControlled = value !== undefined;
    const values = value ?? uncontrolledValue;
    const draggingIndex = React.useRef<number | null>(null);

    const span = max - min;
    const normalizedStep = step > 0 ? step : 1;

    // One name covers the common single-thumb case; arrays let a range name
    // each thumb. `undefined` leaves the attribute off entirely so axe still
    // flags an unnamed slider instead of hiding the omission.
    const thumbLabel = (index: number): string | undefined =>
      Array.isArray(ariaLabel) ? ariaLabel[index] : ariaLabel;

    const toPercent = (candidate: number) => {
      if (span <= 0) return 0;
      const ratio = ((candidate - min) / span) * 100;
      return Math.min(100, Math.max(0, ratio));
    };

    const snap = (candidate: number) => {
      // Endpoints win over step alignment so Home/End and edge drags land
      // exactly on min/max even when the span is not a step multiple.
      if (candidate <= min) return min;
      if (candidate >= max) return max;
      const stepped =
        min + Math.round((candidate - min) / normalizedStep) * normalizedStep;
      const clamped = Math.min(max, Math.max(min, stepped));
      const decimals = (String(normalizedStep).split(".")[1] ?? "").length;
      return decimals > 0
        ? Number(clamped.toFixed(Math.min(decimals, 100)))
        : clamped;
    };

    const commit = (index: number, candidate: number) => {
      const lower = index > 0 ? values[index - 1] : min;
      const upper = index < values.length - 1 ? values[index + 1] : max;
      const next = snap(Math.min(Math.max(candidate, lower), upper));
      if (next === values[index]) return;
      const nextValues = values.slice();
      nextValues[index] = next;
      if (!isControlled) setUncontrolledValue(nextValues);
      onValueChange?.(nextValues);
    };

    const valueFromClientX = (clientX: number, rect: DOMRect) => {
      if (rect.width <= 0) return min;
      return min + ((clientX - rect.left) / rect.width) * span;
    };

    const nearestIndex = (candidate: number) => {
      let bestIndex = 0;
      let bestDistance = Number.POSITIVE_INFINITY;
      values.forEach((thumbValue, index) => {
        const distance = Math.abs(thumbValue - candidate);
        if (distance < bestDistance) {
          bestDistance = distance;
          bestIndex = index;
        }
      });
      return bestIndex;
    };

    const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
      onPointerDown?.(event);
      if (disabled || event.defaultPrevented || event.button !== 0) return;

      const target = event.target;
      const thumb =
        target instanceof Element ? target.closest('[role="slider"]') : null;
      const rect = event.currentTarget.getBoundingClientRect();
      let index: number;

      if (thumb instanceof HTMLElement && thumb.dataset.index !== undefined) {
        index = Number(thumb.dataset.index);
      } else {
        const candidate = valueFromClientX(event.clientX, rect);
        index = nearestIndex(candidate);
        commit(index, candidate);
      }

      if (index < 0 || index >= values.length) return;
      draggingIndex.current = index;
      event.currentTarget.setPointerCapture(event.pointerId);
    };

    const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
      onPointerMove?.(event);
      if (disabled) return;
      const index = draggingIndex.current;
      if (index === null || index >= values.length) return;
      const rect = event.currentTarget.getBoundingClientRect();
      commit(index, valueFromClientX(event.clientX, rect));
    };

    const endDrag = (event: React.PointerEvent<HTMLDivElement>) => {
      if (draggingIndex.current === null) return;
      draggingIndex.current = null;
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    };

    const handlePointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
      onPointerUp?.(event);
      endDrag(event);
    };

    const handlePointerCancel = (
      event: React.PointerEvent<HTMLDivElement>,
    ) => {
      onPointerCancel?.(event);
      endDrag(event);
    };

    const handleThumbKeyDown =
      (index: number) => (event: React.KeyboardEvent<HTMLSpanElement>) => {
        if (disabled) return;
        const current = values[index];
        const nudge = (delta: number) => commit(index, current + delta);

        switch (event.key) {
          case "ArrowRight":
          case "ArrowUp":
            event.preventDefault();
            nudge(normalizedStep);
            return;
          case "ArrowLeft":
          case "ArrowDown":
            event.preventDefault();
            nudge(-normalizedStep);
            return;
          case "PageUp":
            event.preventDefault();
            nudge(normalizedStep * 10);
            return;
          case "PageDown":
            event.preventDefault();
            nudge(-normalizedStep * 10);
            return;
          case "Home":
            event.preventDefault();
            commit(index, min);
            return;
          case "End":
            event.preventDefault();
            commit(index, max);
            return;
          default:
            return;
        }
      };

    const sortedValues = [...values].sort((a, b) => a - b);
    // Single thumb: fill min -> value. Multiple thumbs: fill only the span
    // between adjacent thumbs, so the unfilled parts stay visible at both ends.
    const segments: Array<[number, number]> =
      sortedValues.length <= 1
        ? [[min, sortedValues[0] ?? min]]
        : sortedValues
            .slice(0, -1)
            .map((start, index) => [start, sortedValues[index + 1]] as [number, number]);

    return (
      <div
        ref={ref}
        data-disabled={disabled ? "" : undefined}
        className={cn(
          "relative flex w-full touch-none select-none items-center data-[disabled]:opacity-50",
          className,
        )}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        {...props}
      >
        <div className="relative h-1 w-full rounded-full bg-control-track">
          {segments.map(([start, end], index) => (
            <span
              key={`range-${index}`}
              className="absolute h-1 rounded-full bg-primary"
              style={{
                left: `${toPercent(start)}%`,
                right: `${100 - toPercent(end)}%`,
              }}
            />
          ))}
        </div>
        {values.map((thumbValue, index) => (
          <span
            key={`thumb-${index}`}
            role="slider"
            tabIndex={disabled ? -1 : 0}
            aria-label={thumbLabel(index)}
            aria-valuemin={min}
            aria-valuemax={max}
            aria-valuenow={thumbValue}
            aria-orientation="horizontal"
            aria-disabled={disabled || undefined}
            data-disabled={disabled ? "" : undefined}
            data-index={index}
            className="press-flat absolute size-3.5 -translate-x-1/2 rounded-full border-2 border-primary bg-background shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed"
            style={{ left: `${toPercent(thumbValue)}%` }}
            onKeyDown={handleThumbKeyDown(index)}
          />
        ))}
      </div>
    );
  },
);
Slider.displayName = "Slider";
