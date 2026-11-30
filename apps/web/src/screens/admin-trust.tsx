import { useState } from "react";
import {
  Banner,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  ConfirmDialog,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  Field,
  FieldLabel,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@flygeon/design-system";
import { Plus, ShieldCheck, Trash2 } from "lucide-react";
import { ApiError } from "@/lib/api";
import { AdminProgressionSection } from "@/features/admin/progression-panel";
import {
  useAdminTrustRules,
  useDeleteTrustRule,
  useSaveTrustRule,
  type TrustRuleInput,
} from "@/features/trust/queries";
import type { TrustLevelLimits, TrustRuleItem } from "@/lib/types";

const DEFAULT_LIMITS: TrustLevelLimits = {
  postIntervalMinutes: 0,
  dailyThreadLimit: 0,
  maxExternalLinks: 0,
  maxImagesPerPost: 0,
  dailyLikeLimit: 50,
  dmMode: "all",
  canJoinLottery: true,
  canCreateLottery: true,
  maxReadGateLevel: 1,
};

export function TrustPanel() {
  return (
    <div className="mt-4 space-y-4">
      <TrustRuleTable />
      <AdminProgressionSection />
    </div>
  );
}

function TrustRuleTable() {
  const rules = useAdminTrustRules(true);
  const [editing, setEditing] = useState<TrustRuleItem | null>(null);
  const [creating, setCreating] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<TrustRuleItem | null>(null);
  const [error, setError] = useState<string | null>(null);

  const save = useSaveTrustRule(editing ? editing.level : null);
  const remove = useDeleteTrustRule();

  function failure(e: unknown) {
    setError(e instanceof ApiError ? e.message : "操作失败，请重试");
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <CardTitle>信任等级（按积分晋升）</CardTitle>
        <Button size="sm" onClick={() => setCreating(true)}>
          <Plus />
          新增等级
        </Button>
      </CardHeader>
      <CardContent>
        {error ? (
          <Banner variant="destructive" title="操作没有完成" className="mb-3">
            {error}
          </Banner>
        ) : null}

        {rules.isPending ? (
          <Skeleton className="h-24 w-full" />
        ) : rules.data?.rules.length ? (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>等级</TableHead>
                <TableHead>名称</TableHead>
                <TableHead>所需积分</TableHead>
                <TableHead>发帖 / 点赞配额</TableHead>
                <TableHead>已到达</TableHead>
                <TableHead>操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rules.data.rules.map((row) => {
                const lim = row.limits ?? DEFAULT_LIMITS;
                return (
                  <TableRow key={row.level}>
                    <TableCell className="tabular-nums">Lv {row.level}</TableCell>
                    <TableCell>
                      <p className="font-medium">{row.name}</p>
                      {row.description ? (
                        <p className="text-2xs text-muted-foreground">{row.description}</p>
                      ) : null}
                    </TableCell>
                    <TableCell className="font-mono tabular-nums">
                      {row.minPoints ?? 0} 分
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      每日 {lim.dailyThreadLimit === 0 ? "不限" : `${lim.dailyThreadLimit} 帖`} ·
                      点赞 {lim.dailyLikeLimit === 0 ? "不限" : `${lim.dailyLikeLimit} 次`} ·
                      {lim.canCreateLottery ? "可抽奖" : "不可抽奖"}
                    </TableCell>
                    <TableCell className="tabular-nums">{row.reached}</TableCell>
                    <TableCell>
                      <div className="flex gap-1">
                        <Button variant="ghost" size="sm" onClick={() => setEditing(row)}>
                          编辑
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={rules.data.rules.length <= 1}
                          onClick={() => setPendingDelete(row)}
                        >
                          <Trash2 />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        ) : (
          <EmptyState icon={<ShieldCheck />} title="还没有信任等级" />
        )}
      </CardContent>

      {creating || editing ? (
        <TrustRuleForm
          key={editing ? `edit-${editing.level}` : "create"}
          rule={editing}
          isPending={save.isPending}
          onCancel={() => {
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
      ) : null}

      <ConfirmDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => {
          if (!open) setPendingDelete(null);
        }}
        title="删除这个信任等级"
        description={
          pendingDelete
            ? `删除「${pendingDelete.name}」后，已经到过该等级的用户不会掉级。`
            : undefined
        }
        confirmLabel="删除"
        onConfirm={() => {
          if (!pendingDelete) return;
          setError(null);
          remove.mutate(pendingDelete.level, {
            onSuccess: () => setPendingDelete(null),
            onError: failure,
          });
        }}
      />
    </Card>
  );
}

function TrustRuleForm({
  rule,
  isPending,
  onCancel,
  onSubmit,
}: {
  rule: TrustRuleItem | null;
  isPending: boolean;
  onCancel: () => void;
  onSubmit: (input: TrustRuleInput) => void;
}) {
  const [level, setLevel] = useState(rule ? String(rule.level) : "");
  const [name, setName] = useState(rule?.name ?? "");
  const [description, setDescription] = useState(rule?.description ?? "");
  const [minPoints, setMinPoints] = useState(String(rule?.minPoints ?? 0));
  const [limits, setLimits] = useState<TrustLevelLimits>(rule?.limits ?? DEFAULT_LIMITS);

  function setNum(key: keyof TrustLevelLimits, val: string) {
    setLimits({ ...limits, [key]: Math.max(0, Number(val) || 0) });
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
    >
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{rule ? `编辑 Lv ${rule.level}` : "新增信任等级"}</DialogTitle>
        </DialogHeader>
        <div className="max-h-96 space-y-3 overflow-y-auto py-2">
          <div className="grid grid-cols-2 gap-3">
            <Field>
              <FieldLabel>等级序号</FieldLabel>
              <Input
                type="number"
                disabled={Boolean(rule)}
                value={level}
                onInput={(e) => setLevel((e.target as HTMLInputElement).value)}
              />
            </Field>
            <Field>
              <FieldLabel>所需累计积分</FieldLabel>
              <Input
                type="number"
                value={minPoints}
                onInput={(e) => setMinPoints((e.target as HTMLInputElement).value)}
              />
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field>
              <FieldLabel>等级名称</FieldLabel>
              <Input
                value={name}
                onInput={(e) => setName((e.target as HTMLInputElement).value)}
              />
            </Field>
            <Field>
              <FieldLabel>副标题说明</FieldLabel>
              <Input
                value={description}
                onInput={(e) => setDescription((e.target as HTMLInputElement).value)}
              />
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field>
              <FieldLabel>发帖间隔（分钟，0=不限）</FieldLabel>
              <Input
                type="number"
                value={String(limits.postIntervalMinutes)}
                onInput={(e) => setNum("postIntervalMinutes", (e.target as HTMLInputElement).value)}
              />
            </Field>
            <Field>
              <FieldLabel>每天发主题上限（0=不限）</FieldLabel>
              <Input
                type="number"
                value={String(limits.dailyThreadLimit)}
                onInput={(e) => setNum("dailyThreadLimit", (e.target as HTMLInputElement).value)}
              />
            </Field>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <Field>
              <FieldLabel>外链上限（0=不限）</FieldLabel>
              <Input
                type="number"
                value={String(limits.maxExternalLinks)}
                onInput={(e) => setNum("maxExternalLinks", (e.target as HTMLInputElement).value)}
              />
            </Field>
            <Field>
              <FieldLabel>图片上限（0=不限）</FieldLabel>
              <Input
                type="number"
                value={String(limits.maxImagesPerPost)}
                onInput={(e) => setNum("maxImagesPerPost", (e.target as HTMLInputElement).value)}
              />
            </Field>
            <Field>
              <FieldLabel>每日点赞上限（0=不限）</FieldLabel>
              <Input
                type="number"
                value={String(limits.dailyLikeLimit)}
                onInput={(e) => setNum("dailyLikeLimit", (e.target as HTMLInputElement).value)}
              />
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field>
              <FieldLabel>私信权限</FieldLabel>
              <Select
                value={limits.dmMode}
                onValueChange={(v) =>
                  setLimits({ ...limits, dmMode: v === "reply_only" ? "reply_only" : "all" })
                }
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="reply_only">只能回复</SelectItem>
                  <SelectItem value="all">不限制</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            <Field>
              <FieldLabel>最高可设阅读门槛</FieldLabel>
              <Input
                type="number"
                value={String(limits.maxReadGateLevel)}
                onInput={(e) => setNum("maxReadGateLevel", (e.target as HTMLInputElement).value)}
              />
            </Field>
          </div>
          <div className="flex items-center justify-between">
            <FieldLabel>允许参与抽奖</FieldLabel>
            <Switch
              checked={limits.canJoinLottery}
              onCheckedChange={(v) => setLimits({ ...limits, canJoinLottery: v })}
            />
          </div>
          <div className="flex items-center justify-between">
            <FieldLabel>允许发起抽奖</FieldLabel>
            <Switch
              checked={limits.canCreateLottery}
              onCheckedChange={(v) => setLimits({ ...limits, canCreateLottery: v })}
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="secondary" onClick={onCancel}>
            取消
          </Button>
          <Button
            variant="primary"
            disabled={isPending}
            onClick={() =>
              onSubmit({
                level: Number(level) || 0,
                name: name.trim(),
                description: description.trim(),
                minPoints: Number(minPoints) || 0,
                limits,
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
