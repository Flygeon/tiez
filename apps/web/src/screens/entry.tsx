import { useMemo, useState } from "react";
import {
  Badge,
  Banner,
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
  Button,
  Card,
  CardContent,
  ConfirmDialog,
  EmptyState,
  ListCard,
  RelativeTime,
  Segmented,
  SegmentedItem,
  Skeleton,
} from "@flygeon/design-system";
import { useLocation } from "preact-iso";
import { ApiError } from "@/lib/api";
import { useArchiveEntry, useEntry, useEntryRevisions } from "@/features/search/queries";
import { useRenderedBody } from "@/lib/wikilink";

/**
 * 条目详情。
 *
 * 三个视角放在同一个 Segmented 里：正文 / 素材 / 历史。
 * 反链不单独一栏，而是跟在正文下面 —— 读者在读完结论之后，
 * 「谁引用了这条结论」是自然的下一步，而不是需要主动切换的选项卡。
 */

export interface EntryScreenProps {
  params?: { slug?: string };
  slug?: string;
}

type Tab = "body" | "sources" | "history";

export function EntryScreen({ params, slug: slugProp }: EntryScreenProps) {
  const slug = slugProp ?? params?.slug;
  const { route } = useLocation();
  const query = useEntry(slug);
  const [tab, setTab] = useState<Tab>("body");
  const [confirmingArchive, setConfirmingArchive] = useState(false);

  const revisionsQuery = useEntryRevisions(slug, tab === "history");
  const archive = useArchiveEntry(slug ?? "");

  /**
   * 链接目标是否存在的判定。
   *
   * 用反链列表反推是不够的（反链只包含「指向我的人」，不含「我指向的人」）。
   * 所以这里保守地全部当作存在 —— 点进去由目标页决定是否 404，
   * 那比在渲染时猜一个可能是错的 missing 状态更诚实。
   */
  const exists = useMemo(() => () => true, []);
  const rendered = useRenderedBody(query.data?.bodyHtml ?? "", exists);

  if (query.isPending) {
    return (
      <div className="px-4 md:px-6 py-6">
        <Skeleton className="h-6 w-40" />
        <Skeleton className="mt-4 h-10 w-2/3" />
        <Skeleton className="mt-4 h-64 w-full" />
      </div>
    );
  }

  if (query.isError) {
    const notFound = query.error instanceof ApiError && query.error.code === "not_found";
    return (
      <div className="px-4 md:px-6 py-6">
        <Banner
          variant={notFound ? "info" : "destructive"}
          title={notFound ? "这个条目还不存在" : "没能加载条目"}
          action={
            <Button variant="primary" size="sm" onClick={() => route(`/w/new?slug=${slug ?? ""}`)}>
              创建它
            </Button>
          }
        >
          {notFound
            ? "你可以在左侧新建一条，用同一个 slug 占住这个链接。".replace("左侧", "这里")
            : query.error instanceof ApiError
              ? query.error.message
              : "请稍后再试"}
        </Banner>
      </div>
    );
  }

  const entry = query.data;

  return (
    <div className="px-4 md:px-6 py-6">
      <Breadcrumb className="mb-4">
        <BreadcrumbList className="text-2xs text-subtle-foreground">
          <BreadcrumbItem>
            <BreadcrumbLink href="/">全部主题</BreadcrumbLink>
          </BreadcrumbItem>
          <BreadcrumbSeparator />
          <BreadcrumbItem>
            <BreadcrumbLink href="/w">条目</BreadcrumbLink>
          </BreadcrumbItem>
          <BreadcrumbSeparator />
          <BreadcrumbItem>
            <BreadcrumbPage className="truncate font-mono text-muted-foreground">
              {entry.slug}
            </BreadcrumbPage>
          </BreadcrumbItem>
        </BreadcrumbList>
      </Breadcrumb>

      <div className="flex flex-wrap items-center gap-2">
        {entry.status === "draft" ? (
          <Badge variant="warning" dot>
            草稿
          </Badge>
        ) : null}
        {entry.status === "archived" ? (
          <Badge variant="outline" dot>
            已归档
          </Badge>
        ) : null}
        <span className="font-mono text-2xs uppercase tracking-widest text-subtle-foreground">
          条目 · v{entry.version}
        </span>
        <RelativeTime
          value={entry.updatedAt}
          locale="zh-CN"
          className="font-mono text-2xs text-subtle-foreground"
        />

        {entry.canEdit ? (
          <div className="ml-auto flex items-center gap-1">
            <Button variant="outline" size="sm" onClick={() => route(`/w/${entry.slug}/edit`)}>
              编辑
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setConfirmingArchive(true)}
              disabled={archive.isPending}
            >
              归档
            </Button>
          </div>
        ) : null}
      </div>

      <h1 className="mt-2 text-2xl font-semibold leading-tight tracking-tight">{entry.title}</h1>

      <div className="mt-4 flex items-center gap-2">
        <Segmented value={tab} onValueChange={(value) => setTab(value as Tab)}>
          <SegmentedItem value="body">正文</SegmentedItem>
          <SegmentedItem value="sources">素材 {entry.sources.length}</SegmentedItem>
          <SegmentedItem value="history">历史</SegmentedItem>
        </Segmented>
      </div>

      {tab === "body" ? (
        <div className="mt-4">
          <Card>
            <CardContent className="pt-4">
              <div className="fds-prose" dangerouslySetInnerHTML={{ __html: rendered }} />
            </CardContent>
          </Card>

          {entry.backlinks.length > 0 ? (
            <div className="mt-6">
              <h2 className="font-mono text-2xs uppercase tracking-widest text-subtle-foreground">
                引用它的地方
              </h2>
              <ListCard className="mt-2">
                {entry.backlinks.map((backlink, index) => (
                  <a
                    key={`${backlink.href}-${index}`}
                    href={backlink.href}
                    className="block px-4 py-2.5 text-sm hover:bg-card-hover"
                  >
                    <Badge variant="outline" size="sm" className="mr-2">
                      {backlink.sourceType === "entry" ? "条目" : "楼层"}
                    </Badge>
                    {backlink.label}
                  </a>
                ))}
              </ListCard>
            </div>
          ) : null}
        </div>
      ) : null}

      {tab === "sources" ? (
        <div className="mt-4">
          {entry.sources.length === 0 ? (
            <EmptyState title="这条结论还没有标注素材来源" />
          ) : (
            <ListCard>
              {entry.sources.map((source) => (
                <a
                  key={source.id}
                  href={`/t/${source.id}`}
                  className="block px-4 py-3 hover:bg-card-hover"
                >
                  <p className="text-sm font-medium">{source.title}</p>
                  {source.note ? (
                    <p className="mt-0.5 text-xs text-muted-foreground">{source.note}</p>
                  ) : null}
                </a>
              ))}
            </ListCard>
          )}
        </div>
      ) : null}

      {tab === "history" ? (
        <div className="mt-4">
          {revisionsQuery.isPending ? <Skeleton className="h-32 w-full" /> : null}
          {revisionsQuery.data ? (
            <ListCard>
              {revisionsQuery.data.revisions.map((revision) => (
                <div
                  key={revision.version}
                  className="flex items-center gap-3 px-4 py-2.5"
                >
                  <span className="font-mono text-2xs tabular-nums text-subtle-foreground">
                    v{revision.version}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-sm">{revision.title}</span>
                  <span className="font-mono text-2xs text-subtle-foreground">
                    @{revision.editor.handle}
                  </span>
                  <RelativeTime
                    value={revision.createdAt}
                    locale="zh-CN"
                    className="font-mono text-2xs text-subtle-foreground"
                  />
                </div>
              ))}
            </ListCard>
          ) : null}
        </div>
      ) : null}

      <ConfirmDialog
        open={confirmingArchive}
        onOpenChange={setConfirmingArchive}
        title="归档这个条目？"
        description="归档后普通读者看不到它，但历史版本与反链都保留。这不是删除。"
        confirmLabel="归档"
        tone="destructive"
        loading={archive.isPending}
        onConfirm={() => {
          archive.mutate(undefined, {
            onSuccess: () => {
              setConfirmingArchive(false);
              route("/w");
            },
          });
        }}
      />
    </div>
  );
}