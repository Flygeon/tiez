import * as React from "react";
import { Loader2 } from "lucide-react";
import { cn } from "../../lib/utils";

/** 用 IntersectionObserver 而非 scroll 监听；done 后 children 取代哨兵渲染 */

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
    // 回调放进 ref，观察器读最新值且不重建；内联箭头会让每次渲染重连观察器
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
