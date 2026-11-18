import * as React from "react";
import { cn } from "../../lib/utils";

/**
 * A single card that holds a list of rows.
 *
 * The alternative — one bordered card per row with a gap between them —
 * spends the border and the gap on every item. At ten rows that reads as
 * ten separate objects, and the eye has to re-acquire the left edge each
 * time. Wrapping the rows in one frame and drawing a dashed rule between
 * them keeps the left edge solid and lets the rows stay quiet.
 *
 * Only the container is styled. Each row keeps its own padding, hover state
 * and link semantics, because those differ per list (a thread row, a
 * notification row and a member row are not the same element).
 */
export interface ListCardProps extends React.HTMLAttributes<HTMLDivElement> {
  /**
   * Rule drawn between rows.
   * - `dashed` (default): separates rows without competing with the outer border.
   * - `solid`: heavier, use when rows are large blocks rather than a scannable list.
   * - `none`: rows are separated by whitespace inside the card instead.
   */
  divider?: "dashed" | "solid" | "none";
}

export const ListCard = React.forwardRef<HTMLDivElement, ListCardProps>(
  ({ className, divider = "dashed", ...props }, ref) => (
    <div
      ref={ref}
      className={cn(
        "overflow-hidden rounded-card border border-card-border bg-card text-card-foreground",
        // Every row after the first gets a top rule. Written as a child
        // selector so callers never have to think about "is this the first row".
        divider === "dashed" && "[&>*+*]:border-t [&>*+*]:border-dashed [&>*+*]:border-border",
        divider === "solid" && "[&>*+*]:border-t [&>*+*]:border-border",
        className,
      )}
      {...props}
    />
  ),
);
ListCard.displayName = "ListCard";
