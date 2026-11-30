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
  ConfirmDialog,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  Field,
  FieldHint,
  FieldLabel,
  Input,
  RelativeTime,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
  Spinner,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Textarea,
} from "@flygeon/design-system";
import { Coins, Pencil, Plus, Trash2 } from "lucide-react";
import { ApiError } from "@/lib/api";
import { useAdminUsers } from "@/features/search/queries";
import type { ShopEffect, ShopItem } from "@/lib/types";
import { SHOP_EFFECT_LABELS } from "@/lib/shop";
import {
  useAdminShopItems,
  useDeleteShopItem,
  useSaveShopItem,
} from "@/features/community/queries";
import {
  useAdjustBalance,
  useAdminCurrencies,
  useAdminTransactions,
  useDeleteCurrency,
  useSaveCurrency,
  type AdminCurrencyItem,
} from "@/features/currency/queries";

/** 积分后台：货币、商品、手动增减与流水；发帖/打赏这类规则数字仍留在站点设置 */

export function CurrencyPanel() {
  return (
    <div className="mt-4 space-y-4">
      <CurrencyTable />
      <ShopCard />
      <AdjustCard />
      <TransactionsCard />
    </div>
  );
}

/** 商店：商品由后台自定义，增删改都在这里；目前效果只有「主题高亮」 */
function ShopCard() {
  const items = useAdminShopItems(true);
  const remove = useDeleteShopItem();
  const [editing, setEditing] = useState<ShopItem | "new" | null>(null);
  const [pendingDelete, setPendingDelete] = useState<ShopItem | null>(null);
  const [error, setError] = useState<string | null>(null);

  const list = items.data?.items ?? [];

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <CardTitle>商店</CardTitle>
        <Button size="sm" onClick={() => setEditing("new")}>
          <Plus />
          新增商品
        </Button>
      </CardHeader>
      <CardContent className="space-y-3">
        {error ? (
          <Banner variant="destructive" title="没能完成">
            {error}
          </Banner>
        ) : null}
        {items.isPending ? <Skeleton className="h-20 w-full" /> : null}
        {items.isSuccess && list.length === 0 ? <EmptyState title="还没有商品" /> : null}
        {list.length > 0 ? (
          <div className="overflow-hidden rounded-card border border-card-border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>名称</TableHead>
                  <TableHead>效果</TableHead>
                  <TableHead>价格</TableHead>
                  <TableHead>天数</TableHead>
                  <TableHead>状态</TableHead>
                  <TableHead>排序</TableHead>
                  <TableHead>操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {list.map((item) => (
                  <TableRow key={item.id}>
                    <TableCell>
                      <div className="text-sm font-medium">{item.title}</div>
                      <div className="font-mono text-2xs text-subtle-foreground">{item.slug}</div>
                    </TableCell>
                    <TableCell className="text-xs">{SHOP_EFFECT_LABELS[item.effect]}</TableCell>
                    <TableCell className="font-mono text-xs tabular-nums">
                      {item.price}
                      <span className="ml-1 text-subtle-foreground">
                        {item.currencyCode ?? "默认货币"}
                      </span>
                    </TableCell>
                    <TableCell className="font-mono text-xs tabular-nums">{item.durationDays}</TableCell>
                    <TableCell>
                      <Badge variant={item.isActive ? "success" : "outline"} size="sm">
                        {item.isActive ? "上架" : "下架"}
                      </Badge>
                    </TableCell>
                    <TableCell className="font-mono text-xs tabular-nums">{item.sortOrder}</TableCell>
                    <TableCell>
                      <div className="flex items-center gap-1">
                        <Button variant="ghost" size="icon-xs" aria-label="编辑商品" onClick={() => setEditing(item)}>
                          <Pencil />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          aria-label="删除商品"
                          onClick={() => setPendingDelete(item)}
                        >
                          <Trash2 />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        ) : null}
      </CardContent>

      {editing ? (
        <ShopItemDialog
          item={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onError={setError}
        />
      ) : null}

      <ConfirmDialog
        open={pendingDelete !== null}
        onOpenChange={(next) => {
          if (!next) setPendingDelete(null);
        }}
        title={`删除商品「${pendingDelete?.title ?? ""}」？`}
        description="删除后商店里不再显示；已经买过的记录与主题高亮不受影响。"
        confirmLabel="删除"
        tone="destructive"
        loading={remove.isPending}
        onConfirm={() => {
          if (!pendingDelete) return;
          remove.mutate(pendingDelete.id, {
            onSuccess: () => setPendingDelete(null),
            onError: (e) => {
              setPendingDelete(null);
              setError(e instanceof ApiError ? e.message : "删除失败");
            },
          });
        }}
      />
    </Card>
  );
}

/** 新增/编辑商品。效果目前只有主题高亮，slug 建好后不可改（购买记录按 id 记，slug 只用于识别） */
function ShopItemDialog({
  item,
  onClose,
  onError,
}: {
  item: ShopItem | null;
  onClose: () => void;
  onError: (message: string) => void;
}) {
  const save = useSaveShopItem(item?.id ?? null);
  const currencies = useAdminCurrencies(true);
  const [slug, setSlug] = useState(item?.slug ?? "");
  const [title, setTitle] = useState(item?.title ?? "");
  const [description, setDescription] = useState(item?.description ?? "");
  const [price, setPrice] = useState(String(item?.price ?? 50));
  const [currencyCode, setCurrencyCode] = useState(item?.currencyCode ?? "default");
  const [durationDays, setDurationDays] = useState(String(item?.durationDays ?? 3));
  const [effect, setEffect] = useState<ShopEffect>(item?.effect ?? "thread_highlight");
  const [codePrefix, setCodePrefix] = useState(item?.codePrefix ?? "TIEZ");
  const [isActive, setIsActive] = useState(item?.isActive ?? true);
  const [sortOrder, setSortOrder] = useState(String(item?.sortOrder ?? 0));
  const [failure, setFailure] = useState<string | null>(null);

  function submit() {
    setFailure(null);
    save.mutate(
      {
        slug: slug.trim().toLowerCase(),
        title: title.trim(),
        description: description.trim(),
        price: Number(price),
        currencyCode: currencyCode === "default" ? null : currencyCode,
        durationDays: Number(durationDays),
        effect,
        codePrefix: codePrefix.trim() || "TIEZ",
        isActive,
        sortOrder: Number(sortOrder),
      },
      {
        onSuccess: () => onClose(),
        onError: (e) => {
          const message = e instanceof ApiError ? e.message : "保存失败，请重试";
          setFailure(message);
          onError(message);
        },
      },
    );
  }

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{item ? "编辑商品" : "新增商品"}</DialogTitle>
        </DialogHeader>
        {failure ? <Banner variant="destructive" title="没能保存">{failure}</Banner> : null}
        <div className="space-y-3 py-2">
          <Field>
            <FieldLabel htmlFor="shop-item-slug">标识（小写字母、数字、下划线）</FieldLabel>
            <Input
              id="shop-item-slug"
              value={slug}
              disabled={Boolean(item)}
              onInput={(event) => setSlug((event.target as HTMLInputElement).value)}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="shop-item-title">名称</FieldLabel>
            <Input
              id="shop-item-title"
              value={title}
              onInput={(event) => setTitle((event.target as HTMLInputElement).value)}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="shop-item-desc">说明</FieldLabel>
            <Textarea
              id="shop-item-desc"
              rows={2}
              value={description}
              onInput={(event) => setDescription((event.target as HTMLTextAreaElement).value)}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="shop-item-effect">效果</FieldLabel>
            <Select value={effect} onValueChange={(value) => setEffect(value as ShopEffect)}>
              <SelectTrigger id="shop-item-effect" className="w-44">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(Object.keys(SHOP_EFFECT_LABELS) as ShopEffect[]).map((value) => (
                  <SelectItem key={value} value={value}>
                    {SHOP_EFFECT_LABELS[value]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          {effect === "thread_highlight" ? (
            <FieldHint>买下后给自己的某个主题挂高亮；天数见下面的「高亮天数」。</FieldHint>
          ) : effect === "redemption_code" ? (
            <FieldHint>
              买下后给买家生成一枚兑换码；你在自己的兑换站调用 <code>POST /api/redeem</code>
              （请求头 <code>X-Redeem-Key</code>，密钥在「站点设置 → 积分」里配）核销。
            </FieldHint>
          ) : (
            <FieldHint>买下后生成一枚一次性邀请码，90 天过期，与后台发的邀请码同一张表。</FieldHint>
          )}
          {effect === "redemption_code" ? (
            <Field>
              <FieldLabel htmlFor="shop-item-prefix">兑换码前缀</FieldLabel>
              <Input
                id="shop-item-prefix"
                className="w-40"
                value={codePrefix}
                onInput={(event) => setCodePrefix((event.target as HTMLInputElement).value)}
              />
            </Field>
          ) : null}
          <div className="flex flex-wrap gap-3">
            <Field>
              <FieldLabel htmlFor="shop-item-price">价格</FieldLabel>
              <Input
                id="shop-item-price"
                type="number"
                min={1}
                className="w-32"
                value={price}
                onInput={(event) => setPrice((event.target as HTMLInputElement).value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="shop-item-currency">货币</FieldLabel>
              <Select value={currencyCode} onValueChange={setCurrencyCode}>
                <SelectTrigger id="shop-item-currency" className="w-40">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="default">默认货币</SelectItem>
                  {(currencies.data?.currencies ?? []).map((currency) => (
                    <SelectItem key={currency.code} value={currency.code}>
                      {currency.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field>
              <FieldLabel htmlFor="shop-item-days">高亮天数</FieldLabel>
              <Input
                id="shop-item-days"
                type="number"
                min={1}
                max={365}
                className="w-32"
                disabled={effect !== "thread_highlight"}
                value={durationDays}
                onInput={(event) => setDurationDays((event.target as HTMLInputElement).value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="shop-item-sort">排序</FieldLabel>
              <Input
                id="shop-item-sort"
                type="number"
                min={0}
                className="w-32"
                value={sortOrder}
                onInput={(event) => setSortOrder((event.target as HTMLInputElement).value)}
              />
            </Field>
          </div>
          <div className="flex items-center justify-between gap-2">
            <FieldLabel htmlFor="shop-item-active">上架</FieldLabel>
            <Switch id="shop-item-active" checked={isActive} onCheckedChange={setIsActive} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="secondary" onClick={onClose}>
            取消
          </Button>
          <Button variant="primary" disabled={save.isPending} onClick={submit}>
            {save.isPending ? <Spinner className="size-4" /> : null}
            保存
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CurrencyTable() {
  const currencies = useAdminCurrencies(true);
  const [editing, setEditing] = useState<AdminCurrencyItem | null>(null);
  const [creating, setCreating] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<AdminCurrencyItem | null>(null);
  const [error, setError] = useState<string | null>(null);

  const save = useSaveCurrency(editing ? editing.code : null);
  const remove = useDeleteCurrency();

  function failure(e: unknown) {
    setError(e instanceof ApiError ? e.message : "操作失败，请重试");
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <CardTitle>货币</CardTitle>
        <Button size="sm" onClick={() => setCreating(true)}>
          <Plus />
          新增货币
        </Button>
      </CardHeader>
      <CardContent>
        {error ? (
          <Banner variant="destructive" title="操作没有完成" className="mb-3">
            {error}
          </Banner>
        ) : null}

        {currencies.isPending ? (
          <Skeleton className="h-24 w-full" />
        ) : currencies.data?.currencies.length ? (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>代号</TableHead>
                <TableHead>名称</TableHead>
                <TableHead>符号</TableHead>
                <TableHead>初始余额</TableHead>
                <TableHead>持有者</TableHead>
                <TableHead>状态</TableHead>
                <TableHead>操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {currencies.data.currencies.map((row) => (
                <TableRow key={row.code}>
                  <TableCell className="font-mono text-xs">{row.code}</TableCell>
                  <TableCell>{row.name}</TableCell>
                  <TableCell className="text-muted-foreground">{row.symbol ?? "—"}</TableCell>
                  <TableCell className="tabular-nums">{row.initialBalance}</TableCell>
                  <TableCell className="tabular-nums">{row.holders}</TableCell>
                  <TableCell>
                    <Badge variant={row.isActive ? "success" : "neutral"} dot>
                      {row.isActive ? "启用" : "停用"}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    <div className="flex gap-1">
                      <Button variant="ghost" size="sm" onClick={() => setEditing(row)}>
                        编辑
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={row.holders > 0}
                        title={row.holders > 0 ? "已经有人在用这种货币了，不能删除" : undefined}
                        onClick={() => setPendingDelete(row)}
                      >
                        删除
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : (
          <EmptyState icon={<Coins />} title="还没有货币" />
        )}
      </CardContent>

      <CurrencyDialog
        open={creating || editing !== null}
        row={editing}
        isPending={save.isPending}
        onClose={() => {
          setCreating(false);
          setEditing(null);
        }}
        onSubmit={(input) => {
          setError(null);
          save.mutate(input, {
            onSuccess: () => {
              setCreating(false);
              setEditing(null);
            },
            onError: failure,
          });
        }}
      />

      <ConfirmDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => {
          if (!open) setPendingDelete(null);
        }}
        title="删除这种货币"
        description={
          pendingDelete ? `删除「${pendingDelete.name}」后不可恢复。` : undefined
        }
        confirmLabel="删除"
        onConfirm={() => {
          if (!pendingDelete) return;
          setError(null);
          remove.mutate(pendingDelete.code, {
            onSuccess: () => setPendingDelete(null),
            onError: failure,
          });
        }}
      />
    </Card>
  );
}

function CurrencyDialog({
  open,
  row,
  isPending,
  onClose,
  onSubmit,
}: {
  open: boolean;
  row: AdminCurrencyItem | null;
  isPending: boolean;
  onClose: () => void;
  onSubmit: (input: {
    code: string;
    name: string;
    symbol?: string | null;
    initialBalance?: number;
    isActive?: boolean;
  }) => void;
}) {
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [symbol, setSymbol] = useState("");
  const [initialBalance, setInitialBalance] = useState("0");
  const [isActive, setIsActive] = useState(true);
  const [openedFor, setOpenedFor] = useState<string | null>(null);

  // 弹窗每次打开按 key 回填一次，不用 useEffect，避免留下上一轮的输入
  const key = row ? row.code : open ? "__new__" : null;
  if (open && openedFor !== key) {
    setOpenedFor(key);
    setCode(row ? row.code : "");
    setName(row ? row.name : "");
    setSymbol(row ? (row.symbol ?? "") : "");
    setInitialBalance(String(row ? row.initialBalance : 0));
    setIsActive(row ? row.isActive : true);
  }
  if (!open && openedFor !== null) setOpenedFor(null);

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{row ? "编辑货币" : "新增货币"}</DialogTitle>
        </DialogHeader>

        <div className="space-y-3">
          <Field>
            <FieldLabel htmlFor="currency-code">代号</FieldLabel>
            <Input
              id="currency-code"
              value={code}
              disabled={row !== null}
              onChange={(event) => setCode(event.currentTarget.value)}
            />
            <FieldHint>小写字母开头，2–20 位，创建后不能改。</FieldHint>
          </Field>
          <Field>
            <FieldLabel htmlFor="currency-name">名称</FieldLabel>
            <Input
              id="currency-name"
              value={name}
              onChange={(event) => setName(event.currentTarget.value)}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="currency-symbol">符号</FieldLabel>
            <Input
              id="currency-symbol"
              value={symbol}
              onChange={(event) => setSymbol(event.currentTarget.value)}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="currency-initial">初始余额</FieldLabel>
            <Input
              id="currency-initial"
              inputMode="numeric"
              value={initialBalance}
              onChange={(event) => setInitialBalance(event.currentTarget.value)}
            />
            <FieldHint>每个账号第一次拿到这种货币时的起始值。</FieldHint>
          </Field>
          <label className="flex items-center gap-2 text-sm">
            <Checkbox
              checked={isActive}
              onCheckedChange={(value) => setIsActive(value === true)}
            />
            启用
          </label>
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            取消
          </Button>
          <Button
            disabled={isPending}
            onClick={() =>
              onSubmit({
                code: code.trim(),
                name: name.trim(),
                symbol: symbol.trim() === "" ? null : symbol.trim(),
                initialBalance: Number(initialBalance) || 0,
                isActive,
              })
            }
          >
            保存
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}


function AdjustCard() {
  const currencies = useAdminCurrencies(true);
  const [query, setQuery] = useState("");
  const users = useAdminUsers({ q: query, role: "all", status: "all", offset: 0 }, true);
  const [userId, setUserId] = useState("");
  const [currencyCode, setCurrencyCode] = useState("");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const adjust = useAdjustBalance();

  const picked = users.data?.users.find((row) => row.id === userId) ?? null;

  return (
    <Card>
      <CardHeader>
        <CardTitle>手动增减</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {error ? (
          <Banner variant="destructive" title="操作没有完成">
            {error}
          </Banner>
        ) : null}
        {notice ? <Banner variant="success" title={notice} /> : null}

        <Field>
          <FieldLabel htmlFor="adjust-query">成员</FieldLabel>
          <Input
            id="adjust-query"
            value={query}
            placeholder="搜索用户名或显示名"
            onChange={(event) => setQuery(event.currentTarget.value)}
          />
          <FieldHint>
            {picked ? `已选：${picked.displayName}（@${picked.handle}）` : "先在下面选一个成员"}
          </FieldHint>
        </Field>

        <div className="flex flex-wrap gap-1">
          {(users.data?.users ?? []).slice(0, 8).map((row) => (
            <Button
              key={row.id}
              variant={row.id === userId ? "primary" : "outline"}
              size="sm"
              onClick={() => setUserId(row.id)}
            >
              @{row.handle}
            </Button>
          ))}
        </div>

        <div className="flex flex-wrap items-end gap-2">
          <Field className="w-40">
            <FieldLabel>货币</FieldLabel>
            <Select
              value={currencyCode || (currencies.data?.currencies[0]?.code ?? "")}
              onValueChange={setCurrencyCode}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(currencies.data?.currencies ?? []).map((row) => (
                  <SelectItem key={row.code} value={row.code}>
                    {row.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field className="w-32">
            <FieldLabel htmlFor="adjust-amount">金额</FieldLabel>
            <Input
              id="adjust-amount"
              inputMode="numeric"
              value={amount}
              onChange={(event) => setAmount(event.currentTarget.value)}
            />
            <FieldHint>正数发放，负数扣除</FieldHint>
          </Field>
          <Field className="min-w-40 flex-1">
            <FieldLabel htmlFor="adjust-reason">理由</FieldLabel>
            <Textarea
              id="adjust-reason"
              rows={1}
              maxLength={100}
              value={reason}
              onChange={(event) => setReason(event.currentTarget.value)}
            />
          </Field>
          <Button
            disabled={adjust.isPending || !userId}
            onClick={() => {
              setError(null);
              setNotice(null);
              adjust.mutate(
                {
                  userId,
                  currencyCode: currencyCode || (currencies.data?.currencies[0]?.code ?? ""),
                  amount: Number(amount) || 0,
                  reason: reason.trim() === "" ? undefined : reason.trim(),
                },
                {
                  onSuccess: (result) => {
                    setNotice("已更新，当前余额 " + result.balance);
                    setAmount("");
                    setReason("");
                  },
                  onError: (e) =>
                    setError(e instanceof ApiError ? e.message : "操作失败，请重试"),
                },
              );
            }}
          >
            提交
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function TransactionsCard() {
  const [offset, setOffset] = useState(0);
  const transactions = useAdminTransactions(true, offset);

  const total = transactions.data?.total ?? 0;

  return (
    <Card>
      <CardHeader>
        <CardTitle>全站流水</CardTitle>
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
                  <TableHead>成员</TableHead>
                  <TableHead>类型</TableHead>
                  <TableHead>说明</TableHead>
                  <TableHead>变动</TableHead>
                  <TableHead>余额</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {transactions.data.transactions.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell className="whitespace-nowrap text-muted-foreground">
                      <RelativeTime value={row.createdAt} />
                    </TableCell>
                    <TableCell>@{row.handle}</TableCell>
                    <TableCell className="font-mono text-xs">{row.type}</TableCell>
                    <TableCell className="text-muted-foreground">
                      {row.description ?? "—"}
                    </TableCell>
                    <TableCell
                      className={
                        row.amount > 0
                          ? "tabular-nums text-success-strong"
                          : "tabular-nums text-destructive"
                      }
                    >
                      {row.amount > 0 ? "+" + row.amount : row.amount}
                    </TableCell>
                    <TableCell className="tabular-nums text-muted-foreground">
                      {row.balanceAfter}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>

            <div className="mt-3 flex items-center justify-between">
              <span className="text-sm text-muted-foreground">共 {total} 条</span>
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={offset === 0}
                  onClick={() => setOffset(Math.max(0, offset - 20))}
                >
                  上一页
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={offset + 20 >= total}
                  onClick={() => setOffset(offset + 20)}
                >
                  下一页
                </Button>
              </div>
            </div>
          </>
        ) : (
          <EmptyState title="还没有流水" />
        )}
      </CardContent>
    </Card>
  );
}
