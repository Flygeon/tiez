import { useState } from "react";
import {
  Badge,
  Banner,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Checkbox,
  EmptyState,
  Input,
  ListCard,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
  Segmented,
  SegmentedItem,
  useToast,
} from "@flygeon/design-system";
import { useLocation } from "preact-iso";
import { ArrowLeft, ArrowRight, ArrowUpRight, Coins, Highlighter, Layers, Search, Store, Ticket } from "lucide-react";
import { useSession } from "@/features/auth/session";
import { useMyShopCodes, usePurchaseShopItem, useShop } from "@/features/community/queries";
import { useWallet } from "@/features/currency/queries";
import { useProfileThreads } from "@/features/search/queries";
import { SHOP_EFFECT_LABELS, THREAD_EFFECTS } from "@/lib/shop";
import type { ShopItem } from "@/lib/types";

const CODE_STATUS: Record<"issued" | "redeemed" | "revoked", { label: string; variant: "success" | "outline" }> = {
  issued: { label: "未使用", variant: "success" },
  redeemed: { label: "已使用", variant: "outline" },
  revoked: { label: "已作废", variant: "outline" },
};

/** 积分商店：商品由后台自定义，效果分三类——主题高亮、兑换码、邀请码 */
export function ShopScreen() {
  const { user, isPending } = useSession();
  const { route } = useLocation();
  const shop = useShop(Boolean(user));
  const wallet = useWallet(Boolean(user));
  const threads = useProfileThreads(user?.handle);
  const codes = useMyShopCodes(Boolean(user));
  const purchase = usePurchaseShopItem();
  const { toast } = useToast();
  const [selectedItem, setSelectedItem] = useState<ShopItem | null>(null);
  const [selectedThreadId, setSelectedThreadId] = useState("");
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [lastCode, setLastCode] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState("store");
  const [category, setCategory] = useState("all");
  const [search, setSearch] = useState("");
  const [sortOrder, setSortOrder] = useState("recommended");

  if (isPending) {
    return (
      <div className="px-4 md:px-6 py-6">
        <Skeleton className="h-8 w-40" />
        <Skeleton className="mt-4 h-64 w-full" />
      </div>
    );
  }

  if (!user) {
    return (
      <div className="px-4 md:px-6 py-6">
        <Banner
          variant="info"
          title="商店需要先登录"
          action={
            <Button variant="primary" size="sm" onClick={() => route("/login")}>
              去登录
            </Button>
          }
        />
      </div>
    );
  }

  const items = shop.data?.items ?? [];
  const currency = shop.data?.currency ?? wallet.data?.currencies[0];
  const balance =
    wallet.data?.balances.find((entry) => entry.currencyCode === currency?.code)?.balance ?? 0;
  const own = threads.data?.threads ?? [];
  const categories = [
    { value: "all", label: "全部商品", count: items.length },
    ...(["thread_highlight", "redemption_code", "invitation_code"] as const)
      .map((effect) => ({
        value: effect,
        label: SHOP_EFFECT_LABELS[effect],
        count: items.filter((item) => item.effect === effect).length,
      }))
      .filter((item) => item.count > 0),
  ];
  const normalizedSearch = search.trim().toLocaleLowerCase();
  const visibleItems = items
    .filter((item) => category === "all" || item.effect === category)
    .filter((item) =>
      !normalizedSearch ||
      `${item.title} ${item.description} ${SHOP_EFFECT_LABELS[item.effect]}`
        .toLocaleLowerCase()
        .includes(normalizedSearch),
    );
  if (sortOrder === "price-low") visibleItems.sort((a, b) => a.price - b.price);
  if (sortOrder === "price-high") visibleItems.sort((a, b) => b.price - a.price);
  const selectedThread = own.find((thread) => thread.id === selectedThreadId);
  const requiresThread = selectedItem ? THREAD_EFFECTS.has(selectedItem.effect) : false;
  const effectDescription = selectedItem
    ? selectedItem.effect === "thread_highlight"
      ? `为所选主题高亮 ${selectedItem.durationDays} 天`
      : selectedItem.effect === "invitation_code"
        ? "生成一个一次性邀请码，发放至当前账号"
        : "生成一个兑换码，发放至当前账号"
    : "";

  function buy(item: ShopItem, thread?: { id: string; title: string }) {
    purchase.mutate(
      { itemId: item.id, threadId: thread?.id },
      {
        onSuccess: (result) => {
          setSelectedItem(null);
          setSelectedThreadId("");
          setAcceptedTerms(false);
          if (result.code) {
            setLastCode(result.code);
            setActiveTab("codes");
            void navigator.clipboard?.writeText(result.code).catch(() => {});
            toast({ title: "已生成兑换码，已复制", variant: "success" });
          } else {
            toast({ title: "购买成功", variant: "success" });
          }
        },
        onError: (error) => {
          toast({ title: error.message, variant: "destructive" });
        },
      },
    );
  }

  if (selectedItem) {
    const canPurchase =
      acceptedTerms &&
      balance >= selectedItem.price &&
      (!requiresThread || Boolean(selectedThread)) &&
      !purchase.isPending;
    const balanceAfter = balance - selectedItem.price;

    return (
      <div className="mx-auto w-full max-w-6xl px-4 py-5 md:px-6 md:py-6">
        <Button
          variant="ghost"
          size="sm"
          className="mb-4 px-0"
          onClick={() => {
            setSelectedItem(null);
            setSelectedThreadId("");
            setAcceptedTerms(false);
          }}
        >
          <ArrowLeft />返回列表
        </Button>
        <h1 className="text-2xl font-semibold text-foreground">确认兑换</h1>
        <p className="mt-1 text-sm text-muted-foreground">核对商品与支付信息，再完成兑换。</p>

        <Card className="mt-5">
          <CardContent className="flex flex-col gap-4 py-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 items-center gap-3">
              <span className="flex size-11 shrink-0 items-center justify-center rounded-md bg-primary-subtle text-primary-strong">
                {requiresThread ? <Highlighter className="size-5" /> : <Ticket className="size-5" />}
              </span>
              <div className="min-w-0">
                <Badge variant="outline" size="sm">{SHOP_EFFECT_LABELS[selectedItem.effect]}</Badge>
                <h2 className="mt-1 text-lg font-semibold text-foreground">{selectedItem.title}</h2>
                {selectedItem.description ? (
                  <p className="mt-1 text-sm text-muted-foreground">{selectedItem.description}</p>
                ) : null}
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2 text-muted-foreground">
              <Coins className="size-5 text-warning-strong" />
              <span className="font-mono text-2xl font-semibold tabular-nums text-foreground">
                {selectedItem.price.toLocaleString()}
              </span>
              <span className="text-sm">{currency?.name ?? ""}</span>
            </div>
          </CardContent>
        </Card>

        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <span className="flex size-6 items-center justify-center rounded-full bg-primary-subtle text-xs font-semibold text-primary-strong">1</span>
                {requiresThread ? "选择要高亮的主题" : "兑换说明"}
              </CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              {requiresThread ? (
                <>
                  {threads.isPending ? <Skeleton className="h-10 w-full" /> : null}
                  {threads.isError ? <Banner variant="destructive" title="没能加载你的主题" /> : null}
                  {threads.data && own.length === 0 ? (
                    <EmptyState
                      icon={<Highlighter />}
                      title="你还没有发布过主题"
                      action={<Button variant="outline" size="sm" onClick={() => route("/new")}>去发帖</Button>}
                    />
                  ) : null}
                  {own.length > 0 ? (
                    <Select value={selectedThreadId} onValueChange={setSelectedThreadId}>
                      <SelectTrigger aria-label="选择要高亮的主题" className="w-full">
                        <SelectValue placeholder="请选择自己发布的主题" />
                      </SelectTrigger>
                      <SelectContent>
                        {own.map((thread) => (
                          <SelectItem key={thread.id} value={thread.id}>{thread.title}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  ) : null}
                </>
              ) : (
                <div className="flex items-start gap-3 rounded-md border border-border bg-surface-muted p-4">
                  <Ticket className="mt-0.5 size-4 shrink-0 text-primary-strong" />
                  <div>
                    <p className="text-sm font-medium text-foreground">发放至当前账号</p>
                    <p className="mt-1 text-sm text-muted-foreground">{effectDescription}</p>
                  </div>
                </div>
              )}
              <div className="border-t border-border pt-3">
                <div className="flex items-center justify-between gap-3 text-sm">
                  <span className="text-muted-foreground">兑换效果</span>
                  <span className="text-right font-medium text-foreground">{effectDescription}</span>
                </div>
                {requiresThread ? (
                  <div className="mt-3 flex items-center justify-between gap-3 text-sm">
                    <span className="text-muted-foreground">所选主题</span>
                    <span className="max-w-full truncate text-right font-medium text-foreground sm:max-w-sm">
                      {selectedThread?.title ?? "请先选择主题"}
                    </span>
                  </div>
                ) : null}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex flex-wrap items-center justify-between gap-3">
                <span className="flex items-center gap-2">
                  <span className="flex size-6 items-center justify-center rounded-full bg-primary-subtle text-xs font-semibold text-primary-strong">2</span>
                  确认与支付
                </span>
                <span className="flex items-center gap-1.5 font-mono text-xl tabular-nums text-foreground">
                  <Coins className="size-5 text-warning-strong" />
                  {selectedItem.price.toLocaleString()}
                  <span className="font-sans text-sm font-normal text-muted-foreground">{currency?.name ?? ""}</span>
                </span>
              </CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              <div className="flex flex-col gap-3 rounded-md border border-border bg-surface-muted p-4">
                <p className="text-sm font-semibold text-foreground">确认本次兑换</p>
                <div className="flex items-center justify-between gap-4 text-sm">
                  <span className="text-muted-foreground">兑换商品</span>
                  <span className="text-right font-medium text-foreground">{selectedItem.title}</span>
                </div>
                <div className="flex items-center justify-between gap-4 text-sm">
                  <span className="text-muted-foreground">兑换对象</span>
                  <span className="text-right font-medium text-foreground">
                    {requiresThread ? selectedThread?.title ?? "请先选择主题" : "当前账号"}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-4 text-sm">
                  <span className="text-muted-foreground">余额变化</span>
                  <span className="font-mono font-medium tabular-nums text-foreground">
                    {balance.toLocaleString()} → {balanceAfter.toLocaleString()} {currency?.name ?? ""}
                  </span>
                </div>
              </div>

              {balance < selectedItem.price ? (
                <Banner variant="warning" title={`余额不足，还差 ${(selectedItem.price - balance).toLocaleString()} ${currency?.name ?? "积分"}`} />
              ) : null}
              {requiresThread && !selectedThread ? (
                <Banner variant="info" title="请选择一个自己发布的主题" />
              ) : null}

              <div className="flex items-start gap-3">
                <Checkbox
                  checked={acceptedTerms}
                  onCheckedChange={setAcceptedTerms}
                  aria-label="确认商品效果和兑换说明"
                  className="mt-0.5"
                />
                <span className="text-sm text-muted-foreground">我已确认商品效果、兑换对象及发放说明</span>
              </div>
              <Button
                variant="primary"
                size="lg"
                className="w-full"
                disabled={!canPurchase}
                onClick={() => {
                  if (!selectedItem) return;
                  buy(selectedItem, selectedThread ? { id: selectedThread.id, title: selectedThread.title } : undefined);
                }}
              >
                确认兑换，支付 {selectedItem.price.toLocaleString()} {currency?.name ?? "积分"}
                <ArrowRight />
              </Button>
            </CardContent>
          </Card>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-5 md:px-6 md:py-6">
      <Card>
        <CardContent className="flex flex-col gap-5 py-5 sm:flex-row sm:items-center sm:justify-between sm:py-6">
          <div className="flex min-w-0 items-center gap-4">
            <span className="flex size-12 shrink-0 items-center justify-center rounded-md bg-warning-subtle text-warning-strong">
              <Store className="size-6" />
            </span>
            <h1 className="text-2xl font-semibold text-foreground">积分商店</h1>
          </div>
          {currency ? (
            <Button
              variant="outline"
              size="md"
              className="h-auto w-full justify-between gap-6 px-4 py-3 sm:w-56"
              onClick={() => route("/trust")}
            >
              <span className="flex flex-col items-start gap-1">
                <span className="text-xs text-muted-foreground">可用{currency.name}</span>
                <span className="font-mono text-2xl font-semibold tabular-nums text-foreground">{balance}</span>
              </span>
              <ArrowUpRight className="size-4 text-muted-foreground" />
            </Button>
          ) : null}
        </CardContent>
      </Card>

      {shop.isError || wallet.isError ? (
        <Banner variant="destructive" title="没能加载商店" className="mt-4" />
      ) : null}
      {lastCode ? (
        <Banner variant="success" title={`兑换码 ${lastCode}`} className="mt-4">
          已复制。在「我的兑换码」里也能随时查看。
        </Banner>
      ) : null}
      {shop.isSuccess && items.length === 0 ? (
        <EmptyState className="mt-4" icon={<Store />} title="商店还没有上架商品" />
      ) : null}

      <Segmented value={activeTab} onValueChange={setActiveTab} className="mt-4 w-full sm:w-auto">
        <SegmentedItem value="store"><Store />商品商城</SegmentedItem>
        <SegmentedItem value="codes"><Ticket />我的兑换码</SegmentedItem>
      </Segmented>
      {activeTab === "store" && shop.isPending ? (
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3" aria-hidden="true">
          {Array.from({ length: 3 }, (_, index) => (
            <Card key={index}>
              <CardContent className="flex flex-col gap-4 pt-4">
                <div className="space-y-2">
                  <Skeleton className="h-5 w-2/3" />
                  <Skeleton className="h-4 w-full" />
                </div>
                <div className="flex items-center justify-between border-t border-border pt-3">
                  <Skeleton className="h-5 w-16" />
                  <Skeleton className="h-9 w-24" />
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      ) : null}
      {activeTab === "store" && shop.isSuccess ? (
        <div className="pt-4">
            <Card>
              <CardHeader className="flex-row items-center justify-between">
                <CardTitle>商品分类</CardTitle>
                <span className="text-xs text-muted-foreground">{items.length} 件商品</span>
              </CardHeader>
              <CardContent className="grid grid-cols-1 gap-2 pb-4 sm:grid-cols-2 lg:grid-cols-4">
                {categories.map((item) => (
                  <Button
                    key={item.value}
                    variant="outline"
                    size="md"
                    aria-pressed={category === item.value}
                    className={
                      "h-auto min-h-20 w-full justify-start gap-3 whitespace-normal px-3 py-3 text-left " +
                      (category === item.value ? "border-primary bg-primary-subtle text-primary-strong" : "")
                    }
                    onClick={() => setCategory(item.value)}
                  >
                    <Layers className="size-5 shrink-0" />
                    <span className="flex min-w-0 flex-1 flex-col items-start gap-1">
                      <span className="text-sm font-semibold">{item.label}</span>
                      <span className="text-xs font-normal text-muted-foreground">{item.count} 件商品</span>
                    </span>
                  </Button>
                ))}
              </CardContent>
            </Card>

            <h2 className="mb-3 mt-6 text-lg font-semibold text-foreground">发现好物</h2>
            <div className="flex flex-col gap-2 rounded-md border border-border bg-card p-3 sm:flex-row">
              <div className="relative min-w-0 flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  aria-label="搜索商品"
                  value={search}
                  onChange={(event) => setSearch(event.currentTarget.value)}
                  className="pl-10"
                />
              </div>
              <Select value={sortOrder} onValueChange={setSortOrder}>
                <SelectTrigger aria-label="商品排序" className="w-full sm:w-44">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="recommended">推荐排序</SelectItem>
                  <SelectItem value="price-low">积分从低到高</SelectItem>
                  <SelectItem value="price-high">积分从高到低</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {visibleItems.length === 0 ? (
              <EmptyState className="mt-4" title="没有匹配的商品" />
            ) : (
              <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {visibleItems.map((item) => (
                  <Card key={item.id} className="flex min-w-0 flex-col">
                    <CardContent className="flex h-full flex-col gap-4 pt-4">
                      <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-foreground">{item.title}</span>
                        <Badge variant="neutral" size="sm">{SHOP_EFFECT_LABELS[item.effect]}</Badge>
                      </div>
                      {item.description ? <p className="mt-1 text-xs text-muted-foreground">{item.description}</p> : null}
                      {item.effect === "thread_highlight" ? (
                        <p className="mt-1 text-xs text-muted-foreground">高亮 {item.durationDays} 天</p>
                      ) : null}
                      </div>
                      <div className="flex items-center justify-between gap-3 border-t border-border pt-3">
                      <span className="font-mono text-sm font-semibold tabular-nums text-foreground">
                        {item.price} <span className="font-sans font-normal text-muted-foreground">{currency?.name ?? ""}</span>
                      </span>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          setSelectedItem(item);
                          setSelectedThreadId("");
                          setAcceptedTerms(false);
                        }}
                      >
                        查看详情<ArrowRight />
                      </Button>
                      </div>
                    </CardContent>
                  </Card>
                ))}
              </div>
            )}

        </div>
      ) : null}

      {activeTab === "codes" ? (
        <div className="pt-4">
            {codes.isPending ? <Skeleton className="h-24 w-full" /> : null}
            {codes.data && codes.data.codes.length === 0 ? <EmptyState title="还没有兑换码或邀请码" /> : null}
            {codes.data && codes.data.codes.length > 0 ? (
              <ListCard>
                {codes.data.codes.map((code) => (
                  <div key={`${code.effect}:${code.id}`} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:gap-3">
                    <span className="break-all font-mono text-sm text-foreground sm:min-w-0 sm:flex-1">{code.code}</span>
                    <span className="text-xs text-subtle-foreground">{code.itemTitle}</span>
                    <div className="flex items-center justify-between gap-3 sm:ml-auto sm:justify-end">
                      <Badge variant={CODE_STATUS[code.status].variant} size="sm">{CODE_STATUS[code.status].label}</Badge>
                      <Button
                        variant="ghost"
                        size="xs"
                        onClick={() => {
                          void navigator.clipboard?.writeText(code.code).then(
                            () => toast({ title: "已复制", variant: "success" }),
                            () => toast({ title: "复制失败", variant: "destructive" }),
                          );
                        }}
                      >
                        复制
                      </Button>
                    </div>
                  </div>
                ))}
              </ListCard>
            ) : null}
        </div>
      ) : null}

    </div>
  );
}
