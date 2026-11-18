import * as React from "react";
import * as AvatarPrimitive from "@radix-ui/react-avatar";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../lib/utils";

/**
 * Avatar — identity mark for a person or entity.
 *
 * Radix owns the hard part: image load failure and the fallback swap. The
 * wrapper only decides size, shape and how dense the fallback initials look.
 *
 * Sizes map to control heights already used elsewhere (24/32/40/56/80), so an
 * avatar lines up with the input or button next to it without a magic number.
 */
const avatarVariants = cva(
  "relative inline-flex shrink-0 select-none items-center justify-center overflow-hidden bg-surface-muted font-medium text-muted-foreground",
  {
    variants: {
      size: {
        "2xs": "size-6 text-2xs",
        xs: "size-7 text-2xs",
        sm: "size-8 text-xs",
        md: "size-10 text-sm",
        lg: "size-14 text-base",
        xl: "size-20 text-xl",
      },
      shape: {
        // Avatars are the one place the design system rounds aggressively:
        // a circular face is read as a person, a square one as a category.
        circle: "rounded-full",
        square: "rounded-md",
      },
      tone: {
        neutral: "bg-surface-muted text-muted-foreground",
        primary: "bg-primary-subtle text-primary-strong",
        success: "bg-success-subtle text-success-strong",
        warning: "bg-warning-subtle text-warning-strong",
        info: "bg-info-subtle text-info-strong",
        destructive: "bg-destructive-subtle text-destructive-strong",
      },
    },
    defaultVariants: { size: "sm", shape: "circle", tone: "neutral" },
  },
);

export interface AvatarProps
  extends React.ComponentPropsWithoutRef<typeof AvatarPrimitive.Root>,
    VariantProps<typeof avatarVariants> {
  /** Image URL. Omit to render the fallback directly. */
  src?: string;
  /** Accessible name. Also the source of the fallback initials. */
  name?: string;
  /** Alt text for the image. Defaults to the `name` prop. */
  alt?: string;
  /** Delay in ms before the fallback appears, avoids a flash on slow loads. */
  fallbackDelay?: number;
}

/** First two "words" of a name collapsed to initials. CJK names keep one char. */
function initialsOf(name: string): string {
  const trimmed = name.trim();
  if (trimmed.length === 0) return "?";
  // CJK and other space-less scripts read better as the first character alone.
  if (!/\s/.test(trimmed)) {
    return /[\u3400-\u9FFF\uF900-\uFAFF]/.test(trimmed)
      ? trimmed.slice(0, 1)
      : trimmed.slice(0, 2).toUpperCase();
  }
  return trimmed
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part.charAt(0))
    .join("")
    .toUpperCase();
}

export const Avatar = React.forwardRef<
  React.ComponentRef<typeof AvatarPrimitive.Root>,
  AvatarProps
>(
  (
    {
      className,
      size,
      shape,
      tone,
      src,
      name = "",
      alt,
      fallbackDelay = 0,
      ...props
    },
    ref,
  ) => (
    <AvatarPrimitive.Root
      ref={ref}
      // The root is the labelled element: initials alone ("林") are not a
      // usable name for a screen reader, and the image may not load at all.
      role={name ? "img" : undefined}
      aria-label={name || undefined}
      className={cn(avatarVariants({ size, shape, tone }), className)}
      {...props}
    >
      {src ? (
        <AvatarPrimitive.Image
          src={src}
          alt={alt ?? ""}
          className="size-full object-cover"
        />
      ) : null}
      <AvatarPrimitive.Fallback
        delayMs={fallbackDelay}
        className="flex size-full items-center justify-center leading-none"
      >
        {initialsOf(name)}
      </AvatarPrimitive.Fallback>
    </AvatarPrimitive.Root>
  ),
);
Avatar.displayName = "Avatar";

export interface AvatarStackProps extends React.HTMLAttributes<HTMLDivElement> {
  /** Maximum faces shown before collapsing the rest into a "+N" chip. */
  max?: number;
  /** Avatar size for every face in the stack. */
  size?: VariantProps<typeof avatarVariants>["size"];
  /** Ring color between overlapping faces. Matches the surrounding surface. */
  ringClassName?: string;
}

/**
 * AvatarStack — overlapping faces with a "+N" overflow chip.
 *
 * Overlap is a negative inline margin rather than absolute positioning, so the
 * stack still reports a correct width to flexbox and to assistive tech order.
 */
export const AvatarStack = React.forwardRef<HTMLDivElement, AvatarStackProps>(
  (
    {
      className,
      max = 4,
      size = "xs",
      ringClassName = "ring-background",
      children,
      ...props
    },
    ref,
  ) => {
    const faces = React.Children.toArray(children).filter(
      (child): child is React.ReactElement<AvatarProps> =>
        React.isValidElement<AvatarProps>(child),
    );
    const visible = faces.slice(0, max);
    const overflow = faces.length - visible.length;

    return (
      <div
        ref={ref}
        className={cn("flex items-center", className)}
        {...props}
      >
        {visible.map((face, index) => (
          <span
            key={face.key ?? index}
            // rounded-full keeps the separating ring circular; the ring lives
            // on the wrapper so two overlapping faces do not clip each other.
            className={cn(
              "inline-flex rounded-full ring-2",
              ringClassName,
              index > 0 && "-ml-1.5",
            )}
          >
            {React.cloneElement(face, { size })}
          </span>
        ))}
        {overflow > 0 ? (
          <span
            className={cn(
              "inline-flex rounded-full ring-2",
              ringClassName,
              "-ml-1.5",
            )}
          >
            <Avatar size={size} name={`+${overflow}`} tone="neutral" />
          </span>
        ) : null}
      </div>
    );
  },
);
AvatarStack.displayName = "AvatarStack";

export { avatarVariants };
