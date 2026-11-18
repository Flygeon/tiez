import * as React from "react";
import * as TogglePrimitive from "@radix-ui/react-toggle";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../lib/utils";

const toggleVariants = cva(
  [
    "press-flat inline-flex items-center justify-center gap-1.5 rounded-md font-medium",
    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
    "disabled:pointer-events-none disabled:opacity-45",
    "[&_svg]:pointer-events-none [&_svg]:shrink-0",
  ].join(" "),
  {
    variants: {
      variant: {
        default:
          "text-foreground hover:bg-accent hover:text-accent-foreground data-[state=on]:bg-primary-subtle data-[state=on]:text-primary-strong data-[state=on]:shadow-none",
        outline:
          "border border-border bg-transparent text-foreground hover:bg-accent data-[state=on]:border-border-strong data-[state=on]:bg-primary-subtle data-[state=on]:text-primary-strong",
        ghost:
          "text-muted-foreground hover:bg-accent hover:text-foreground data-[state=on]:bg-primary-subtle data-[state=on]:text-primary-strong",
      },
      size: {
        xs: "h-6 min-w-6 px-1 text-2xs [&_svg]:size-3.5",
        sm: "h-8 min-w-8 px-2 text-xs [&_svg]:size-4",
        md: "h-9 min-w-9 px-2.5 text-sm [&_svg]:size-4",
        lg: "h-10 min-w-10 px-3 text-base [&_svg]:size-5",
      },
    },
    defaultVariants: { variant: "default", size: "sm" },
  },
);

export interface ToggleProps
  extends React.ComponentPropsWithoutRef<typeof TogglePrimitive.Root>,
    VariantProps<typeof toggleVariants> {}

export const Toggle = React.forwardRef<
  React.ComponentRef<typeof TogglePrimitive.Root>,
  ToggleProps
>(({ className, variant, size, ...props }, ref) => (
  <TogglePrimitive.Root
    ref={ref}
    className={cn(toggleVariants({ variant, size }), className)}
    {...props}
  />
));
Toggle.displayName = "Toggle";

export { toggleVariants };
