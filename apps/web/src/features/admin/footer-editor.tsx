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
  Textarea,
} from "@flygeon/design-system";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { ApiError } from "@/lib/api";
import {
  FOOTER_ICON_LABELS,
  FOOTER_MAX_COLUMNS,
  FOOTER_MAX_LINKS,
  FOOTER_MAX_SOCIAL,
  FOOTER_PAGES,
  parseFooterColumns,
  parseFooterSocial,
  type FooterColumn,
  type FooterIconName,
  type FooterSocial,
} from "@/lib/footer";
import { useAdminSettings, useUpdateSettings } from "@/features/search/queries";

/**
 * 页脚编辑器。
 *
 * 四块内容分别写进四个设置项：分栏与社交是 JSON（site.footerColumns /
 * site.footerSocial），版权与备案 HTML 是纯文本。全部由一个「保存页脚」按钮
 * 一次提交 —— 页脚是一个整体，让管理员分四次保存只会漏掉某一块，
 * 而在页面上看不出是「没保存」还是「没配置」。
 *
 * 数量上限与后端一致（见 lib/footer.ts 的常量），这里只用来禁用添加按钮。
 */

const COLUMNS_KEY = "site.footerColumns";
const SOCIAL_KEY = "site.footerSocial";
const COPYRIGHT_KEY = "site.footerCopyright";
const SCOPE_KEY = "site.footerScope";
const HTML_KEY = "site.footerHtml";

function newId(): string {
  return "f-" + Math.random().toString(36).slice(2, 10);
}

interface ColumnDraft extends FooterColumn {
  id: string;
}

interface SocialDraft extends FooterSocial {
  id: string;
}

function readString(settings: Record<string, unknown> | undefined, key: string, fallback: string): string {
  const value = settings?.[key];
  if (typeof value === "string") return value;
  if (value === undefined || value === null) return fallback;
  return JSON.stringify(value);
}

