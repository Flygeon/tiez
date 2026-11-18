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
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Textarea,
} from "@flygeon/design-system";
import { Coins, Plus } from "lucide-react";
import { ApiError } from "@/lib/api";
import { useAdminUsers } from "@/features/search/queries";
import {
  useAdjustBalance,
  useAdminCurrencies,
  useAdminTiers,
  useAdminTransactions,
  useDeleteCurrency,
  useDeleteTier,
  useSaveCurrency,
  useSaveTier,
  type AdminCurrencyItem,
  type AdminTierItem,
} from "@/features/currency/queries";

/**
 * 积分后台。
 *
 * 四块：货币（有几种、叫什么、谁在用）、等级档位、手动增减、全站流水。
 * 规则类的东西（发帖加多少、签到加多少、打赏上下限）不在这里 ——
 * 它们是站点设置里的普通设置项，跟着站点设置那张表走，免得同一个数字有两个家。
 */

const COLOR_OPTIONS = ["neutral", "primary", "info", "success", "warning"] as const;

export function CurrencyPanel() {
  return (
    <div className="mt-4 space-y-4">
      <CurrencyTable />
      <TierTable />
      <AdjustCard />
      <TransactionsCard />
    </div>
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

  // 打开时用当前行回填一次。用 key 比较而不是 useEffect：
  // 弹窗每次打开都应该是这一行的最新值，而不是上一轮留下的输入。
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

function TierTable() {
  const tiers = useAdminTiers(true);
  const save = useSaveTier(null);
  const remove = useDeleteTier();
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<{ level: string; name: string; minEarned: string; color: string }>({
    level: "",
    name: "",
    minEarned: "0",
    color: "primary",
  });
  const [pendingDelete, setPendingDelete] = useState<AdminTierItem | null>(null);

  function failure(e: unknown) {
    setError(e instanceof ApiError ? e.message : "操作失败，请重试");
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>等级档位</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {error ? (
          <Banner variant="destructive" title="操作没有完成">
            {error}
          </Banner>
        ) : null}

        {tiers.isPending ? (
          <Skeleton className="h-24 w-full" />
        ) : tiers.data?.tiers.length ? (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>等级</TableHead>
                <TableHead>名称</TableHead>
                <TableHead>累计获得门槛</TableHead>
                <TableHead>颜色</TableHead>
                <TableHead>操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {tiers.data.tiers.map((row) => (
                <TableRow key={row.id}>
                  <TableCell className="tabular-nums">Lv.{row.level}</TableCell>
                  <TableCell>{row.name}</TableCell>
                  <TableCell className="tabular-nums">{row.minEarned}</TableCell>
                  <TableCell>
                    <Badge variant="outline">{row.color}</Badge>
                  </TableCell>
                  <TableCell>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={(tiers.data?.tiers.length ?? 0) <= 1}
                      onClick={() => setPendingDelete(row)}
                    >
                      删除
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : (
          <EmptyState title="还没有等级档位" />
        )}

        <div className="flex flex-wrap items-end gap-2 border-t border-border pt-3">
          <Field className="w-24">
            <FieldLabel htmlFor="tier-level">等级</FieldLabel>
            <Input
              id="tier-level"
              inputMode="numeric"
              value={draft.level}
              onChange={(event) => setDraft({ ...draft, level: event.currentTarget.value })}
            />
          </Field>
          <Field className="w-40">
            <FieldLabel htmlFor="tier-name">名称</FieldLabel>
            <Input
              id="tier-name"
              value={draft.name}
              onChange={(event) => setDraft({ ...draft, name: event.currentTarget.value })}
            />
          </Field>
          <Field className="w-40">
            <FieldLabel htmlFor="tier-min">累计获得门槛</FieldLabel>
            <Input
              id="tier-min"
              inputMode="numeric"
              value={draft.minEarned}
              onChange={(event) => setDraft({ ...draft, minEarned: event.currentTarget.value })}
            />
          </Field>
          <Field className="w-40">
            <FieldLabel>颜色</FieldLabel>
            <Select
              value={draft.color}
              onValueChange={(value) => setDraft({ ...draft, color: value })}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {COLOR_OPTIONS.map((color) => (
                  <SelectItem key={color} value={color}>
                    {color}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Button
            disabled={save.isPending}
            onClick={() => {
              setError(null);
              save.mutate(
                {
                  level: Number(draft.level),
                  name: draft.name.trim(),
                  minEarned: Number(draft.minEarned) || 0,
                  color: draft.color,
                },
                {
                  onSuccess: () =>
                    setDraft({ level: "", name: "", minEarned: "0", color: "primary" }),
                  onError: failure,
                },
              );
            }}
          >
            新增
          </Button>
        </div>
      </CardContent>

      <ConfirmDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => {
          if (!open) setPendingDelete(null);
        }}
        title="删除这个等级"
        description={
          pendingDelete
            ? `删除 Lv.${pendingDelete.level} 「${pendingDelete.name}」后，落在这一档的人会自动归到下档。`
            : undefined
        }
        confirmLabel="删除"
        onConfirm={() => {
          if (!pendingDelete) return;
          setError(null);
          remove.mutate(pendingDelete.id, {
            onSuccess: () => setPendingDelete(null),
            onError: failure,
          });
        }}
      />
    </Card>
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
