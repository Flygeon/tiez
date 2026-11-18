import {
  Avatar,
  Badge,
  Banner,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  EmptyState,
  ListCard,
  Progress,
  RelativeTime,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableRow,
} from "@flygeon/design-system";
import { ApiError } from "@/lib/api";
import { useProfile, useProfileThreads } from "@/features/search/queries";
import { useCurrencyLevel } from "@/features/currency/queries";
import { useSession } from "@/features/auth/session";

/**
 * 成员主页。
 *
 * 公开页面：不需要登录也能看。这是社区的名片 ——
 * 想了解一个人写过什么，不该先被要求注册。
 */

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
  3: "可以编辑条目",
};

export interface ProfileScreenProps {
  params?: { handle?: string };
  handle?: string;
}

export function ProfileScreen({ params, handle: handleProp }: ProfileScreenProps) {
  const handle = handleProp ?? params?.handle;
  const { user } = useSession();
  const profile = useProfile(handle);
  const threads = useProfileThreads(handle);
  const level = useCurrencyLevel(handle);

  if (profile.isPending) {
    return (
      <div className="px-4 md:px-6 py-6">
        <Skeleton className="h-24 w-full" />
        <Skeleton className="mt-4 h-40 w-full" />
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

  return (
    <div className="px-4 md:px-6 py-6">
      <div className="flex flex-wrap items-start gap-4">
        <Avatar
          name={data.displayName}
          src={data.avatarUrl ?? undefined}
          size="xl"
          tone="primary"
        />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight">{data.displayName}</h1>
            {data.title ? (
              <Badge variant="outline" size="sm">
                {data.title}
              </Badge>
            ) : null}
            <Badge variant={data.role === "member" ? "outline" : "primary"} size="sm">
              {ROLE_LABELS[data.role] ?? data.role}
            </Badge>
            <Badge variant="neutral" size="sm">
              信任等级 {data.trustLevel} · {TRUST_HINT[data.trustLevel] ?? "—"}
            </Badge>
            {level.data?.level ? (
              <Badge variant="primary" size="sm" dot>
                Lv.{level.data.level.level} {level.data.level.name}
              </Badge>
            ) : null}
            {user && user.handle !== data.handle ? (
              <Button asChild variant="outline" size="sm">
                <a href={"/messages/" + data.handle}>发私信</a>
              </Button>
            ) : null}
          </div>
          <p className="mt-1 font-mono text-xs text-subtle-foreground">@{data.handle}</p>
          {data.bio ? <p className="mt-2 max-w-2xl text-sm text-muted-foreground">{data.bio}</p> : null}
          <p className="mt-2 font-mono text-2xs text-subtle-foreground">
            加入于 <RelativeTime value={data.createdAt} locale="zh-CN" />
          </p>
        </div>
      </div>

      <Card className="mt-6">
        <CardHeader>
          <CardTitle>贡献</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableBody>
              <TableRow>
                <TableCell className="text-muted-foreground">发起主题</TableCell>
                <TableCell className="font-mono text-sm tabular-nums">{data.stats.threads}</TableCell>
              </TableRow>
              <TableRow>
                <TableCell className="text-muted-foreground">发表楼层</TableCell>
                <TableCell className="font-mono text-sm tabular-nums">{data.stats.posts}</TableCell>
              </TableRow>
              <TableRow>
                <TableCell className="text-muted-foreground">收到赞</TableCell>
                <TableCell className="font-mono text-sm tabular-nums">{data.stats.receivedLikes}</TableCell>
              </TableRow>
            </TableBody>
          </Table>
          {/* 信任等级用 Progress 表达「离下一级还有多远」——4 级为一个整体。 */}
          <Progress value={data.trustLevel} max={3} size="sm" className="mt-4" />
        </CardContent>
      </Card>

      <div className="mt-6">
        <h2 className="font-mono text-2xs uppercase tracking-widest text-subtle-foreground">
          发起的主题
        </h2>
        <div className="mt-2">
          {threads.isPending ? <Skeleton className="h-24 w-full" /> : null}
          {threads.data && threads.data.threads.length === 0 ? (
            <EmptyState title="还没有发起过主题" />
          ) : null}
          {threads.data && threads.data.threads.length > 0 ? (
            <ListCard>
              {threads.data.threads.map((thread) => (
                <a
                  key={thread.id}
                  href={`/t/${thread.id}`}
                  className="block px-4 py-3 hover:bg-card-hover"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    {thread.isSolved ? (
                      <Badge variant="success" size="sm" dot>
                        已解决
                      </Badge>
                    ) : null}
                    <span className="min-w-0 text-sm font-medium">{thread.title}</span>
                  </div>
                  <div className="mt-1 flex items-center gap-3 font-mono text-2xs text-subtle-foreground">
                    <span>{thread.postCount} 回复</span>
                    <RelativeTime value={thread.lastPostedAt} locale="zh-CN" />
                  </div>
                </a>
              ))}
            </ListCard>
          ) : null}
        </div>
      </div>
    </div>
  );
}