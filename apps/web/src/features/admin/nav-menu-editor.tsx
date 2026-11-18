import { useState } from "react";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  ConfirmDialog,
  Field,
  FieldLabel,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@flygeon/design-system";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { ApiError } from "@/lib/api";
import {
  NAV_MENU_MAX_CHILDREN,
  NAV_MENU_MAX_ITEMS,
  NAV_PAGES,
  parseNavMenu,
  type NavMenuItem,
} from "@/lib/nav-menu";
import { useAdminSettings, useUpdateSettings } from "@/features/search/queries";
import { useBoards } from "@/features/threads/queries";

/**
 * 站点顶栏导航菜单编辑器。
 *
 * 菜单是站点级的（所有用户看到同一套），支持两级：顶级项 + 可选子项。
 * 数据来源三选一：内置页面、现有板块、自定义名称 + 站内/外链地址。
 * 编辑结果以 JSON 写进 site.navMenu，由 shell 读取渲染。
 *
 * 所有控件都来自设计系统；不写原生 button/input，不写裸色值与任意值。
 */

const NAV_KEY = "site.navMenu";

function newId(): string {
  return "nav-" + Math.random().toString(36).slice(2, 10);
}

function clone(items: NavMenuItem[]): NavMenuItem[] {
  return items.map((item) => ({
    ...item,
    children: item.children.map((child) => ({ ...child, children: [] })),
  }));
}

/** 找到一块菜单里的链接选项键；命中内置页面或板块时返回其 presets key。 */
function presetKeyFor(href: string, _boards: Array<{ slug: string }>): string {
  if (NAV_PAGES.some((page) => page.href === href)) return "page:" + href;
  if (href.startsWith("/b/")) return "board:" + href.slice(3);
  return "custom";
}

interface ItemRowProps {
  item: NavMenuItem;
  depth: 0 | 1;
  boards: Array<{ id: string; slug: string; name: string }>;
  onChange: (next: NavMenuItem) => void;
  onRemove: () => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onAddChild?: () => void;
  canMoveUp: boolean;
  canMoveDown: boolean;
  /** 子菜单是否还能再加（受 NAV_MENU_MAX_CHILDREN 限制）。 */
  canAddChild: boolean;
}

function ItemRow({
  item,
  depth,
  boards,
  onChange,
  onRemove,
  onMoveUp,
  onMoveDown,
  onAddChild,
  canMoveUp,
  canMoveDown,
  canAddChild,
}: ItemRowProps) {
  const [preset, setPreset] = useState(() => presetKeyFor(item.href, boards));

  function applyPreset(value: string) {
    setPreset(value);
    if (value === "custom") {
      onChange({ ...item, href: "" });
      return;
    }
    if (value.startsWith("page:")) {
      const href = value.slice(5);
      const page = NAV_PAGES.find((entry) => entry.href === href);
      onChange({ ...item, href, label: item.label || page?.label || "新菜单" });
      return;
    }
    if (value.startsWith("board:")) {
      const slug = value.slice(6);
      const board = boards.find((entry) => entry.slug === slug);
      onChange({ ...item, href: "/b/" + slug, label: item.label || board?.name || "新菜单" });
    }
  }

  const custom = preset === "custom";

  return (
    <div className={depth === 1 ? "ml-6 border-l border-border pl-3" : ""}>
      <div className="flex flex-wrap items-end gap-2 py-2">
        <Field className="min-w-40 flex-1">
          <FieldLabel>名称</FieldLabel>
          <Input
            value={item.label}
            placeholder="菜单名称"
            onInput={(event) => onChange({ ...item, label: (event.target as HTMLInputElement).value })}
          />
        </Field>
        <Field className="min-w-40 flex-1">
          <FieldLabel>来源</FieldLabel>
          <Select value={preset} onValueChange={applyPreset}>
            <SelectTrigger aria-label="菜单来源" className="w-full">
              <SelectValue placeholder="选择来源" />
            </SelectTrigger>
            <SelectContent>
              {NAV_PAGES.map((page) => (
                <SelectItem key={"page:" + page.href} value={"page:" + page.href}>
                  页面 · {page.label}
                </SelectItem>
              ))}
              {boards.map((board) => (
                <SelectItem key={"board:" + board.slug} value={"board:" + board.slug}>
                  板块 · {board.name}
                </SelectItem>
              ))}
              <SelectItem value="custom">自定义链接</SelectItem>
            </SelectContent>
          </Select>
        </Field>
        {custom ? (
          <Field className="min-w-40 flex-1">
            <FieldLabel>链接</FieldLabel>
            <Input
              value={item.href}
              placeholder="/path 或 https://..."
              onInput={(event) => onChange({ ...item, href: (event.target as HTMLInputElement).value })}
            />
          </Field>
        ) : null}
        <div className="flex items-center gap-1 pb-1">
          <Button variant="ghost" size="icon-sm" aria-label="上移" disabled={!canMoveUp} onClick={onMoveUp}>
            <ArrowUp />
          </Button>
          <Button variant="ghost" size="icon-sm" aria-label="下移" disabled={!canMoveDown} onClick={onMoveDown}>
            <ArrowDown />
          </Button>
          {onAddChild ? (
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="添加子菜单"
              disabled={!canAddChild}
              onClick={onAddChild}
            >
              <Plus />
            </Button>
          ) : null}
          <Button variant="ghost" size="icon-sm" aria-label="删除菜单项" onClick={onRemove}>
            <Trash2 />
          </Button>
        </div>
      </div>
    </div>
  );
}

