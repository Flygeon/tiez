import * as React from "react";
import { ChevronLeft, ChevronRight, Ellipsis } from "lucide-react";
import { cn } from "../../lib/utils";

/**
 * Pagination — page navigation for long lists and threads.
 *
 * Built from plain buttons plus the shared press/ring utilities rather than
 * Radix: there is no accessibility primitive for "page 3 of 40", only a set of
 * conventions (nav landmark, aria-current on the active page, disabled arrows
 * at the ends) which this component states once so every list agrees.
 *
 * The visible window is computed here, not by the caller: 1 … 4 5 [6] 7 8 … 40
 * is the shape people scan fastest, and leaving it to callers produces a
 * different one on every screen.
 */

/** Builds the page window: first, last, current +/- siblings, with gaps. */
function pageWindow(
  page: number,
  total: number,
  siblings: number,
): Array<number | "gap"> {
  // Below this budget every page fits without ellipsis, which is easier to
  // scan than "1 … 4 5 6 … 9".
  const slots = siblings * 2 + 5;
  if (total <= slots) {
    return Array.from({ length: total }, (_, i) => i + 1);
  }

  const left = Math.max(page - siblings, 1);
  const right = Math.min(page + siblings, total);
  const showLeftGap = left > 2;
  const showRightGap = right < total - 1;

  const pages: Array<number | "gap"> = [1];
  if (showLeftGap) {
    pages.push("gap");
  } else {
    for (let p = 2; p < left; p += 1) pages.push(p);
  }
  for (let p = left; p <= right; p += 1) {
    if (p !== 1 && p !== total) pages.push(p);
  }
  if (showRightGap) {
    pages.push("gap");
  } else {
    for (let p = right + 1; p < total; p += 1) pages.push(p);
  }
  pages.push(total);
  return pages;
}

export interface PaginationProps
  extends Omit<React.HTMLAttributes<HTMLElement>, "onChange"> {
  /** 1-based current page. */
  page: number;
  /** Total number of pages. */
  total: number;
  onPageChange: (page: number) => void;
  /** Pages rendered on each side of the current one. */
  siblings?: number;
  /** Hide the previous/next controls. */
  hideArrows?: boolean;
}

const cellBase =
  "press-flat inline-flex h-8 min-w-8 items-center justify-center gap-1 rounded-md px-2 text-xs font-medium " +
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background " +
  "disabled:pointer-events-none disabled:opacity-40 [&_svg]:size-4";

export const Pagination = React.forwardRef<HTMLElement, PaginationProps>(
  (
    {
      className,
      page,
      total,
      onPageChange,
      siblings = 1,
      hideArrows = false,
      ...props
    },
    ref,
  ) => {
    if (total < 1) return null;
    const current = Math.min(Math.max(page, 1), total);
    const items = pageWindow(current, total, siblings);

    return (
      <nav
        ref={ref}
        aria-label="分页"
        className={cn("flex items-center gap-1", className)}
        {...props}
      >
        {hideArrows ? null : (
          <button
            type="button"
            className={cn(
              cellBase,
              "text-muted-foreground hover:bg-accent hover:text-foreground",
            )}
            onClick={() => onPageChange(current - 1)}
            disabled={current <= 1}
            aria-label="上一页"
          >
            <ChevronLeft />
          </button>
        )}

        {items.map((item, index) =>
          item === "gap" ? (
            <span
              key={`gap-${index}`}
              aria-hidden
              className="inline-flex size-8 items-center justify-center text-subtle-foreground [&_svg]:size-4"
            >
              <Ellipsis />
            </span>
          ) : (
            <button
              key={item}
              type="button"
              className={cn(
                cellBase,
                item === current
                  ? "bg-primary-subtle text-primary-strong"
                  : "text-muted-foreground hover:bg-accent hover:text-foreground",
              )}
              onClick={() => onPageChange(item)}
              aria-label={`第 ${item} 页`}
              aria-current={item === current ? "page" : undefined}
            >
              {item}
            </button>
          ),
        )}

        {hideArrows ? null : (
          <button
            type="button"
            className={cn(
              cellBase,
              "text-muted-foreground hover:bg-accent hover:text-foreground",
            )}
            onClick={() => onPageChange(current + 1)}
            disabled={current >= total}
            aria-label="下一页"
          >
            <ChevronRight />
          </button>
        )}
      </nav>
    );
  },
);
Pagination.displayName = "Pagination";
