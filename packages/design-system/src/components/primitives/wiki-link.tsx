import * as React from "react";
import { cn } from "../../lib/utils";

/**
 * WikiLink — a `[[双向链接]]` reference to another thread or knowledge entry.
 *
 * Kept apart from Mention because the two carry different meaning: a mention
 * addresses a person, a wiki link addresses a document. Rendering both with the
 * same component would erase that distinction for screen readers and for anyone
 * scanning a paragraph.
 *
 * "Missing" is a first-class state here. In a wiki, linking to a page that does
 * not exist yet is how pages get created — it must look intentional, not broken.
 */

export interface WikiLinkProps
  extends Omit<React.AnchorHTMLAttributes<HTMLAnchorElement>, "href"> {
  /** The visible text. */
  children: React.ReactNode;
  /** Target thread or entry identifier. */
  href?: string;
  /** Target does not exist yet; renders the create-a-page state. */
  missing?: boolean;
  /** Target has unread changes. */
  unread?: boolean;
}

const wikiBase =
  "rounded-xs underline-offset-2 " +
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background";

export const WikiLink = React.forwardRef<HTMLAnchorElement, WikiLinkProps>(
  ({ className, children, href, missing = false, unread = false, ...props }, ref) => {
    const tone = missing
      ? "text-muted-foreground underline decoration-dashed decoration-border-strong hover:decoration-border-strong"
      : "text-primary-strong underline decoration-primary-subtle hover:decoration-primary-strong";

    const body = (
      <>
        {children}
        {unread ? (
          <span
            aria-label="有更新"
            className="ml-1 inline-block size-1.5 rounded-full bg-primary align-middle"
          />
        ) : null}
      </>
    );

    if (!href) {
      return (
        <span className={cn(wikiBase, tone, "no-underline", className)} {...props}>
          {body}
        </span>
      );
    }

    return (
      <a ref={ref} href={href} className={cn(wikiBase, tone, className)} {...props}>
        {body}
      </a>
    );
  },
);
WikiLink.displayName = "WikiLink";
