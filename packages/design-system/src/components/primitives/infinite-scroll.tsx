import * as React from "react";
import { Loader2 } from "lucide-react";
import { cn } from "../../lib/utils";

/**
 * InfiniteScroll — a sentinel that asks for the next page when it becomes
 * visible.
 *
 * IntersectionObserver rather than a scroll listener: scroll handlers fire on
 * every frame of every scroll on the page, and a list of them is how scrolling
 * gets janky. The observer only reports the one transition that matters.
 *
 * `children` renders in place of the sentinel once `done` is true, which is
 * where the "没有更多了" line goes.
 */

export interface InfiniteScrollProps
  extends Omit<React.HTMLAttributes<HTMLDivElement>, "onLoad"> {
  /** Fetch the next page. Called when the sentinel enters the viewport. */
  onLoadMore: () => void;
  /** Nothing left to load; stops observing and renders children. */
  done?: boolean;
  /** A request is in flight; suppresses repeat calls. */
  loading?: boolean;
  /** How far ahead of the viewport to trigger, in px. */
  rootMargin?: string;
  /** Content shown when `done`. */
  children?: React.ReactNode;
}

export const InfiniteScroll = React.forwardRef<HTMLDivElement, InfiniteScrollProps>(
  (
    {
      className,
      onLoadMore,
      done = false,
      loading = false,
      rootMargin = "320px",
      children,
      ...props
    },
    ref,
  ) => {
    const sentinel = React.useRef<HTMLDivElement | null>(null);
    // Held in a ref so the observer can call the latest callback without being
    // rebuilt: an inline arrow prop would otherwise reconnect the observer on
    // every render, which in a list means once per keystroke.
    const loadMore = React.useRef(onLoadMore);
    loadMore.current = onLoadMore;

    React.useEffect(() => {
      if (done || loading) return;
      const node = sentinel.current;
      if (!node) return;

      const observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) {
            loadMore.current();
          }
        },
        { rootMargin },
      );
      observer.observe(node);
      return () => observer.disconnect();
    }, [done, loading, rootMargin]);

    if (done) {
      return (
        <div
          ref={ref}
          className={cn(
            "flex items-center justify-center py-4 text-2xs text-subtle-foreground",
            className,
          )}
          {...props}
        >
          {children}
        </div>
      );
    }

    return (
      <div
        ref={(node) => {
          sentinel.current = node;
          if (typeof ref === "function") ref(node);
          else if (ref) ref.current = node;
        }}
        aria-live="polite"
        className={cn("flex items-center justify-center py-4", className)}
        {...props}
      >
        {loading ? (
          <span className="inline-flex items-center gap-1.5 text-2xs text-subtle-foreground">
            <Loader2 className="size-3.5 animate-spin" />
            加载中
          </span>
        ) : null}
      </div>
    );
  },
);
InfiniteScroll.displayName = "InfiniteScroll";
