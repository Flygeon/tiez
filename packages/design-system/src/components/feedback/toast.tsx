import * as React from "react";
import { X } from "lucide-react";
import { cn } from "../../lib/utils";

export interface ToastOptions {
  title: React.ReactNode;
  description?: React.ReactNode;
  variant?: "default" | "success" | "warning" | "destructive";
  duration?: number;
}

/**
 * Where the stack docks. `bottom-right` is the default trailing-edge stack;
 * `top-center` drops notices under the app chrome, which suits surfaces whose
 * bottom-right corner is already occupied by a primary action.
 */
export type ToastPosition = "bottom-right" | "top-center";

export interface ToastContextValue {
  toast: (options: ToastOptions) => string;
}

interface ToastItem extends ToastOptions {
  id: string;
}

const ToastContext = React.createContext<ToastContextValue | null>(null);
ToastContext.displayName = "ToastContext";

const VARIANT_BAR: Record<NonNullable<ToastOptions["variant"]>, string> = {
  default: "",
  success: "border-l-2 border-l-success",
  warning: "border-l-2 border-l-warning",
  destructive: "border-l-2 border-l-destructive",
};

function ToastCard({
  item,
  position,
  onDismiss,
}: {
  item: ToastItem;
  position: ToastPosition;
  onDismiss: (id: string) => void;
}) {
  // The entrance keyframes read whichever axis the current edge needs: a
  // bottom-right stack slides in on X, a top-center one drops in on Y.
  const enter =
    position === "top-center"
      ? ({ "--fds-enter-y": "-0.75rem" } as React.CSSProperties)
      : ({ "--fds-enter-x": "1rem" } as React.CSSProperties);

  return (
    <div
      className={cn(
        "pointer-events-auto flex items-start gap-2.5 rounded-md border border-border",
        "bg-popover px-3.5 py-3 text-popover-foreground shadow-lg animate-toast-in",
        VARIANT_BAR[item.variant ?? "default"],
      )}
      style={enter}
    >
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="text-sm font-medium">{item.title}</div>
        {item.description ? (
          <div className="text-xs text-muted-foreground">{item.description}</div>
        ) : null}
      </div>
      <button
        type="button"
        aria-label="关闭"
        onClick={() => onDismiss(item.id)}
        className="shrink-0 rounded-sm p-0.5 press-flat text-subtle-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <X className="size-3.5" />
      </button>
    </div>
  );
}

export function ToastProvider({
  children,
  position = "bottom-right",
}: {
  children: React.ReactNode;
  /** Defaults to the trailing-edge stack. */
  position?: ToastPosition;
}) {
  const [items, setItems] = React.useState<ToastItem[]>([]);
  const timers = React.useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const seq = React.useRef(0);

  const dismiss = React.useCallback((id: string) => {
    const handle = timers.current.get(id);
    if (handle !== undefined) {
      clearTimeout(handle);
      timers.current.delete(id);
    }
    setItems((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const toast = React.useCallback((options: ToastOptions) => {
    seq.current += 1;
    const id = String(seq.current);

    setItems((prev) => [...prev, { ...options, id }]);

    const existing = timers.current.get(id);
    if (existing !== undefined) {
      clearTimeout(existing);
    }
    const handle = setTimeout(() => {
      timers.current.delete(id);
      setItems((prev) => prev.filter((item) => item.id !== id));
    }, options.duration ?? 4000);
    timers.current.set(id, handle);

    return id;
  }, []);

  React.useEffect(() => {
    const pending = timers.current;
    return () => {
      for (const handle of pending.values()) {
        clearTimeout(handle);
      }
    };
  }, []);

  const value = React.useMemo<ToastContextValue>(() => ({ toast }), [toast]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        aria-live="polite"
        aria-atomic="false"
        className={cn(
          "pointer-events-none fixed z-50 flex w-full max-w-sm flex-col gap-2",
          position === "top-center"
            ? // Clears the sticky app header (h-14) before the first toast lands.
              "left-1/2 top-[4.5rem] -translate-x-1/2 items-center"
            : "bottom-4 right-4 items-end",
        )}
      >
        {items.map((item) => (
          <ToastCard key={item.id} item={item} position={position} onDismiss={dismiss} />
        ))}
      </div>
    </ToastContext.Provider>
  );
}
ToastProvider.displayName = "ToastProvider";

export function useToast(): ToastContextValue {
  const ctx = React.useContext(ToastContext);
  if (ctx === null) {
    throw new Error("useToast must be used within a ToastProvider");
  }
  return ctx;
}
