import { useEffect, useRef, useState, type ReactNode } from "react";
import { Avatar, Badge, Popover, PopoverAnchor, PopoverContent, Skeleton } from "@flygeon/design-system";
import { useProfile } from "@/features/search/queries";

const OPEN_DELAY_MS = 450;
const CLOSE_DELAY_MS = 180;

/** 悬浮名片：只在打开时才拉资料，资料与主页共用同一份缓存 */
function ProfileCard({ handle }: { handle: string }) {
  const profile = useProfile(handle);
  if (profile.isPending) return <Skeleton className="h-16 w-full" />;
  if (profile.isError) return <span className="text-xs text-muted-foreground">没能加载资料</span>;
  const data = profile.data;
  return (
    <a href={`/u/${data.handle}`} className="block">
      <div className="flex items-center gap-3">
        <Avatar name={data.displayName} src={data.avatarUrl ?? undefined} size="md" tone="primary" />
        <div className="min-w-0">
          <div className="truncate text-sm font-semibold text-foreground">{data.displayName}</div>
          <div className="font-mono text-2xs text-subtle-foreground">@{data.handle}</div>
        </div>
        <Badge variant="neutral" size="sm" className="ml-auto shrink-0">
          Lv {data.trustLevel}
        </Badge>
      </div>
      {data.bio ? <p className="mt-2 line-clamp-2 text-xs text-muted-foreground">{data.bio}</p> : null}
      <div className="mt-2 flex gap-3 font-mono text-2xs tabular-nums text-muted-foreground">
        <span>{data.stats.threads} 主题</span>
        <span>{data.stats.receivedLikes} 获赞</span>
        <span>{data.stats.followers} 粉丝</span>
      </div>
    </a>
  );
}

/** 头像/名字跳到成员主页：统一悬停与键盘焦点手感；能悬停的设备上停留片刻弹出名片 */
export function ProfileLink({
  handle,
  label,
  className,
  children,
}: {
  handle: string;
  /** 只包头像时必须给，读屏器才知道链接去哪 */
  label?: string;
  className?: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const schedule = (next: boolean) => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setOpen(next), next ? OPEN_DELAY_MS : CLOSE_DELAY_MS);
  };
  // 触屏没有悬停：pointerType 为 touch 时不弹，点按直接跳主页
  const onEnter = (event: React.PointerEvent) => {
    if (event.pointerType === "mouse") schedule(true);
  };
  const onLeave = (event: React.PointerEvent) => {
    if (event.pointerType === "mouse") schedule(false);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverAnchor asChild>
        <a
          href={`/u/${handle}`}
          aria-label={label}
          onPointerEnter={onEnter}
          onPointerLeave={onLeave}
          onClick={() => window.clearTimeout(timer.current)}
          className={
            "rounded-full transition-opacity hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" +
            (className ? " " + className : "")
          }
        >
          {children}
        </a>
      </PopoverAnchor>
      <PopoverContent
        side="top"
        onPointerEnter={onEnter}
        onPointerLeave={onLeave}
        onOpenAutoFocus={(event) => event.preventDefault()}
      >
        <ProfileCard handle={handle} />
      </PopoverContent>
    </Popover>
  );
}