export function NavMenuEditor() {
  const settings = useAdminSettings(true);
  const update = useUpdateSettings();
  const boardsQuery = useBoards();
  const boards = boardsQuery.data ?? [];
  const [items, setItems] = useState<NavMenuItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);

  // 设置值理论上已是 JSON 文本；万一是已解析的对象，也照样还原成文本再解析，
  // 不因为形态差异把用户存好的菜单显示成空。
  const rawMenu = settings.data?.settings[NAV_KEY];
  const storedMenu = typeof rawMenu === "string" ? rawMenu : rawMenu === undefined ? "[]" : JSON.stringify(rawMenu);
  const active = items ?? parseNavMenu(storedMenu);

  function commit(next: NavMenuItem[]) {
    setItems(next);
    setSaved(false);
  }

  const dirty = items !== null && JSON.stringify(items) !== JSON.stringify(parseNavMenu(storedMenu));

  function save() {
    setError(null);
    update.mutate(
      { values: { [NAV_KEY]: JSON.stringify(active) } },
      {
        onSuccess: () => {
          setItems(null);
          setSaved(true);
        },
        onError: (cause) => setError(cause instanceof ApiError ? cause.message : "保存失败"),
      },
    );
  }

  const changeAt = (index: number, next: NavMenuItem) => {
    const copy = clone(active);
    copy[index] = next;
    commit(copy);
  };
  const move = (index: number, direction: -1 | 1) => {
    const copy = clone(active);
    const target = index + direction;
    if (target < 0 || target >= copy.length) return;
    [copy[index], copy[target]] = [copy[target], copy[index]];
    commit(copy);
  };
  const moveChild = (parent: number, index: number, direction: -1 | 1) => {
    const copy = clone(active);
    const target = index + direction;
    if (target < 0 || target >= copy[parent].children.length) return;
    [copy[parent].children[index], copy[parent].children[target]] = [copy[parent].children[target], copy[parent].children[index]];
    commit(copy);
  };

  return (
    <Card className="mb-6">
      <CardHeader className="flex-row items-center justify-between">
        <CardTitle>顶栏导航菜单</CardTitle>
        <Badge variant="outline">全站统一 · 两级</Badge>
      </CardHeader>
      <CardContent>
        {settings.isPending ? <p className="text-sm text-muted-foreground">加载中…</p> : null}
        {error ? <p className="mb-2 text-sm text-destructive-strong">{error}</p> : null}
        {saved ? <p className="mb-2 text-sm text-success-strong">已保存</p> : null}

        <div className="space-y-1">
          {active.map((item, index) => (
            <div key={item.id}>
              <ItemRow
                item={item}
                depth={0}
                boards={boards}
                canMoveUp={index > 0}
                canMoveDown={index < active.length - 1}
                onChange={(next) => changeAt(index, next)}
                onMoveUp={() => move(index, -1)}
                onMoveDown={() => move(index, 1)}
                onRemove={() => setRemoving(item.id)}
                canAddChild={item.children.length < NAV_MENU_MAX_CHILDREN}
                onAddChild={() => {
                  if (item.children.length >= NAV_MENU_MAX_CHILDREN) return;
                  const copy = clone(active);
                  copy[index].children.push({ id: newId(), label: "新菜单", href: "/", children: [] });
                  commit(copy);
                }}
              />
              {item.children.map((child, childIndex) => (
                <ItemRow
                  key={child.id}
                  item={child}
                  depth={1}
                  boards={boards}
                  canMoveUp={childIndex > 0}
                  canMoveDown={childIndex < item.children.length - 1}
                  onChange={(next) => {
                    const copy = clone(active);
                    copy[index].children[childIndex] = next;
                    commit(copy);
                  }}
                  canAddChild={false}
                  onMoveUp={() => moveChild(index, childIndex, -1)}
                  onMoveDown={() => moveChild(index, childIndex, 1)}
                  onRemove={() => {
                    const copy = clone(active);
                    copy[index].children.splice(childIndex, 1);
                    commit(copy);
                  }}
                />
              ))}
            </div>
          ))}
        </div>

        <div className="mt-3 flex items-center gap-2">
          <Badge variant="outline">
            {active.length}/{NAV_MENU_MAX_ITEMS}
          </Badge>
          <Button
            variant="secondary"
            size="sm"
            disabled={active.length >= NAV_MENU_MAX_ITEMS}
            onClick={() => {
              if (active.length >= NAV_MENU_MAX_ITEMS) return;
              const copy = clone(active);
              copy.push({ id: newId(), label: "新菜单", href: "/", children: [] });
              commit(copy);
            }}
          >
            <Plus />
            添加顶级菜单
          </Button>
          <Button variant="primary" size="sm" disabled={!dirty || update.isPending} onClick={save}>
            保存菜单
          </Button>
        </div>
      </CardContent>

      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => { if (!open) setRemoving(null); }}
        title="删除菜单项"
        description="该项及其子菜单会被移除。"
        confirmLabel="删除"
        onConfirm={() => {
          const id = removing;
          if (!id) return;
          const copy = clone(active);
          const index = copy.findIndex((item) => item.id === id);
          if (index >= 0) copy.splice(index, 1);
          else
            for (const parent of copy) {
              const childIndex = parent.children.findIndex((child) => child.id === id);
              if (childIndex >= 0) {
                parent.children.splice(childIndex, 1);
                break;
              }
            }
          commit(copy);
          setRemoving(null);
        }}
      />
    </Card>
  );
}
