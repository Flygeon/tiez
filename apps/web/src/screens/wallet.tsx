import { useState } from "react";
import {
  Badge,
  Banner,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  EmptyState,
  Progress,
  RelativeTime,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@flygeon/design-system";
import { Coins, Flame } from "lucide-react";
import { useTrustProgress } from "@/features/trust/queries";
import { ApiError } from "@/lib/api";
import { useSession } from "@/features/auth/session";
import {
  useCheckIn,
  useCurrencyLevel,
  useCurrencyTransactions,
  useWallet,
} from "@/features/currency/queries";

/**
 * 钱包。
 *
 * 一页装下三件事：余额与签到、当前等级、流水。
 * 分成三页会让「我为什么少了 5 分」变成一个需要来回跳的问题 ——
 * 而人打开钱包通常正是带着这个疑问来的。
 */

const PAGE_SIZE = 20;

/** 流水类型的人话。没登记过的类型原样显示代号，好过统称「其他」。 */
const TYPE_LABELS: Record<string, string> = {
  thread_reward: "发布主题",
  reply_reward: "回复主题",
  like_reward: "获得点赞",
  check_in: "每日签到",
  reward_given: "打赏他人",
  reward_received: "收到打赏",
  admin_grant: "管理员发放",
  admin_deduct: "管理员扣除",
  initial: "初始余额",
};

export function WalletScreen() {
  const { user } = useSession();
  const [offset, setOffset] = useState(0);
  const [actionError, setActionError] = useState<string | null>(null);

  const wallet = useWallet(Boolean(user));
  const level = useCurrencyLevel(user?.handle);
  const transactions = useCurrencyTransactions(Boolean(user), offset);
  const checkIn = useCheckIn();

  if (!user) {
    return (
      <div className="mx-auto w-full max-w-3xl px-4 py-6 md:px-6">
        <EmptyState icon={<Coins />} title="登录后可以查看自己的积分" />
      </div>
    );
  }

  if (wallet.isPending) {
    return (
      <div className="mx-auto w-full max-w-3xl px-4 py-6 md:px-6">
        <Skeleton className="h-32 w-full" />
      </div>
    );
  }

  const data = wallet.data;
  const total = transactions.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const currentPage = Math.floor(offset / PAGE_SIZE) + 1;

  /**
   * 等级进度条：只画「当前档到下档」这一段里的位置。
   * 直接拿累计获得除以下一档门槛，会让 Lv.3 的人看着像 Lv.1 ——
   * 进度条回答的是「离下一档还有多远」，不是「离起点有多远」。
   */
  const tier = level.data?.level ?? null;
  const tierSpan = tier && tier.nextMinEarned !== null ? tier.nextMinEarned - tier.minEarned : 0;
  const tierProgress =
    tier === null
      ? 0
      : tier.nextMinEarned === null || tierSpan <= 0
        ? 100
        : Math.round(((tierSpan - tier.remaining) / tierSpan) * 100);

  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-6 md:px-6">
      <h1 className="text-2xl font-semibold tracking-tight">钱包</h1>

      {data && !data.currencyEnabled ? (
        <Banner variant="info" className="mt-4">
          本站还没有开启积分系统。
        </Banner>
      ) : null}

      <Card className="mt-4">
        <CardHeader>
          <CardTitle>余额</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {data?.balances.length ? (
            <div className="grid gap-3 md:grid-cols-3">
              {data.balances.map((item) => (
                <div key={item.currencyCode} className="rounded-md border border-border p-3">
                  <p className="text-xs text-muted-foreground">{item.name}</p>
                  <p className="mt-1 text-2xl font-semibold tabular-nums">
                    {item.balance.toLocaleString()}
                    {item.symbol ? (
                      <span className="ml-1 text-sm font-normal text-muted-foreground">
                        {item.symbol}
                      </span>
                    ) : null}
                  </p>
                  <p className="mt-1 text-xs text-subtle-foreground tabular-nums">
                    累计获得 {item.totalEarned.toLocaleString()} · 累计消费{" "}
                    {item.totalSpent.toLocaleString()}
                  </p>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">还没有积分账户。</p>
          )}

          {data?.checkIn.enabled ? (
            <div className="flex flex-wrap items-center gap-3 border-t border-border pt-4">
              <Button
                disabled={data.checkIn.todayDone || checkIn.isPending}
                onClick={() => {
                  setActionError(null);
                  checkIn.mutate(undefined, {
                    onError: (error) => {
                      setActionError(
                        error instanceof ApiError ? error.message : "网络请求失败，请重试",
                      );
                    },
                  });
                }}
              >
                <Flame />
                {data.checkIn.todayDone ? "今天已签到" : "签到"}
              </Button>
              <span className="text-sm text-muted-foreground tabular-nums">
                连续 {data.checkIn.streak} 天 · 累计 {data.checkIn.totalDays} 天
              </span>
              <Badge variant="outline" dot>
                {data.checkIn.todayDone ? "明天再来" : "本次 +" + data.checkIn.nextAmount}
              </Badge>
            </div>
          ) : null}

          {actionError ? <Banner variant="destructive">{actionError}</Banner> : null}
        </CardContent>
      </Card>

      {tier ? (
        <Card className="mt-4">
          <CardHeader>
            <CardTitle>等级</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex flex-wrap items-center gap-3">
              <Badge variant="primary" dot>
                Lv.{tier.level} {tier.name}
              </Badge>
              {tier.nextMinEarned === null ? (
                <span className="text-sm text-muted-foreground">已到最高等级</span>
              ) : (
                <span className="text-sm text-muted-foreground tabular-nums">
                  距离 Lv.{tier.level + 1} 还差 {tier.remaining.toLocaleString()}
                </span>
              )}
            </div>
            <Progress value={tierProgress} max={100} />
          </CardContent>
        </Card>
      ) : null}

      <TrustCard />

      <Card className="mt-4">
        <CardHeader>
          <CardTitle>流水</CardTitle>
        </CardHeader>
        <CardContent>
          {transactions.isPending ? (
            <Skeleton className="h-24 w-full" />
          ) : transactions.data?.transactions.length ? (
            <>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>时间</TableHead>
                    <TableHead>类型</TableHead>
                    <TableHead>说明</TableHead>
                    <TableHead>变动</TableHead>
                    <TableHead>余额</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {transactions.data.transactions.map((item) => (
                    <TableRow key={item.id}>
                      <TableCell className="whitespace-nowrap text-muted-foreground">
                        <RelativeTime value={item.createdAt} />
                      </TableCell>
                      <TableCell>{TYPE_LABELS[item.type] ?? item.type}</TableCell>
                      <TableCell className="text-muted-foreground">
                        {item.description ?? "—"}
                      </TableCell>
                      <TableCell
                        className={
                          item.amount > 0
                            ? "tabular-nums text-success-strong"
                            : "tabular-nums text-destructive"
                        }
                      >
                        {item.amount > 0 ? "+" + item.amount : item.amount}
                      </TableCell>
                      <TableCell className="tabular-nums text-muted-foreground">
                        {item.balanceAfter}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>

              <div className="mt-3 flex items-center justify-between">
                <span className="text-sm text-muted-foreground tabular-nums">
                  第 {currentPage} / {totalPages} 页
                </span>
                <div className="flex gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={offset === 0}
                    onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}
                  >
                    上一页
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={offset + PAGE_SIZE >= total}
                    onClick={() => setOffset(offset + PAGE_SIZE)}
                  >
                    下一页
                  </Button>
                </div>
              </div>
            </>
          ) : (
            <EmptyState icon={<Coins />} title="还没有流水" />
          )}
        </CardContent>
      </Card>
    </div>
  );
}

/**
 * 信任等级进度。
 *
 * 与上面的「等级」不是一回事：那个是积分攒出来的，这个是行为攒出来的，
 * 而且只升不降。放在同一页是因为它们回答的是同一个问题 —— 我在站里算什么身份。
 */
function TrustCard() {
  const progress = useTrustProgress(true);
  const data = progress.data?.progress ?? null;

  if (progress.isPending) return <Skeleton className="mt-4 h-24 w-full" />;
  if (!data) return null;

  const pending = data.rules.filter((rule) => !rule.met);

  return (
    <Card className="mt-4">
      <CardHeader>
        <CardTitle>信任等级</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <Badge variant="info" dot>
            信任 {data.level} 级
          </Badge>
          {data.next ? (
            <span className="text-sm text-muted-foreground">下一档：{data.next.name}</span>
          ) : (
            <span className="text-sm text-muted-foreground">已到最高档</span>
          )}
        </div>

        {pending.length === 0 ? null : (
          <div className="space-y-3">
            {pending.map((rule) => (
              <div key={rule.level} className="space-y-1">
                <p className="text-sm font-medium">
                  {rule.name}（{rule.level} 级）
                </p>
                {rule.groups.map((group, index) => (
                  <div key={index} className="flex flex-wrap gap-2">
                    {group.conditions.map((condition) => (
                      <Badge
                        key={condition.type}
                        variant={condition.met ? "success" : "outline"}
                        dot
                      >
                        {condition.label} {Math.min(condition.current, condition.required)}/
                        {condition.required}
                      </Badge>
                    ))}
                  </div>
                ))}
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
