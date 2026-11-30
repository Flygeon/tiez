import { useEffect, useState } from "react";
import {
  Badge,
  Banner,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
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
  useToast,
} from "@flygeon/design-system";
import { Plus, Trash2 } from "lucide-react";
import { ApiError } from "@/lib/api";
import {
  useAdminProgression,
  useDeleteAdminAchievement,
  useDeleteAdminQuest,
  useSaveAdminAchievement,
  useSaveAdminMatrix,
  useSaveAdminQuest,
  type AdminProgressionResponse,
  type MatrixGroup,
} from "@/features/progression/queries";

export function AdminProgressionSection() {
  const query = useAdminProgression(true);
  const { toast } = useToast();
  const [error, setError] = useState<string | null>(null);

  if (query.isPending) return <Skeleton className="h-40 w-full" />;
  if (query.isError || !query.data) {
    return <Banner variant="destructive" title="没能加载任务与成就配置" />;
  }

  return (
    <div className="space-y-4">
      {error ? (
        <Banner variant="destructive" title="操作失败">
          {error}
        </Banner>
      ) : null}
      <QuestsAdminCard
        data={query.data}
        onError={(e) => setError(e instanceof ApiError ? e.message : "操作失败")}
        onSuccess={(msg) => {
          setError(null);
          toast({ title: msg, variant: "success" });
        }}
      />
      <AchievementsAdminCard
        data={query.data}
        onError={(e) => setError(e instanceof ApiError ? e.message : "操作失败")}
        onSuccess={(msg) => {
          setError(null);
          toast({ title: msg, variant: "success" });
        }}
      />
      <MatrixAdminCard
        data={query.data}
        onError={(e) => setError(e instanceof ApiError ? e.message : "操作失败")}
        onSuccess={(msg) => {
          setError(null);
          toast({ title: msg, variant: "success" });
        }}
      />
    </div>
  );
}

