import * as React from "react";
import { cn } from "../../lib/utils";

/**
 * Mention — an inline reference to a person inside running text.
 *
 * The whole point is that it stays inline: mentions live inside a paragraph,
 * inherit the line height of that paragraph, and must not disturb the baseline.
 * A Badge or a Link would each bring their own line box, so this is its own
 * element with `inline-flex` collapsed to `inline` behaviour through
 * vertical-align.
 *
 * `resolved` distinguishes "this handle exists" from "this account was
 * deleted"; the styling difference is deliberately small — an unresolved
 * mention is still readable text, not an error state.
 */

export interface MentionProps
  extends Omit<React.AnchorHTMLAttributes<HTMLAnchorElement>, "href"> {
  /** Display name. Falls back to the handle. */
  name?: string;
  /** Handle without the leading @. */
  handle: string;
  /** Rendered as plain text when false (deleted or unknown account). */
  resolved?: boolean;
  /** Link target. Omit to render a non-interactive span. */
  href?: string;
}

const mentionBase =
  "rounded-xs px-0.5 font-medium align-baseline " +
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background";

export const Mention = React.forwardRef<HTMLAnchorElement, MentionProps>(
  ({ className, name, handle, resolved = true, href, ...props }, ref) => {
    const label = name?.trim() || handle;
    const tone = resolved
      ? "bg-primary-subtle text-primary-strong hover:bg-primary-subtle"
      : "text-subtle-foreground line-through decoration-border-strong";

    if (!href) {
      return (
        <span className={cn(mentionBase, tone, className)} {...props}>
          @{label}
        </span>
      );
    }

    return (
      <a
        ref={ref}
        href={href}
        className={cn(mentionBase, tone, "no-underline", className)}
        {...props}
      >
        @{label}
      </a>
    );
  },
);
Mention.displayName = "Mention";

export interface MentionSuggestionListProps
  extends React.HTMLAttributes<HTMLUListElement> {
  /** Applied to the active row, indexed by position. */
  activeIndex?: number;
}

/**
 * MentionSuggestionList — the presentational part of @-autocomplete.
 *
 * Keyboard handling and the anchor belong to the composer; this component only
 * owns the row geometry and the active/hover treatment, so an implementation
 * using Popover and one using a custom floating layer stay visually identical.
 */
export const MentionSuggestionList = React.forwardRef<
  HTMLUListElement,
  MentionSuggestionListProps
>(({ className, activeIndex = -1, children, ...props }, ref) => (
  <ul
    ref={ref}
    role="listbox"
    className={cn(
      "max-h-64 overflow-y-auto scrollbar-thin rounded-md border border-border bg-popover p-1 shadow-md",
      className,
    )}
    {...props}
  >
    {React.Children.map(children, (child, index) =>
      React.isValidElement(child)
        ? React.cloneElement(child as React.ReactElement<{ active?: boolean }>, {
            active: index === activeIndex,
          })
        : child,
    )}
  </ul>
));
MentionSuggestionList.displayName = "MentionSuggestionList";

export interface MentionSuggestionItemProps
  extends Omit<React.LiHTMLAttributes<HTMLLIElement>, "onSelect"> {
  /** Display name. */
  name: string;
  /** Handle without the leading @. */
  handle: string;
  /** Optional trailing text, e.g. a role. */
  meta?: React.ReactNode;
  /** Rendered before the name, typically an Avatar. */
  icon?: React.ReactNode;
  /** Set by MentionSuggestionList for the keyboard-highlighted row. */
  active?: boolean;
  onSelect?: () => void;
}

export const MentionSuggestionItem = React.forwardRef<
  HTMLLIElement,
  MentionSuggestionItemProps
>(({ className, name, handle, meta, icon, active = false, onSelect, ...props }, ref) => {
  // The keyboard highlight is the selected option in the listbox pattern:
  // the list passes `active`, and the item mirrors it into aria-selected so a
  // screen reader announces "selected" while arrowing.
  return (
    <li
      ref={ref}
      role="option"
      aria-selected={active}
      data-active={active}
      onClick={onSelect}
      className={cn(
        "flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-xs text-foreground",
        "data-[active=true]:bg-accent",
        className,
      )}
      {...props}
    >
      {icon}
      <span className="truncate font-medium">{name}</span>
      <span className="truncate font-mono text-2xs text-subtle-foreground">
        @{handle}
      </span>
      {meta ? (
        <span className="ml-auto text-2xs text-subtle-foreground">{meta}</span>
      ) : null}
    </li>
  );
});
MentionSuggestionItem.displayName = "MentionSuggestionItem";
