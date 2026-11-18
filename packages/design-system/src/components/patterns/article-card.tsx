import * as React from "react";
import { ArrowUpRight } from "lucide-react";
import { cn } from "../../lib/utils";

/**
 * ArticleCard — the FDS editorial/blog pattern.
 *
 * Composed from tokens only: no local colors, no local radii. Every surface
 * (media well, border, hover tint) resolves through --card-* so a brand
 * re-theme changes the pattern without touching this file.
 */

export interface ArticleCardProps
  extends Omit<React.AnchorHTMLAttributes<HTMLAnchorElement>, "title"> {
  /** Post title. Rendered as the card heading. */
  title: string;
  /** Short standfirst / excerpt. Two to three lines reads best. */
  excerpt?: string;
  /** Category or tag shown above the title. */
  category?: string;
  /** Author display name. */
  author?: string;
  /** Human-readable publish date, e.g. "2026年11月12日". */
  date?: string;
  /** Estimated reading time, e.g. "6 分钟". */
  readingTime?: string;
  /** Cover image URL. Omit for text-only cards. */
  image?: string;
  /** Alt text for the cover image. Defaults to the title. */
  imageAlt?: string;
  /** Layout: vertical (default), horizontal for list views, compact for sidebars. */
  layout?: "vertical" | "horizontal" | "compact";
  /** Feature cards get a larger title and taller media well. */
  feature?: boolean;
  href?: string;
}

export const ArticleCard = React.forwardRef<HTMLAnchorElement, ArticleCardProps>(
  (
    {
      title,
      excerpt,
      category,
      author,
      date,
      readingTime,
      image,
      imageAlt,
      layout = "vertical",
      feature = false,
      href = "#",
      className,
      ...props
    },
    ref,
  ) => {
    const isHorizontal = layout === "horizontal";
    const isCompact = layout === "compact";

    return (
      <a
        ref={ref}
        href={href}
        className={cn(
          // Square corners are a brand decision, token-backed by --radius-card.
          "group relative flex overflow-hidden rounded-card border border-card-border bg-card",
          // The whole card is one link-sized surface, so the shared `lift`
          // utility owns the transform, shadow, border and background
          // transitions — adding transition-* utilities here would race it.
          "lift",
          "hover:border-border-strong hover:bg-card-hover",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
          isHorizontal ? "flex-row items-stretch" : "flex-col",
          className,
        )}
        {...props}
      >
        {image ? (
          <div
            className={cn(
              "relative overflow-hidden bg-card-media",
              isHorizontal && "w-40 shrink-0 sm:w-48",
              isCompact && "hidden",
              !isHorizontal && (feature ? "aspect-[16/9]" : "aspect-[3/2]"),
            )}
          >
            <img
              src={image}
              alt={imageAlt ?? title}
              loading="lazy"
              className={cn(
                "size-full object-cover",
                "transition-transform duration-[var(--duration-slow)] ease-[var(--ease-out-quad)]",
                "group-hover:scale-[1.03]",
              )}
            />
          </div>
        ) : null}

        <div
          className={cn(
            "flex min-w-0 flex-1 flex-col",
            isHorizontal ? "p-4" : isCompact ? "p-3" : "p-5",
          )}
        >
          {category ? (
            <span
              className={cn(
                "mb-2 inline-flex w-fit items-center rounded-none bg-primary-subtle px-1.5 py-0.5",
                "font-mono text-2xs font-medium uppercase tracking-wider text-primary-strong",
              )}
            >
              {category}
            </span>
          ) : null}

          <h3
            className={cn(
              "font-sans font-semibold tracking-tight text-foreground",
              "transition-colors group-hover:text-primary-strong",
              feature ? "text-xl leading-snug" : isCompact ? "text-sm" : "text-base leading-snug",
            )}
          >
            <span className="flex items-start gap-1">
              {title}
              {!isCompact ? (
                <ArrowUpRight
                  aria-hidden
                  className={cn(
                    "mt-0.5 size-3.5 shrink-0 text-subtle-foreground",
                    "opacity-0 transition-[opacity,transform] duration-[var(--duration-base)]",
                    "group-hover:translate-x-0.5 group-hover:opacity-100",
                  )}
                />
              ) : null}
            </span>
          </h3>

          {excerpt ? (
            <p
              className={cn(
                "mt-1.5 font-serif text-muted-foreground",
                isCompact ? "line-clamp-2 text-xs" : "line-clamp-3 text-sm leading-relaxed",
                feature && "text-base",
              )}
            >
              {excerpt}
            </p>
          ) : null}

          {author || date || readingTime ? (
            <div
              className={cn(
                "mt-auto flex flex-wrap items-center gap-x-2 gap-y-1 text-2xs text-subtle-foreground",
                isCompact ? "pt-2" : "pt-4",
              )}
            >
              {author ? (
                <span className="font-medium text-muted-foreground">{author}</span>
              ) : null}
              {author && (date || readingTime) ? (
                <span aria-hidden className="size-1 shrink-0 rounded-full bg-border-strong" />
              ) : null}
              {date ? <time>{date}</time> : null}
              {date && readingTime ? (
                <span aria-hidden className="size-1 shrink-0 rounded-full bg-border-strong" />
              ) : null}
              {readingTime ? <span>{readingTime}</span> : null}
            </div>
          ) : null}
        </div>
      </a>
    );
  },
);
ArticleCard.displayName = "ArticleCard";

export interface ArticleCardGridProps extends React.HTMLAttributes<HTMLDivElement> {
  /** Column count at the widest breakpoint. */
  columns?: 1 | 2 | 3 | 4;
  /** Animate the cards in one after another. Opt-in: motion is not free. */
  stagger?: boolean;
}

/** Responsive grid container for ArticleCards. */
export function ArticleCardGrid({
  className,
  columns = 3,
  stagger = false,
  ...props
}: ArticleCardGridProps) {
  return (
    <div
      className={cn(
        "grid gap-4",
        columns === 1 && "grid-cols-1",
        columns === 2 && "grid-cols-1 sm:grid-cols-2",
        columns === 3 && "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3",
        columns === 4 && "grid-cols-1 sm:grid-cols-2 lg:grid-cols-4",
        // .fds-stagger caps itself at twelve children and collapses under
        // prefers-reduced-motion, so this stays a pure opt-in.
        stagger && "fds-stagger",
        className,
      )}
      {...props}
    />
  );
}