function QuestsAdminCard({
  data,
  onError,
  onSuccess,
}: {
  data: AdminProgressionResponse;
  onError: (e: unknown) => void;
  onSuccess: (msg: string) => void;
}) {
  const [editing, setEditing] = useState<AdminProgressionResponse["quests"][number] | null>(null);
  const [creating, setCreating] = useState(false);
  const save = useSaveAdminQuest(editing?.id ?? null);
  const remove = useDeleteAdminQuest();

  const [slug, setSlug] = useState("");
  const [title, setTitle] = useState("");
  const [period, setPeriod] = useState<"daily" | "weekly">("daily");
  const [metric, setMetric] = useState("reply_post");
  const [target, setTarget] = useState("1");
  const [rewardPoints, setRewardPoints] = useState("10");
  const [actionHref, setActionHref] = useState("/");
  const [actionLabel, setActionLabel] = useState("去看看");
  const [isActive, setIsActive] = useState(true);

  function openNew() {
    setEditing(null);
    setSlug("");
    setTitle("");
    setPeriod("daily");
    setMetric("reply_post");
    setTarget("1");
    setRewardPoints("10");
    setActionHref("/");
    setActionLabel("去看看");
    setIsActive(true);
    setCreating(true);
  }

  function openEdit(item: AdminProgressionResponse["quests"][number]) {
    setCreating(false);
    setEditing(item);
    setSlug(item.slug);
    setTitle(item.title);
    setPeriod(item.period);
    setMetric(item.metric);
    setTarget(String(item.target));
    setRewardPoints(String(item.rewardPoints));
    setActionHref(item.actionHref);
    setActionLabel(item.actionLabel);
    setIsActive(item.isActive);
  }

  function submit() {
    save.mutate(
      {
        slug: slug.trim(),
        title: title.trim(),
        period,
        metric,
        target: Number(target) || 1,
        rewardPoints: Number(rewardPoints) || 0,
        actionHref: actionHref.trim() || "/",
        actionLabel: actionLabel.trim() || "去看看",
        isActive,
      },
      {
        onSuccess: () => {
          setCreating(false);
          setEditing(null);
          onSuccess("任务已保存");
        },
        onError,
      },
    );
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <CardTitle>任务管理</CardTitle>
        <Button size="sm" onClick={openNew}>
          <Plus />
          新增任务
        </Button>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>任务</TableHead>
              <TableHead>周期</TableHead>
              <TableHead>指标与目标</TableHead>
              <TableHead>奖励</TableHead>
              <TableHead>状态</TableHead>
              <TableHead>操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.quests.map((q) => (
              <TableRow key={q.id}>
                <TableCell className="font-medium">{q.title}</TableCell>
                <TableCell>
                  <Badge variant={q.period === "daily" ? "info" : "warning"} size="sm">
                    {q.period === "daily" ? "每日" : "每周"}
                  </Badge>
                </TableCell>
                <TableCell className="text-xs text-muted-foreground">
                  {data.questMetrics[q.metric] ?? q.metric} × {q.target}
                </TableCell>
                <TableCell className="font-mono text-xs">+{q.rewardPoints}</TableCell>
                <TableCell>
                  <Badge variant={q.isActive ? "success" : "outline"} size="sm">
                    {q.isActive ? "启用" : "停用"}
                  </Badge>
                </TableCell>
                <TableCell>
                  <div className="flex gap-1">
                    <Button variant="ghost" size="xs" onClick={() => openEdit(q)}>
                      编辑
                    </Button>
                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={() =>
                        remove.mutate(q.id, {
                          onSuccess: () => onSuccess("任务已删除"),
                          onError,
                        })
                      }
                    >
                      <Trash2 className="size-3.5" />
                    </Button>
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>

      <Dialog
        open={creating || Boolean(editing)}
        onOpenChange={(open) => {
          if (!open) {
            setCreating(false);
            setEditing(null);
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editing ? "编辑任务" : "新增任务"}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <Field>
              <FieldLabel>标识（slug）</FieldLabel>
              <Input value={slug} disabled={Boolean(editing)} onInput={(e) => setSlug((e.target as HTMLInputElement).value)} placeholder="daily-reply" />
            </Field>
            <Field>
              <FieldLabel>任务标题</FieldLabel>
              <Input value={title} onInput={(e) => setTitle((e.target as HTMLInputElement).value)} />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field>
                <FieldLabel>周期</FieldLabel>
                <Select value={period} onValueChange={(v) => setPeriod(v === "weekly" ? "weekly" : "daily")}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="daily">每日</SelectItem>
                    <SelectItem value="weekly">每周</SelectItem>
                  </SelectContent>
                </Select>
              </Field>
              <Field>
                <FieldLabel>统计指标</FieldLabel>
                <Select value={metric} onValueChange={setMetric}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(data.questMetrics).map(([k, label]) => (
                      <SelectItem key={k} value={k}>
                        {label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field>
                <FieldLabel>目标次数</FieldLabel>
                <Input type="number" value={target} onInput={(e) => setTarget((e.target as HTMLInputElement).value)} />
              </Field>
              <Field>
                <FieldLabel>奖励积分</FieldLabel>
                <Input type="number" value={rewardPoints} onInput={(e) => setRewardPoints((e.target as HTMLInputElement).value)} />
              </Field>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field>
                <FieldLabel>跳转链接</FieldLabel>
                <Input value={actionHref} onInput={(e) => setActionHref((e.target as HTMLInputElement).value)} />
              </Field>
              <Field>
                <FieldLabel>按钮文案</FieldLabel>
                <Input value={actionLabel} onInput={(e) => setActionLabel((e.target as HTMLInputElement).value)} />
              </Field>
            </div>
            <div className="flex items-center justify-between">
              <FieldLabel>启用任务</FieldLabel>
              <Switch checked={isActive} onCheckedChange={setIsActive} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="secondary" onClick={() => { setCreating(false); setEditing(null); }}>
              取消
            </Button>
            <Button variant="primary" disabled={save.isPending} onClick={submit}>
              保存
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

function AchievementsAdminCard({
  data,
  onError,
  onSuccess,
}: {
  data: AdminProgressionResponse;
  onError: (e: unknown) => void;
  onSuccess: (msg: string) => void;
}) {
  const [editing, setEditing] = useState<AdminProgressionResponse["achievements"][number] | null>(null);
  const [creating, setCreating] = useState(false);
  const save = useSaveAdminAchievement(editing?.id ?? null);
  const remove = useDeleteAdminAchievement();

  const [slug, setSlug] = useState("");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState<"post" | "interact" | "streak" | "rare">("post");
  const [tier, setTier] = useState<"bronze" | "silver" | "gold">("bronze");
  const [metric, setMetric] = useState("post_count");
  const [target, setTarget] = useState("10");
  const [rewardPoints, setRewardPoints] = useState("20");
  const [isActive, setIsActive] = useState(true);

  function openNew() {
    setEditing(null);
    setSlug("");
    setTitle("");
    setDescription("");
    setCategory("post");
    setTier("bronze");
    setMetric("post_count");
    setTarget("10");
    setRewardPoints("20");
    setIsActive(true);
    setCreating(true);
  }

  function openEdit(item: AdminProgressionResponse["achievements"][number]) {
    setCreating(false);
    setEditing(item);
    setSlug(item.slug);
    setTitle(item.title);
    setDescription(item.description);
    setCategory(item.category);
    setTier(item.tier);
    setMetric(item.metric);
    setTarget(String(item.target));
    setRewardPoints(String(item.rewardPoints));
    setIsActive(item.isActive);
  }

  function submit() {
    save.mutate(
      {
        slug: slug.trim(),
        title: title.trim(),
        description: description.trim(),
        category,
        tier,
        metric,
        target: Number(target) || 1,
        rewardPoints: Number(rewardPoints) || 0,
        isActive,
      },
      {
        onSuccess: () => {
          setCreating(false);
          setEditing(null);
          onSuccess("成就已保存");
        },
        onError,
      },
    );
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <CardTitle>成就管理</CardTitle>
        <Button size="sm" onClick={openNew}>
          <Plus />
          新增成就
        </Button>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>成就</TableHead>
              <TableHead>分类与等级</TableHead>
              <TableHead>解锁条件</TableHead>
              <TableHead>奖励</TableHead>
              <TableHead>状态</TableHead>
              <TableHead>操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.achievements.map((a) => (
              <TableRow key={a.id}>
                <TableCell>
                  <p className="font-medium">{a.title}</p>
                  <p className="text-2xs text-muted-foreground">{a.description}</p>
                </TableCell>
                <TableCell className="text-xs">
                  {a.category} / {a.tier}
                </TableCell>
                <TableCell className="text-xs text-muted-foreground">
                  {data.achievementMetrics[a.metric] ?? a.metric} ≥ {a.target}
                </TableCell>
                <TableCell className="font-mono text-xs">+{a.rewardPoints}</TableCell>
                <TableCell>
                  <Badge variant={a.isActive ? "success" : "outline"} size="sm">
                    {a.isActive ? "启用" : "停用"}
                  </Badge>
                </TableCell>
                <TableCell>
                  <div className="flex gap-1">
                    <Button variant="ghost" size="xs" onClick={() => openEdit(a)}>
                      编辑
                    </Button>
                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={() =>
                        remove.mutate(a.id, {
                          onSuccess: () => onSuccess("成就已删除"),
                          onError,
                        })
                      }
                    >
                      <Trash2 className="size-3.5" />
                    </Button>
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>

      <Dialog
        open={creating || Boolean(editing)}
        onOpenChange={(open) => {
          if (!open) {
            setCreating(false);
            setEditing(null);
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editing ? "编辑成就" : "新增成就"}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <Field>
              <FieldLabel>标识（slug）</FieldLabel>
              <Input value={slug} disabled={Boolean(editing)} onInput={(e) => setSlug((e.target as HTMLInputElement).value)} placeholder="first-thread" />
            </Field>
            <Field>
              <FieldLabel>成就名称</FieldLabel>
              <Input value={title} onInput={(e) => setTitle((e.target as HTMLInputElement).value)} />
            </Field>
            <Field>
              <FieldLabel>描述</FieldLabel>
              <Input value={description} onInput={(e) => setDescription((e.target as HTMLInputElement).value)} />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field>
                <FieldLabel>分类</FieldLabel>
                <Select value={category} onValueChange={(v) => setCategory(v as typeof category)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="post">发帖</SelectItem>
                    <SelectItem value="interact">互动</SelectItem>
                    <SelectItem value="streak">坚持</SelectItem>
                    <SelectItem value="rare">稀有</SelectItem>
                  </SelectContent>
                </Select>
              </Field>
              <Field>
                <FieldLabel>稀有度</FieldLabel>
                <Select value={tier} onValueChange={(v) => setTier(v as typeof tier)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="bronze">铜级</SelectItem>
                    <SelectItem value="silver">银级</SelectItem>
                    <SelectItem value="gold">金级</SelectItem>
                  </SelectContent>
                </Select>
              </Field>
            </div>
            <div className="grid grid-cols-3 gap-3">
              <Field>
                <FieldLabel>指标</FieldLabel>
                <Select value={metric} onValueChange={setMetric}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(data.achievementMetrics).map(([k, label]) => (
                      <SelectItem key={k} value={k}>
                        {label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              <Field>
                <FieldLabel>目标值</FieldLabel>
                <Input type="number" value={target} onInput={(e) => setTarget((e.target as HTMLInputElement).value)} />
              </Field>
              <Field>
                <FieldLabel>奖励积分</FieldLabel>
                <Input type="number" value={rewardPoints} onInput={(e) => setRewardPoints((e.target as HTMLInputElement).value)} />
              </Field>
            </div>
            <div className="flex items-center justify-between">
              <FieldLabel>启用成就</FieldLabel>
              <Switch checked={isActive} onCheckedChange={setIsActive} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="secondary" onClick={() => { setCreating(false); setEditing(null); }}>
              取消
            </Button>
            <Button variant="primary" disabled={save.isPending} onClick={submit}>
              保存
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

function MatrixAdminCard({
  data,
  onError,
  onSuccess,
}: {
  data: AdminProgressionResponse;
  onError: (e: unknown) => void;
  onSuccess: (msg: string) => void;
}) {
  const save = useSaveAdminMatrix();
  const [descriptions, setDescriptions] = useState<Record<number, string>>({});
  const [groups, setGroups] = useState<MatrixGroup[]>(data.matrixGroups);

  useEffect(() => {
    const map: Record<number, string> = {};
    for (const l of data.levels) map[l.level] = l.description;
    setDescriptions(map);
    setGroups(data.matrixGroups);
  }, [data]);

  function updateCell(groupId: string, rowId: string, colKey: string, nextVal: string) {
    setGroups((prev) =>
      prev.map((g) =>
        g.id !== groupId
          ? g
          : {
              ...g,
              rows: g.rows.map((r) =>
                r.id !== rowId ? r : { ...r, cells: { ...r.cells, [colKey]: nextVal } },
              ),
            },
      ),
    );
  }

  function submit() {
    save.mutate(
      {
        levelDescriptions: data.levels.map((l) => ({
          level: l.level,
          description: descriptions[l.level] ?? "",
        })),
        groups,
      },
      {
        onSuccess: () => onSuccess("权限矩阵与等级说明已保存"),
        onError,
      },
    );
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <CardTitle>等级说明与权限矩阵文案</CardTitle>
        <Button size="sm" variant="primary" disabled={save.isPending} onClick={submit}>
          保存矩阵
        </Button>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-3 md:grid-cols-2">
          {data.levels.map((l) => (
            <Field key={l.level}>
              <FieldLabel>Lv {l.level}（{l.name}）副标题说明</FieldLabel>
              <Input
                value={descriptions[l.level] ?? ""}
                onInput={(e) =>
                  setDescriptions({
                    ...descriptions,
                    [l.level]: (e.target as HTMLInputElement).value,
                  })
                }
                placeholder="例如：注册即有 / 参与讨论解锁"
              />
            </Field>
          ))}
        </div>

        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="min-w-40">权限项</TableHead>
                <TableHead className="min-w-24">游客</TableHead>
                {data.levels.map((l) => (
                  <TableHead key={l.level} className="min-w-28">
                    Lv {l.level} {l.name}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {groups.map((g) =>
                g.rows.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell className="text-xs font-medium">{r.label}</TableCell>
                    {["guest", ...data.levels.map((l) => String(l.level))].map((colKey) => (
                      <TableCell key={colKey}>
                        <Input
                          value={r.cells[colKey] ?? "no"}
                          onInput={(e) =>
                            updateCell(g.id, r.id, colKey, (e.target as HTMLInputElement).value)
                          }
                          className="h-8 text-xs"
                        />
                      </TableCell>
                    ))}
                  </TableRow>
                )),
              )}
            </TableBody>
          </Table>
        </div>
      </CardContent>
    </Card>
  );
}