export function FooterEditor() {
  const settings = useAdminSettings(true);
  const update = useUpdateSettings();
  const data = settings.data?.settings;

  /** null 表示「还没动过」，此时展示的是库里的值。 */
  const [columns, setColumns] = useState<ColumnDraft[] | null>(null);
  const [social, setSocial] = useState<SocialDraft[] | null>(null);
  const [copyright, setCopyright] = useState<string | null>(null);
  const [scope, setScope] = useState<string | null>(null);
  const [html, setHtml] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [removing, setRemoving] = useState<{ kind: "column" | "link" | "social"; a: string; b?: string } | null>(null);

  const storedColumns = parseFooterColumns(readString(data, COLUMNS_KEY, "[]")).map((column) => ({
    ...column,
    id: newId(),
  }));
  const storedSocial = parseFooterSocial(readString(data, SOCIAL_KEY, "[]")).map((item) => ({ ...item, id: newId() }));
  const storedCopyright = readString(data, COPYRIGHT_KEY, "");
  const storedScope = readString(data, SCOPE_KEY, "all");
  const storedHtml = readString(data, HTML_KEY, "");

  const activeColumns = columns ?? storedColumns;
  const activeSocial = social ?? storedSocial;
  const activeCopyright = copyright ?? storedCopyright;
  const activeScope = scope ?? storedScope;
  const activeHtml = html ?? storedHtml;

  function touch() {
    setSaved(false);
  }

  const columnsJson = JSON.stringify(activeColumns.map(({ id: _id, ...rest }) => rest));
  const socialJson = JSON.stringify(activeSocial.map(({ id: _id, ...rest }) => rest));
  const dirty =
    columnsJson !== JSON.stringify(storedColumns.map(({ id: _id, ...rest }) => rest)) ||
    socialJson !== JSON.stringify(storedSocial.map(({ id: _id, ...rest }) => rest)) ||
    activeCopyright !== storedCopyright ||
    activeScope !== storedScope ||
    activeHtml !== storedHtml;

  function save() {
    setError(null);
    update.mutate(
      {
        values: {
          [COLUMNS_KEY]: columnsJson,
          [SOCIAL_KEY]: socialJson,
          [COPYRIGHT_KEY]: activeCopyright,
          [SCOPE_KEY]: activeScope,
          [HTML_KEY]: activeHtml,
        },
      },
      {
        onSuccess: () => {
          setColumns(null);
          setSocial(null);
          setCopyright(null);
          setScope(null);
          setHtml(null);
          setSaved(true);
        },
        onError: (cause) => setError(cause instanceof ApiError ? cause.message : "保存失败"),
      },
    );
  }

  function patchColumn(index: number, patch: Partial<FooterColumn>) {
    const copy = activeColumns.map((column) => ({ ...column, links: [...column.links] }));
    copy[index] = { ...copy[index], ...patch };
    setColumns(copy);
    touch();
  }

  function patchLink(columnIndex: number, linkIndex: number, patch: Partial<{ label: string; href: string }>) {
    const copy = activeColumns.map((column) => ({ ...column, links: [...column.links] }));
    copy[columnIndex].links[linkIndex] = { ...copy[columnIndex].links[linkIndex], ...patch };
    setColumns(copy);
    touch();
  }

  function moveColumn(index: number, direction: -1 | 1) {
    const copy = [...activeColumns];
    const target = index + direction;
    if (target < 0 || target >= copy.length) return;
    [copy[index], copy[target]] = [copy[target], copy[index]];
    setColumns(copy);
    touch();
  }

  function patchSocial(index: number, patch: Partial<FooterSocial>) {
    const copy = activeSocial.map((item) => ({ ...item }));
    copy[index] = { ...copy[index], ...patch };
    setSocial(copy);
    touch();
  }

  return (
    <Card className="mb-6">
      <CardHeader className="flex-row items-center justify-between">
        <CardTitle>页脚</CardTitle>
        <Badge variant="outline">全站统一</Badge>
      </CardHeader>
      <CardContent className="space-y-6">
        {settings.isPending ? <p className="text-sm text-muted-foreground">加载中…</p> : null}
        {error ? <p className="text-sm text-destructive-strong">{error}</p> : null}
        {saved ? <p className="text-sm text-success-strong">已保存</p> : null}

        <Field>
          <FieldLabel htmlFor="footer-scope">显示范围</FieldLabel>
          <Select
            value={activeScope}
            onValueChange={(value) => {
              setScope(value);
              touch();
            }}
          >
            <SelectTrigger id="footer-scope" aria-label="页脚显示范围">
              <SelectValue placeholder="选择范围" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">所有页面</SelectItem>
              <SelectItem value="home">只在首页</SelectItem>
              <SelectItem value="off">关闭页脚</SelectItem>
            </SelectContent>
          </Select>
        </Field>

        <section className="space-y-2">
          <div className="flex items-center gap-2">
            <p className="text-sm font-semibold">分栏链接</p>
            <Badge variant="outline">
              {activeColumns.length}/{FOOTER_MAX_COLUMNS}
            </Badge>
          </div>
          {activeColumns.map((column, columnIndex) => (
            <div key={column.id} className="rounded-sm border border-border p-3">
              <div className="flex flex-wrap items-end gap-2">
                <Field className="min-w-40 flex-1">
                  <FieldLabel>栏目标题</FieldLabel>
                  <Input
                    value={column.title}
                    placeholder="关于本站"
                    onInput={(event) =>
                      patchColumn(columnIndex, { title: (event.target as HTMLInputElement).value })
                    }
                  />
                </Field>
                <div className="flex items-center gap-1 pb-1">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label="上移栏目"
                    disabled={columnIndex === 0}
                    onClick={() => moveColumn(columnIndex, -1)}
                  >
                    <ArrowUp />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label="下移栏目"
                    disabled={columnIndex === activeColumns.length - 1}
                    onClick={() => moveColumn(columnIndex, 1)}
                  >
                    <ArrowDown />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label="删除栏目"
                    onClick={() => setRemoving({ kind: "column", a: column.id })}
                  >
                    <Trash2 />
                  </Button>
                </div>
              </div>

              <div className="mt-2 space-y-2">
                {column.links.map((link, linkIndex) => (
                  <div key={column.id + "-" + linkIndex} className="flex flex-wrap items-end gap-2 pl-3">
                    <Field className="min-w-32 flex-1">
                      <FieldLabel>链接名称</FieldLabel>
                      <Input
                        value={link.label}
                        placeholder="关于我们"
                        onInput={(event) =>
                          patchLink(columnIndex, linkIndex, {
                            label: (event.target as HTMLInputElement).value,
                          })
                        }
                      />
                    </Field>
                    <Field className="min-w-40 flex-1">
                      <FieldLabel>地址</FieldLabel>
                      <Input
                        value={link.href}
                        placeholder="/path 或 https://..."
                        onInput={(event) =>
                          patchLink(columnIndex, linkIndex, {
                            href: (event.target as HTMLInputElement).value,
                          })
                        }
                      />
                    </Field>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label="删除链接"
                      className="mb-1"
                      onClick={() =>
                        setRemoving({ kind: "link", a: column.id, b: String(linkIndex) })
                      }
                    >
                      <Trash2 />
                    </Button>
                  </div>
                ))}
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={column.links.length >= FOOTER_MAX_LINKS}
                  onClick={() => {
                    if (column.links.length >= FOOTER_MAX_LINKS) return;
                    patchColumn(columnIndex, { links: [...column.links, { label: "", href: "" }] });
                  }}
                >
                  <Plus />
                  添加链接
                </Button>
              </div>
            </div>
          ))}
          <Button
            variant="secondary"
            size="sm"
            disabled={activeColumns.length >= FOOTER_MAX_COLUMNS}
            onClick={() => {
              if (activeColumns.length >= FOOTER_MAX_COLUMNS) return;
              setColumns([...activeColumns, { id: newId(), title: "", links: [] }]);
              touch();
            }}
          >
            <Plus />
            添加栏目
          </Button>
          <div className="flex flex-wrap gap-1">
            {FOOTER_PAGES.map((page) => (
              <Badge key={page.href} variant="outline">
                {page.label} · {page.href}
              </Badge>
            ))}
          </div>
        </section>

        <section className="space-y-2">
          <div className="flex items-center gap-2">
            <p className="text-sm font-semibold">社交图标</p>
            <Badge variant="outline">
              {activeSocial.length}/{FOOTER_MAX_SOCIAL}
            </Badge>
          </div>
          {activeSocial.map((item, index) => (
            <div key={item.id} className="flex flex-wrap items-end gap-2">
              <Field className="min-w-32">
                <FieldLabel>图标</FieldLabel>
                <Select
                  value={item.icon}
                  onValueChange={(value) => patchSocial(index, { icon: value as FooterIconName })}
                >
                  <SelectTrigger aria-label="社交图标">
                    <SelectValue placeholder="选择图标" />
                  </SelectTrigger>
                  <SelectContent>
                    {(Object.keys(FOOTER_ICON_LABELS) as FooterIconName[]).map((icon) => (
                      <SelectItem key={icon} value={icon}>
                        {FOOTER_ICON_LABELS[icon]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              <Field className="min-w-32 flex-1">
                <FieldLabel>名称</FieldLabel>
                <Input
                  value={item.label}
                  placeholder="GitHub"
                  onInput={(event) =>
                    patchSocial(index, { label: (event.target as HTMLInputElement).value })
                  }
                />
              </Field>
              <Field className="min-w-40 flex-1">
                <FieldLabel>地址</FieldLabel>
                <Input
                  value={item.href}
                  placeholder="https://..."
                  onInput={(event) =>
                    patchSocial(index, { href: (event.target as HTMLInputElement).value })
                  }
                />
              </Field>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="删除社交图标"
                className="mb-1"
                onClick={() => setRemoving({ kind: "social", a: item.id })}
              >
                <Trash2 />
              </Button>
            </div>
          ))}
          <Button
            variant="secondary"
            size="sm"
            disabled={activeSocial.length >= FOOTER_MAX_SOCIAL}
            onClick={() => {
              if (activeSocial.length >= FOOTER_MAX_SOCIAL) return;
              setSocial([...activeSocial, { id: newId(), icon: "link", label: "", href: "" }]);
              touch();
            }}
          >
            <Plus />
            添加社交图标
          </Button>
        </section>

        <Field>
          <FieldLabel htmlFor="footer-copyright">版权署名</FieldLabel>
          <Input
            id="footer-copyright"
            value={activeCopyright}
            placeholder="留空时用站点名称"
            maxLength={120}
            onInput={(event) => {
              setCopyright((event.target as HTMLInputElement).value);
              touch();
            }}
          />
        </Field>

        <Field>
          <FieldLabel htmlFor="footer-html">备案号 / 额外 HTML</FieldLabel>
          <Textarea
            id="footer-html"
            rows={3}
            value={activeHtml}
            placeholder='<a href="https://beian.miit.gov.cn/">备案号</a>'
            onInput={(event) => {
              setHtml((event.target as HTMLTextAreaElement).value);
              touch();
            }}
          />
        </Field>

        <Button variant="primary" size="sm" disabled={!dirty || update.isPending} onClick={save}>
          保存页脚
        </Button>
      </CardContent>

      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => {
          if (!open) setRemoving(null);
        }}
        title="删除页脚内容"
        description="删除后需要重新添加。"
        confirmLabel="删除"
        onConfirm={() => {
          const target = removing;
          if (!target) return;
          if (target.kind === "column") {
            setColumns(activeColumns.filter((column) => column.id !== target.a));
          } else if (target.kind === "social") {
            setSocial(activeSocial.filter((item) => item.id !== target.a));
          } else {
            const column = activeColumns.find((entry) => entry.id === target.a);
            const linkIndex = Number(target.b ?? -1);
            if (column && linkIndex >= 0) {
              patchColumn(activeColumns.indexOf(column), {
                links: column.links.filter((_link, index) => index !== linkIndex),
              });
            }
          }
          setRemoving(null);
          touch();
        }}
      />
    </Card>
  );
}
