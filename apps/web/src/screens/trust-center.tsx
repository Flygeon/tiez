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
  Segmented,
  SegmentedItem,
  Skeleton,
  Spinner,
  useToast,
} from "@flygeon/design-system";
import {
  ArrowRight,
  Award,
  Check,
  ChevronRight,
  Lock,
  Pin,
  ShieldCheck,
  Sparkles,
  Trophy,
} from "lucide-react";
import { useLocation } from "preact-iso";
import { ApiError } from "@/lib/api";
import { useSession } from "@/features/auth/session";
import { useCheckIn } from "@/features/currency/queries";
import {
  useClaimQuest,
  usePinAchievement,
  useProgressionOverview,
  type AchievementItem,
  type QuestItem,
} from "@/features/progression/queries";

const CATEGORY_LABELS: Record<string, string> = {
  all: "全部",
  post: "发帖",
  interact: "互动",
  streak: "坚持",
  rare: "稀有",
};

const TIER_LABELS: Record<string, string> = {
  bronze: "铜级",
  silver: "银级",
  gold: "金级",
};

const TIER_VARIANTS: Record<string, "outline" | "neutral" | "primary"> = {
  bronze: "outline",
  silver: "neutral",
  gold: "primary",
};

export function TrustCenterScreen() {
  const { user, isPending } = useSession();
  const { route } = useLocation();
  const { toast } = useToast();
  const [category, setCategory] = useState("all");

  const overview = useProgressionOverview(Boolean(user));
  const claim = useClaimQuest();
  const pin = usePinAchievement();
  const checkIn = useCheckIn();

  if (isPending || (user && overview.isPending)) {
    return (
      <div className="mx-auto w-full max-w-6xl px-4 py-6 md:px-6">
        <Skeleton className="h-44 w-full" />
        <Skeleton className="mt-6 h-56 w-full" />
      </div>
    );
  }

  if (!user) {
    return (
      <div className="mx-auto w-full max-w-4xl px-4 py-6 md:px-6">
        <Banner
          variant="info"
          title="登录后可查看任务进度、信任等级与成就"
          action={
            <div className="flex gap-2">
              <Button variant="outline" size="sm" onClick={() => route("/trust/matrix")}>
                查看等级权限
              </Button>
              <Button variant="primary" size="sm" onClick={() => route("/login")}>
                去登录
              </Button>
            </div>
          }
        />
      </div>
    );
  }

  if (overview.isError || !overview.data) {
    return (
      <div className="mx-auto w-full max-w-6xl px-4 py-6 md:px-6">
        <Banner variant="destructive" title="没能加载信任等级与任务数据" />
      </div>
    );
  }

  const data = overview.data;
  const totalEarned = data.points?.totalEarned ?? 0;
  const balance = data.points?.balance ?? 0;
  const nextPoints = data.nextLevel?.minPoints ?? totalEarned;
  const prevPoints =
    data.levels.find((l) => l.level === data.currentLevel)?.minPoints ?? 0;
  const span = Math.max(1, nextPoints - prevPoints);
  const nextPct = data.nextLevel
    ? Math.min(100, Math.max(0, Math.round(((totalEarned - prevPoints) / span) * 100)))
    : 100;

  const filteredAchievements = data.achievements.filter(
    (a) => category === "all" || a.category === category,
  );
  const unlockedAchievements = filteredAchievements.filter((a) => a.unlocked);
  const lockedAchievements = [...filteredAchievements.filter((a) => !a.unlocked)].sort(
    (a, b) => b.current / Math.max(1, b.target) - a.current / Math.max(1, a.target),
  );
  const pinnedAchievements = data.achievements.filter((a) => a.pinned);

  function handleClaim(quest: QuestItem) {
    claim.mutate(quest.id, {
      onSuccess: (res) => {
        toast({
          title: `已领取任务奖励 +${res.rewardPoints} 积分`,
          variant: "success",
        });
      },
      onError: (err) => {
        toast({
          title: err instanceof ApiError ? err.message : "领取失败",
          variant: "destructive",
        });
      },
    });
  }

  function handleTogglePin(ach: AchievementItem) {
    pin.mutate(
      { id: ach.id, pinned: !ach.pinned },
      {
        onSuccess: (res) => {
          toast({
            title: res.pinned ? "已设为个人主页展示" : "已取消主页展示",
            variant: "success",
          });
        },
        onError: (err) => {
          toast({
            title: err instanceof ApiError ? err.message : "操作失败",
            variant: "destructive",
          });
        },
      },
    );
  }

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-6 md:px-6">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">任务与成就</h1>
        <Segmented value="center" onValueChange={(v) => { if (v === "matrix") route("/trust/matrix"); }}>
          <SegmentedItem value="matrix">等级权限</SegmentedItem>
          <SegmentedItem value="center">任务与成就</SegmentedItem>
        </Segmented>
      </div>

      <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
        {/* 主列 */}
        <div className="min-w-0 flex-1 space-y-6">
          {/* 顶部英雄卡 */}
          <Card className="bg-surface">
            <CardContent className="space-y-5 pt-6">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-medium text-muted-foreground">当前信任等级</span>
                    <Badge variant="primary" size="sm">
                      Lv {data.currentLevel}
                    </Badge>
                  </div>
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="size-7 text-primary-strong" />
                    <span className="text-3xl font-bold tracking-tight">{data.levelName}</span>
                  </div>
                  {data.nextLevel ? (
                    <p className="text-xs text-muted-foreground">
                      距离下一级「{data.nextLevel.name}」还差 {Math.max(0, nextPoints - totalEarned)} 积分（需累计 {nextPoints} 积分）
                    </p>
                  ) : (
                    <p className="text-xs text-success-strong">已达到社区最高信任等级</p>
                  )}
                </div>

                <div className="text-right">
                  <p className="text-xs text-muted-foreground">当前可用积分</p>
                  <p className="mt-1 font-mono text-2xl font-semibold tabular-nums">
                    {balance.toLocaleString()}
                    <span className="ml-2 text-xs font-normal text-muted-foreground">
                      累计 {totalEarned.toLocaleString()}
                    </span>
                  </p>
                </div>
              </div>

              {data.nextLevel ? (
                <div className="space-y-2">
                  <Progress value={nextPct} />
                </div>
              ) : null}

              {/* 等级阶梯轨道 */}
              <div className="flex items-center justify-between gap-2 overflow-x-auto border-t border-border pt-4">
                {data.levels.map((node) => {
                  const isCurrent = node.level === data.currentLevel;
                  return (
                    <div
                      key={node.level}
                      className="flex min-w-16 flex-col items-center gap-1 text-center"
                    >
                      <span
                        className={
                          "grid size-8 place-items-center rounded-full border font-mono text-xs font-semibold " +
                          (isCurrent
                            ? "border-primary bg-primary text-primary-foreground"
                            : node.reached
                              ? "border-success bg-success-subtle text-success-strong"
                              : "border-border bg-surface-muted text-subtle-foreground")
                        }
                      >
                        {node.level}
                      </span>
                      <span
                        className={
                          "text-xs " +
                          (isCurrent ? "font-semibold text-foreground" : "text-muted-foreground")
                        }
                      >
                        {node.name}
                      </span>
                    </div>
                  );
                })}
              </div>
            </CardContent>
          </Card>

          {/* 任务区 */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold tracking-tight">任务</h2>
              <span className="text-xs text-muted-foreground">
                已完成 {data.quests.filter((q) => q.completed).length} / {data.quests.length}
              </span>
            </div>

            {data.quests.length === 0 ? (
              <EmptyState icon={<Sparkles />} title="当前没有开启的任务" />
            ) : (
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {data.quests.map((quest) => (
                  <Card key={quest.id} className="flex flex-col justify-between">
                    <CardContent className="flex h-full flex-col justify-between gap-3 pt-4">
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5">
                            <Badge variant={quest.completed ? "success" : "outline"} size="sm">
                              {quest.completed ? (
                                <Check className="size-3" />
                              ) : (
                                <span className="font-mono tabular-nums">
                                  {quest.progress}/{quest.target}
                                </span>
                              )}
                            </Badge>
                            <Badge variant={quest.period === "daily" ? "info" : "warning"} size="sm">
                              {quest.period === "daily" ? "每日" : "每周"}
                            </Badge>
                          </div>
                          {quest.metric !== "check_in" && quest.rewardPoints > 0 ? (
                            <span className="font-mono text-xs font-medium text-primary-strong">
                              +{quest.rewardPoints} 积分
                            </span>
                          ) : null}
                        </div>
                        <p className="mt-2.5 text-sm font-medium leading-snug">{quest.title}</p>
                      </div>

                      <div className="pt-1">
                        {quest.claimed ? (
                          <span className="text-xs text-subtle-foreground">
                            {quest.metric === "check_in" ? "已签到" : "已领取"}
                          </span>
                        ) : quest.completed ? (
                          <Button
                            type="button"
                            variant="primary"
                            size="xs"
                            disabled={claim.isPending}
                            onClick={() => handleClaim(quest)}
                          >
                            {claim.isPending ? <Spinner className="size-3" /> : null}
                            领取奖励
                          </Button>
                        ) : quest.metric === "check_in" ? (
                          <Button
                            type="button"
                            variant="primary"
                            size="xs"
                            disabled={checkIn.isPending}
                            onClick={() => {
                              checkIn.mutate(undefined, {
                                onSuccess: (res) => {
                                  void overview.refetch();
                                  toast({
                                    title: `签到成功 +${res.amount} 积分（连续 ${res.streak} 天）`,
                                    variant: "success",
                                  });
                                },
                                onError: (err) => {
                                  toast({
                                    title: err instanceof ApiError ? err.message : "签到失败",
                                    variant: "destructive",
                                  });
                                },
                              });
                            }}
                          >
                            {checkIn.isPending ? <Spinner className="size-3" /> : null}
                            一键签到
                          </Button>
                        ) : (
                          <Button
                            type="button"
                            variant="ghost"
                            size="xs"
                            className="px-0 text-primary-strong"
                            onClick={() => route(quest.actionHref || "/")}
                          >
                            {quest.actionLabel || "去看看"}
                            <ArrowRight className="size-3.5" />
                          </Button>
                        )}
                      </div>
                    </CardContent>
                  </Card>
                ))}
              </div>
            )}
          </section>

          {/* 成就区 */}
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h2 className="text-lg font-semibold tracking-tight">成就</h2>
                <span className="font-mono text-xs text-muted-foreground tabular-nums">
                  已解锁 {data.achievements.filter((a) => a.unlocked).length} / {data.achievements.length}
                </span>
              </div>
              <Segmented value={category} onValueChange={setCategory}>
                {Object.entries(CATEGORY_LABELS).map(([key, label]) => (
                  <SegmentedItem key={key} value={key}>
                    {label}
                  </SegmentedItem>
                ))}
              </Segmented>
            </div>

            {unlockedAchievements.length > 0 ? (
              <div className="space-y-2">
                <p className="font-mono text-2xs text-subtle-foreground">
                  已解锁 · {unlockedAchievements.length}
                </p>
                <div className="grid gap-3 sm:grid-cols-3 md:grid-cols-4">
                  {unlockedAchievements.map((ach) => (
                    <Card key={ach.id}>
                      <CardContent className="flex flex-col items-center gap-2 py-4 text-center">
                        <span className="grid size-11 place-items-center rounded-full bg-success-subtle text-success-strong">
                          <Trophy className="size-5" />
                        </span>
                        <div>
                          <p className="text-sm font-medium">{ach.title}</p>
                          <p className="mt-0.5 text-2xs text-muted-foreground">{ach.description}</p>
                        </div>
                        <div className="flex items-center gap-1">
                          <Badge variant={TIER_VARIANTS[ach.tier] ?? "outline"} size="sm">
                            {TIER_LABELS[ach.tier] ?? ach.tier}
                          </Badge>
                          <Button
                            type="button"
                            variant={ach.pinned ? "primary" : "ghost"}
                            size="xs"
                            disabled={pin.isPending}
                            onClick={() => handleTogglePin(ach)}
                          >
                            <Pin className="size-3" />
                            {ach.pinned ? "已展示" : "展示"}
                          </Button>
                        </div>
                      </CardContent>
                    </Card>
                  ))}
                </div>
              </div>
            ) : null}

            {lockedAchievements.length > 0 ? (
              <div className="space-y-2">
                <p className="font-mono text-2xs text-subtle-foreground">
                  未解锁 · {lockedAchievements.length}
                </p>
                <div className="space-y-2">
                  {lockedAchievements.map((ach) => {
                    const pct = Math.min(100, Math.round((ach.current / Math.max(1, ach.target)) * 100));
                    return (
                      <Card key={ach.id}>
                        <CardContent className="flex items-center gap-3 py-3">
                          <span className="grid size-9 shrink-0 place-items-center rounded-full bg-surface-muted text-subtle-foreground">
                            <Lock className="size-4" />
                          </span>
                          <div className="min-w-0 flex-1 space-y-1.5">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-medium">{ach.title}</span>
                              <Badge variant={TIER_VARIANTS[ach.tier] ?? "outline"} size="sm">
                                {TIER_LABELS[ach.tier] ?? ach.tier}
                              </Badge>
                              <span className="text-xs text-muted-foreground">{ach.description}</span>
                            </div>
                            <div className="flex items-center gap-2">
                              <Progress value={pct} className="max-w-xs flex-1" />
                              <span className="font-mono text-2xs text-subtle-foreground tabular-nums">
                                {ach.current}/{ach.target}
                              </span>
                            </div>
                          </div>
                          {ach.rewardPoints > 0 ? (
                            <span className="shrink-0 font-mono text-xs font-medium text-primary-strong">
                              +{ach.rewardPoints} 积分
                            </span>
                          ) : null}
                        </CardContent>
                      </Card>
                    );
                  })}
                </div>
              </div>
            ) : null}
          </section>
        </div>

        {/* 右侧栏 */}
        <aside className="w-full shrink-0 space-y-4 lg:w-72">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-sm">主页展示</CardTitle>
              <span className="font-mono text-xs text-muted-foreground tabular-nums">
                {pinnedAchievements.length} / 3
              </span>
            </CardHeader>
            <CardContent className="space-y-2">
              {pinnedAchievements.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  在左侧点击已解锁成就的「展示」按钮，最多可选择 3 个放在个人主页。
                </p>
              ) : (
                pinnedAchievements.map((ach) => (
                  <div
                    key={ach.id}
                    className="flex items-center justify-between gap-2 rounded-sm border border-border px-2.5 py-2"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <Award className="size-4 shrink-0 text-primary-strong" />
                      <span className="truncate text-xs font-medium">{ach.title}</span>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      onClick={() => handleTogglePin(ach)}
                    >
                      撤下
                    </Button>
                  </div>
                ))
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm">积分明细</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2.5">
              {data.recentRewards.length === 0 ? (
                <p className="text-xs text-muted-foreground">暂无积分变化记录</p>
              ) : (
                data.recentRewards.map((item) => (
                  <div key={item.id} className="flex items-start justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <p className="truncate text-foreground">{item.description ?? "积分变动"}</p>
                      <RelativeTime
                        value={item.createdAt}
                        locale="zh-CN"
                        className="font-mono text-2xs text-subtle-foreground"
                      />
                    </div>
                    <span
                      className={
                        "shrink-0 font-mono font-medium " +
                        (item.amount >= 0 ? "text-success-strong" : "text-destructive")
                      }
                    >
                      {item.amount >= 0 ? `+${item.amount}` : item.amount}
                    </span>
                  </div>
                ))
              )}
            </CardContent>
          </Card>

          <Card className="transition-colors hover:bg-accent">
            <CardContent className="flex items-center justify-between gap-2 py-3.5">
              <span className="text-sm font-medium">各等级能做什么</span>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="查看各等级权限"
                onClick={() => route("/trust/matrix")}
              >
                <ChevronRight />
              </Button>
            </CardContent>
          </Card>
        </aside>
      </div>
    </div>
  );
}
