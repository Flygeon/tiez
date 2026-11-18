import { useState } from "react";
import {
  Badge,
  Banner,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  ConfirmDialog,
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
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@flygeon/design-system";
import { Plus, ShieldCheck, Trash2 } from "lucide-react";
import { ApiError } from "@/lib/api";
import {
  useAdminTrustRules,
  useDeleteTrustRule,
  useSaveTrustRule,
  type TrustRuleInput,
} from "@/features/trust/queries";
import type { TrustCondition, TrustConditionMeta, TrustRuleGroup, TrustRuleItem } from "@/lib/types";

/**
 * 信任等级的后台编辑器。
 *
 * 一个等级 = 若干条件组，组内全部满足、组间任一组满足即升级。
 * 条件类型与取值范围的唯一来源是后端的 TRUST_CONDITION_META，
 * 前端不另存一份单位与上下限 —— 两份清单一定会走散。
 */
export function TrustPanel() {
  return (
    <div className="mt-4 space-y-4">
      <TrustRuleTable />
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
  const metas = rules.data?.conditionTypes ?? [];

  function failure(e: unknown) {
    setError(e instanceof ApiError ? e.message : "操作失败，请重试");
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <CardTitle>信任等级</CardTitle>
        <Button size="sm" onClick={() => setCreating(true)} disabled={metas.length === 0}>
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
                <TableHead>升级条件</TableHead>
                <TableHead>已到达</TableHead>
                <TableHead>操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rules.data.rules.map((row) => (
                <TableRow key={row.level}>
                  <TableCell className="tabular-nums">Lv {row.level}</TableCell>
                  <TableCell>{row.name}</TableCell>
                  <TableCell className="text-sm text-muted-foreground">
                    <GroupSummary groups={row.groups} metas={metas} />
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
                        title={rules.data.rules.length <= 1 ? "至少要保留一个等级" : undefined}
                        onClick={() => setPendingDelete(row)}
                      >
                        <Trash2 />
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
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
          metas={metas}
          existingLevels={(rules.data?.rules ?? []).map((item) => item.level)}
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
            ? `删除「${pendingDelete.name}」后，其他等级的条件里若引用了它会永远不成立。已经到过的人不会掉级。`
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

/** 一句话把规则读出来：组与组之间「或」，组内「且」。 */
function GroupSummary({ groups, metas }: { groups: TrustRuleGroup[]; metas: TrustConditionMeta[] }) {
  if (groups.length === 0) return <>未设置</>;
  return (
    <div className="space-y-1">
      {groups.map((group, index) => (
        <div key={index}>
          {group.conditions
            .map((condition) => {
              const meta = metas.find((item) => item.type === condition.type);
              return `${meta?.label ?? condition.type} ${condition.value} ${meta?.unit ?? ""}`.trim();
            })
            .join(" 且 ")}
        </div>
      ))}
    </div>
  );
}

function TrustRuleForm({
  rule,
  metas,
  existingLevels,
  isPending,
  onCancel,
  onSubmit,
}: {
  rule: TrustRuleItem | null;
  metas: TrustConditionMeta[];
  existingLevels: number[];
  isPending: boolean;
  onCancel: () => void;
  onSubmit: (input: TrustRuleInput) => void;
}) {
  const [level, setLevel] = useState(rule ? String(rule.level) : "");
  const [name, setName] = useState(rule?.name ?? "");
  const [groups, setGroups] = useState<TrustRuleGroup[]>(
    rule && rule.groups.length > 0 ? rule.groups : [{ conditions: [firstCondition(metas)] }],
  );

  const levelNumber = Number(level);
  const levelTaken = !rule && existingLevels.includes(levelNumber);
  const valid =
    Number.isInteger(levelNumber) &&
    levelNumber >= 1 &&
    levelNumber <= 100 &&
    !levelTaken &&
    name.trim().length > 0 &&
    groups.length > 0 &&
    groups.every((group) => group.conditions.length > 0 && group.conditions.every((c) => Number.isFinite(c.value)));

  function updateGroup(index: number, next: TrustRuleGroup) {
    setGroups((current) => current.map((group, i) => (i === index ? next : group)));
  }

  return (
    <CardContent className="border-t border-border">
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field>
            <FieldLabel htmlFor="trust-level">等级序号</FieldLabel>
            <Input
              id="trust-level"
              type="number"
              min={1}
              max={100}
              value={level}
              disabled={rule !== null}
              onChange={(event) => setLevel(event.target.value)}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="trust-name">名称</FieldLabel>
            <Input
              id="trust-name"
              maxLength={24}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </Field>
        </div>

        <div className="space-y-3">
          {groups.map((group, index) => (
            <div key={index} className="rounded-md border border-border p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium">条件组 {index + 1}</span>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={groups.length <= 1}
                  onClick={() => setGroups((current) => current.filter((_, i) => i !== index))}
                >
                  <Trash2 />
                  删除该组
                </Button>
              </div>

              {group.conditions.map((condition, conditionIndex) => {
                const meta = metas.find((item) => item.type === condition.type) ?? metas[0]!;
                return (
                  <div key={conditionIndex} className="flex items-end gap-2">
                    <Field className="w-44">
                      <FieldLabel htmlFor={`trust-cond-type-${index}-${conditionIndex}`}>条件</FieldLabel>
                      <Select
                        value={condition.type}
                        onValueChange={(value) =>
                          updateGroup(index, {
                            conditions: group.conditions.map((item, i) =>
                              i === conditionIndex
                                ? { type: value as TrustCondition["type"], value: meta.min }
                                : item,
                            ),
                          })
                        }
                      >
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {metas.map((option) => (
                            <SelectItem key={option.type} value={option.type}>
                              {option.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </Field>
                    <Badge variant="outline">{meta.unit}</Badge>
                    <Field className="w-28">
                      <FieldLabel htmlFor={`trust-cond-value-${index}-${conditionIndex}`}>值</FieldLabel>
                      <Input
                        id={`trust-cond-value-${index}-${conditionIndex}`}
                        type="number"
                        min={meta.min}
                        max={meta.max}
                        value={String(condition.value)}
                        onChange={(event) =>
                          updateGroup(index, {
                            conditions: group.conditions.map((item, i) =>
                              i === conditionIndex ? { ...item, value: Number(event.target.value) } : item,
                            ),
                          })
                        }
                      />
                    </Field>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={group.conditions.length <= 1}
                      onClick={() =>
                        updateGroup(index, {
                          conditions: group.conditions.filter((_, i) => i !== conditionIndex),
                        })
                      }
                    >
                      <Trash2 />
                    </Button>
                  </div>
                );
              })}

              <Button
                variant="outline"
                size="sm"
                disabled={group.conditions.length >= 12}
                onClick={() => {
                  const used = new Set(group.conditions.map((item) => item.type));
                  const next = metas.find((item) => !used.has(item.type));
                  if (!next) return;
                  updateGroup(index, {
                    conditions: [...group.conditions, { type: next.type, value: next.min }],
                  });
                }}
              >
                <Plus />
                添加条件
              </Button>
            </div>
          ))}

          <Button
            variant="outline"
            size="sm"
            disabled={groups.length >= 8}
            onClick={() => setGroups((current) => [...current, { conditions: [firstCondition(metas)] }])}
          >
            <Plus />
            添加条件组
          </Button>
        </div>

        <div className="flex justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={onCancel}>
            取消
          </Button>
          <Button
            size="sm"
            disabled={!valid || isPending}
            onClick={() =>
              onSubmit({
                level: levelNumber,
                name: name.trim(),
                groups: groups.map((group) => ({
                  conditions: group.conditions.map((item) => ({
                    type: item.type,
                    value: Math.round(item.value),
                  })),
                })),
              })
            }
          >
            保存
          </Button>
        </div>
      </div>
    </CardContent>
  );
}

function firstCondition(metas: TrustConditionMeta[]): TrustCondition {
  const first = metas[0];
  return first ? { type: first.type, value: first.min } : { type: "post_count", value: 1 };
}
