import {
  Avatar,
  Badge,
  Banner,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  ConfirmDialog,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EmptyState,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  ListCard,
  Progress,
  RelativeTime,
  Segmented,
  SegmentedItem,
  Skeleton,
  useToast,
} from "@flygeon/design-system";
import { ApiError } from "@/lib/api";
import { useQueryClient } from "@tanstack/preact-query";
import {
  useBlockUser,
  useBlocks,
  useFollowList,
  useProfile,
  useProfilePosts,
  useProfileThreads,
  useToggleFollow,
  useUnblockUser,
} from "@/features/search/queries";
import { useUserAchievements } from "@/features/progression/queries";
import { Award, Ban, Ellipsis, Mail, ShieldOff, UserCheck, UserPlus } from "lucide-react";
import { useRef, useState } from "react";
import { useSession } from "@/features/auth/session";

/** 成员主页是公开页面，不登录也能看：想了解一个人写过什么，不该先被要求注册 */

const ROLE_LABELS: Record<string, string> = {
  moderator: "维护者",
  admin: "管理员",
  veteran: "资深",
  member: "成员",
};

/** 信任等级的人话说明。数字本身没有意义，要告诉读者它意味着什么。 */
const TRUST_HINT: Record<number, string> = {
  0: "刚加入",
  1: "参与过讨论",
  2: "持续贡献",
  3: "社区最高信任等级",
};

type FollowDirection = "followers" | "following";
type ActivityTab = "threads" | "posts";

