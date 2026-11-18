import { useCallback, useState, type FormEvent } from "react";
import {
  Banner,
  Button,
  Card,
  CardContent,
  Field,
  FieldError,
  FieldLabel,
  Input,
  RichTextEditor,
  Spinner,
} from "@flygeon/design-system";
import { useLocation } from "preact-iso";
import { ApiError } from "@/lib/api";
import { useCreateEntry, useEntry, useUpdateEntry } from "@/features/search/queries";
import { useSession } from "@/features/auth/session";

/**
 * 新建 / 编辑条目。
 *
 * 同一个屏幕承担两件事，靠 URL 区分（/w/new vs /w/:slug/edit）：
 * 表单字段完全一样，分成两个组件只会让它们慢慢长歪。
 *
 * slug 只在新建时可改：它已经出现在别人的 [[链接]] 与 URL 里，
 * 改名等于让所有指向它的链接失效。要换 slug 应该新建一条再归档旧的。
 */

export interface EntryEditScreenProps {
  params?: { slug?: string };
  slug?: string;
}

export function EntryEditScreen({ params, slug: slugProp }: EntryEditScreenProps) {
  const { user, isPending } = useSession();
  const { route, query } = useLocation();
  const routeSlug = slugProp ?? params?.slug;
  const presetSlug = (query?.slug as string | undefined) ?? "";
  const isEdit = Boolean(routeSlug);

  const existing = useEntry(routeSlug);
  const create = useCreateEntry();
  const update = useUpdateEntry(routeSlug ?? "");

  const [slug, setSlug] = useState(presetSlug);
  const [title, setTitle] = useState("");
  const [bodyHtml, setBodyHtml] = useState("");
  const [hydrated, setHydrated] = useState(false);

  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  /**
   * 把已有条目的内容灌进表单。
   *
   * 只在第一次拿到数据时做一次（hydrated 守卫）：不加守卫的话，
   * 每次重新取数都会把用户正在改的内容覆盖掉。
   */
  if (isEdit && existing.data && !hydrated) {
    setSlug(existing.data.slug);
    setTitle(existing.data.title);
    setBodyHtml(existing.data.bodyHtml);
    setHydrated(true);
  }

  const handleReady = useCallback(
    (editor: { getHTML: () => string; on: (event: "update", cb: () => void) => void }) => {
      editor.on("update", () => setBodyHtml(editor.getHTML()));
    },
    [],
  );

  function reportError(error: unknown) {
    if (error instanceof ApiError) {
      if (error.fieldErrors.length > 0) {
        const next: Record<string, string> = {};
        for (const item of error.fieldErrors) next[item.field] = item.message;
        setFieldErrors(next);
        setFormError(null);
      } else {
        setFormError(error.message);
      }
    } else {
      setFormError("网络请求失败，请检查连接后重试");
    }
  }

  if (isPending) {
    return (
      <div className="px-4 md:px-6 py-16">
        <Spinner className="size-4" />
      </div>
    );
  }

  if (!user) {
    return (
      <div className="px-4 md:px-6 py-16">
        <Banner
          variant="info"
          title="编辑条目需要先登录"
          action={
            <Button variant="primary" size="sm" onClick={() => route("/login")}>
              去登录
            </Button>
          }
        />
      </div>
    );
  }

  const canEdit = user.capabilities.includes("entry.write") || user.trustLevel >= 3;
  if (!canEdit) {
    return (
      <div className="px-4 md:px-6 py-16">
        <Banner variant="warning" title="只有信任等级 3 或维护者可以编辑条目">
          条目会被当成社区的官方结论，所以门槛高于普通发帖。
        </Banner>
      </div>
    );
  }

  // JSX 类型统一走 React，onSubmit 的参数必须是 FormEvent（与 login/compose 一致）。
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFieldErrors({});
    setFormError(null);

    if (isEdit) {
      update.mutate(
        { title, bodyHtml },
        {
          onSuccess: () => route(`/w/${routeSlug}`),
          onError: reportError,
        },
      );
    } else {
      create.mutate(
        { slug, title, bodyHtml, status: "published" },
        {
          onSuccess: (created) => route(`/w/${created.slug}`),
          onError: reportError,
        },
      );
    }
  }

  const pending = create.isPending || update.isPending;

  return (
    <div className="mx-auto w-full max-w-3xl px-4 md:px-6 py-6">
      <h1 className="text-2xl font-semibold tracking-tight">
        {isEdit ? "编辑条目" : "新建条目"}
      </h1>

      <Card className="mt-4">
        <CardContent className="pt-4">
          <form className="space-y-4" onSubmit={submit} noValidate>
            {formError ? (
              <Banner variant="destructive" title="没能保存">
                {formError}
              </Banner>
            ) : null}

            <Field>
              <FieldLabel htmlFor="entry-slug">slug</FieldLabel>
              <Input
                id="entry-slug"
                name="slug"
                value={slug}
                disabled={isEdit}
                placeholder="例如 postgres-index-guide"
                className="font-mono"
                onInput={(event) => setSlug((event.target as HTMLInputElement).value)}
              />
              {fieldErrors.slug ? <FieldError>{fieldErrors.slug}</FieldError> : null}
            </Field>

            <Field>
              <FieldLabel htmlFor="entry-title">标题</FieldLabel>
              <Input
                id="entry-title"
                name="title"
                value={title}
                placeholder="这条结论叫什么"
                onInput={(event) => setTitle((event.target as HTMLInputElement).value)}
              />
              {fieldErrors.title ? <FieldError>{fieldErrors.title}</FieldError> : null}
            </Field>

            <Field>
              <span className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                正文
              </span>
              <RichTextEditor
                placeholder="写成一段可以独立阅读的结论。用 [[slug]] 链接到其它条目。"
                ariaLabel="条目正文"
                content={bodyHtml}
                className="mt-1"
                onReady={handleReady}
              />
              {fieldErrors.bodyHtml ? <FieldError>{fieldErrors.bodyHtml}</FieldError> : null}
            </Field>

            <div className="sticky bottom-0 -mx-4 flex items-center gap-2 border-t border-border bg-card px-4 py-3">
              <Button type="button" variant="ghost" size="sm" onClick={() => route(isEdit ? `/w/${routeSlug}` : "/w")}>
                取消
              </Button>
              <Button
                type="submit"
                variant="primary"
                size="sm"
                className="ml-auto"
                disabled={pending || bodyHtml.trim().length === 0}
              >
                {pending ? <Spinner className="size-4" /> : null}
                保存
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}