function FollowListDialog({
  handle,
  direction,
  onClose,
}: {
  handle: string;
  direction: FollowDirection | null;
  onClose: () => void;
}) {
  // 关闭时保留上一次的方向，避免弹窗退场动画期间标题与列表闪成空
  const lastDirection = useRef<FollowDirection>("followers");
  if (direction) lastDirection.current = direction;
  const shown = lastDirection.current;
  const list = useFollowList(handle, shown, direction !== null);

  return (
    <Dialog open={direction !== null} onOpenChange={(next) => (next ? undefined : onClose())}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{shown === "followers" ? "粉丝" : "关注"}</DialogTitle>
        </DialogHeader>
        {list.isPending ? <Skeleton className="h-24 w-full" /> : null}
        {list.isError ? (
          <Banner variant="destructive" title="没能加载列表" />
        ) : null}
        {list.data && list.data.users.length === 0 ? (
          <EmptyState title={shown === "followers" ? "还没有粉丝" : "还没有关注任何人"} />
        ) : null}
        {list.data && list.data.users.length > 0 ? (
          <ListCard className="fds-stagger">
            {list.data.users.map((item) => (
              <a
                key={item.handle}
                href={`/u/${item.handle}`}
                onClick={onClose}
                className="flex items-center gap-3 px-4 py-2.5 transition-colors hover:bg-card-hover"
              >
                <Avatar
                  name={item.displayName}
                  src={item.avatarUrl ?? undefined}
                  size="sm"
                  tone="neutral"
                />
                <span className="min-w-0 flex-1 truncate text-sm font-medium">
                  {item.displayName}
                </span>
                <span className="font-mono text-2xs text-subtle-foreground">@{item.handle}</span>
              </a>
            ))}
          </ListCard>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function FollowButton({ handle, following }: { handle: string; following: boolean }) {
  const toggle = useToggleFollow(handle);
  const { toast } = useToast();
  return (
    <Button
      variant={following ? "outline" : "primary"}
      size="sm"
      disabled={toggle.isPending}
      onClick={() =>
        toggle.mutate(!following, {
          onError: (err) =>
            toast({
              title: err instanceof ApiError ? err.message : "操作失败",
              variant: "destructive",
            }),
        })
      }
    >
      {following ? <UserCheck /> : <UserPlus />}
      {following ? "已关注" : "关注"}
    </Button>
  );
}

/** 屏蔽：对方的主题从列表消失、楼层折叠、私信与通知都收不到 */
function BlockButton({ handle }: { handle: string }) {
  const blocks = useBlocks(true);
  const block = useBlockUser();
  const unblock = useUnblockUser();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [confirming, setConfirming] = useState(false);
  const blocked = (blocks.data?.blocks ?? []).some((item) => item.handle.toLowerCase() === handle.toLowerCase());
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["threads"] });
    void queryClient.invalidateQueries({ queryKey: ["thread"] });
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label="更多">
            <Ellipsis />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {blocked ? (
            <DropdownMenuItem
              onSelect={() =>
                unblock.mutate(
                  { handle },
                  { onSuccess: () => { refresh(); toast({ title: "已取消屏蔽", variant: "success" }); } },
                )
              }
            >
              <ShieldOff />
              取消屏蔽
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem onSelect={() => setConfirming(true)}>
              <Ban />
              屏蔽
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={`屏蔽 @${handle}？`}
        description="对方的主题不再出现在你的列表里，楼层会折叠，也不能再给你发私信和通知。"
        confirmLabel="屏蔽"
        tone="destructive"
        loading={block.isPending}
        onConfirm={() =>
          block.mutate(
            { handle },
            {
              onSuccess: () => {
                setConfirming(false);
                refresh();
                toast({ title: "已屏蔽", variant: "success" });
              },
            },
          )
        }
      />
    </>
  );
}

function Stat({ value, label, onClick }: { value: number; label: string; onClick?: () => void }) {
  const body = (
    <>
      <span className="font-mono text-xl font-semibold tabular-nums text-foreground">{value}</span>
      <span className="text-xs text-muted-foreground">{label}</span>
    </>
  );
  if (onClick) {
    return (
      <Button
        variant="ghost"
        onClick={onClick}
        className="h-auto flex-col items-start gap-0.5 px-3 py-2"
      >
        {body}
      </Button>
    );
  }
  return <div className="flex flex-col gap-0.5 px-3 py-2">{body}</div>;
}

function ThreadList({ handle }: { handle: string }) {
  const threads = useProfileThreads(handle);
  if (threads.isPending) return <Skeleton className="h-40 w-full" />;
  if (threads.isError) return <Banner variant="destructive" title="没能加载主题" />;
  if (threads.data.threads.length === 0) return <EmptyState title="还没有发起过主题" />;
  return (
    <ListCard className="fds-stagger">
      {threads.data.threads.map((thread) => (
        <a
          key={thread.id}
          href={`/t/${thread.number}`}
          className="fds-row-accent relative block px-4 py-3 transition-colors hover:bg-card-hover"
        >
          <div className="flex items-center gap-2">
            {thread.isSolved ? (
              <Badge variant="success" size="sm" dot>
                已解决
              </Badge>
            ) : null}
            <span className="min-w-0 truncate text-sm font-medium text-foreground">
              {thread.title}
            </span>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-2xs text-subtle-foreground">
            <span className="text-muted-foreground">{thread.board.name}</span>
            <span className="font-mono tabular-nums">{thread.postCount} 回复</span>
            <span className="font-mono tabular-nums">{thread.viewCount} 浏览</span>
            <RelativeTime value={thread.lastPostedAt} locale="zh-CN" />
          </div>
        </a>
      ))}
    </ListCard>
  );
}

function PostList({ handle }: { handle: string }) {
  const posts = useProfilePosts(handle, true);
  if (posts.isPending) return <Skeleton className="h-40 w-full" />;
  if (posts.isError) return <Banner variant="destructive" title="没能加载回复" />;
  if (posts.data.posts.length === 0) return <EmptyState title="还没有回复过" />;
  return (
    <ListCard className="fds-stagger">
      {posts.data.posts.map((post) => (
        <a
          key={post.id}
          href={`/t/${post.thread.number}#floor-${post.floor}`}
          className="fds-row-accent relative block px-4 py-3 transition-colors hover:bg-card-hover"
        >
          <p className="line-clamp-2 text-sm text-foreground">{post.excerpt}</p>
          <div className="mt-1 flex items-center gap-3 text-2xs text-subtle-foreground">
            <span className="min-w-0 truncate text-muted-foreground">{post.thread.title}</span>
            <span className="shrink-0 font-mono tabular-nums">#{post.floor}</span>
            <RelativeTime value={post.createdAt} locale="zh-CN" className="shrink-0" />
          </div>
        </a>
      ))}
    </ListCard>
  );
}

export interface ProfileScreenProps {
  params?: { handle?: string };
  handle?: string;
}

export function ProfileScreen({ params, handle: handleProp }: ProfileScreenProps) {
  const handle = handleProp ?? params?.handle;
  const { user } = useSession();
  const profile = useProfile(handle);
  const achievements = useUserAchievements(handle);
  const [followDialog, setFollowDialog] = useState<FollowDirection | null>(null);
  const [tab, setTab] = useState<ActivityTab>("threads");

  if (profile.isPending) {
    return (
      <div className="px-4 md:px-6 py-6">
        <Skeleton className="h-40 w-full" />
        <Skeleton className="mt-6 h-64 w-full" />
      </div>
    );
  }

  if (profile.isError) {
    const gone = profile.error instanceof ApiError && profile.error.code === "not_found";
    return (
      <div className="px-4 md:px-6 py-6">
        <Banner variant={gone ? "info" : "destructive"} title={gone ? "这个成员不存在" : "没能加载资料"}>
          {gone ? "链接可能已经失效，或者账号已注销" : "请稍后再试"}
        </Banner>
      </div>
    );
  }

  const data = profile.data;
  const isOther = user !== null && user !== undefined && user.handle !== data.handle;
  const pinnedAchievements = achievements.data?.pinned ?? [];

  return (
    <div className="px-4 md:px-6 py-6">
      <Card>
        <div className="flex flex-col gap-4 p-5 sm:flex-row sm:items-start">
          <Avatar
            name={data.displayName}
            src={data.avatarUrl ?? undefined}
            size="xl"
            tone="primary"
          />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl font-semibold tracking-tight">{data.displayName}</h1>
              <Badge variant={data.role === "member" ? "outline" : "primary"} size="sm">
                {ROLE_LABELS[data.role] ?? data.role}
              </Badge>
            </div>
            <p className="mt-1 font-mono text-xs text-subtle-foreground">
              @{data.handle} · UID {data.memberNo}
            </p>
            {data.bio ? (
              <p className="mt-3 max-w-2xl whitespace-pre-line text-sm text-muted-foreground">
                {data.bio}
              </p>
            ) : null}
          </div>
          {isOther ? (
            <div className="flex shrink-0 items-center gap-2">
              <FollowButton handle={data.handle} following={data.viewerFollows === true} />
              <Button asChild variant="outline" size="sm">
                <a href={"/messages/" + data.handle}>
                  <Mail />
                  发私信
                </a>
              </Button>
              <BlockButton handle={data.handle} />
            </div>
          ) : null}
        </div>
        <div className="grid grid-cols-3 gap-1 border-t border-border px-2 py-2 sm:grid-cols-5">
          <Stat value={data.stats.threads} label="主题" />
          <Stat value={data.stats.posts} label="楼层" />
          <Stat value={data.stats.receivedLikes} label="获赞" />
          <Stat value={data.stats.following} label="关注" onClick={() => setFollowDialog("following")} />
          <Stat value={data.stats.followers} label="粉丝" onClick={() => setFollowDialog("followers")} />
        </div>
      </Card>

      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        <section className="min-w-0 lg:col-span-2">
          <Segmented value={tab} onValueChange={(next) => setTab(next as ActivityTab)}>
            <SegmentedItem value="threads">主题</SegmentedItem>
            <SegmentedItem value="posts">回复</SegmentedItem>
          </Segmented>
          <div className="mt-3">
            {tab === "threads" ? <ThreadList handle={data.handle} /> : <PostList handle={data.handle} />}
          </div>
        </section>

        <aside className="flex flex-col gap-4">
          <Card>
            <CardHeader>
              <CardTitle>信任等级</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="flex items-baseline gap-2">
                <span className="font-mono text-2xl font-semibold tabular-nums text-foreground">
                  {data.trustLevel}
                </span>
                <span>{TRUST_HINT[data.trustLevel] ?? "—"}</span>
              </div>
              <Progress value={data.trustLevel} max={3} size="sm" className="mt-3" />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>
                成就 · {achievements.data?.totalUnlocked ?? 0} / {achievements.data?.all.length ?? 0}
              </CardTitle>
            </CardHeader>
            <CardContent>
              {pinnedAchievements.length > 0 ? (
                <div className="flex flex-wrap gap-2">
                  {pinnedAchievements.map((ach) => (
                    <Tooltip key={ach.id}>
                      <TooltipTrigger asChild>
                        <span>
                          <Badge
                            variant="primary"
                            size="sm"
                          >
                            <Award className="size-3" />
                            {ach.title}
                          </Badge>
                        </span>
                      </TooltipTrigger>
                      <TooltipContent>{ach.description}</TooltipContent>
                    </Tooltip>
                  ))}
                </div>
              ) : (
                <span className="text-subtle-foreground">暂无选择展示的成就</span>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardContent className="flex flex-col gap-2 pt-4">
              <div className="flex items-center justify-between gap-3">
                <span>加入于</span>
                <RelativeTime value={data.createdAt} locale="zh-CN" className="font-mono text-xs" />
              </div>
              {data.lastSeenAt ? (
                <div className="flex items-center justify-between gap-3">
                  <span>最近在线</span>
                  <RelativeTime value={data.lastSeenAt} locale="zh-CN" className="font-mono text-xs" />
                </div>
              ) : null}
            </CardContent>
          </Card>
        </aside>
      </div>

      <FollowListDialog
        handle={data.handle}
        direction={followDialog}
        onClose={() => setFollowDialog(null)}
      />
    </div>
  );
}
