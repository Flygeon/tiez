import { useEffect, useState, type FormEvent } from "react";
import {
  Badge,
  Banner,
  Button,
  EmptyState,
  InfiniteScroll,
  Input,
  ListCard,
  Segmented,
  SegmentedItem,
  Skeleton,
} from "@flygeon/design-system";
import { useLocation } from "preact-iso";
import { Search } from "lucide-react";
import { ApiError } from "@/lib/api";
import { flattenSearch, useSearch } from "@/features/search/queries";
import type { EntrySearchItem, SearchResultItem, SearchSort } from "@/lib/types";

/**
 * 检索结果屏。
 *
 * 查询词放在 URL 的 ?q= 里，不放组件 state：搜索结果要能被分享、能被刷新、
 * 能被浏览器后退恢复。这也是 spec 里「状态该是链接的一部分」的那条原则。
 *
 * 高亮片段由服务端渲染好（带 <mark> 且已转义），这里直接注入 ——
 * 前端再做一次净化会把 <mark> 弄坏，而两边的规则不一致时问题极难查。
 */

export interface SearchScreenProps {
  query?: Record<string, string>;
}

const SORT_LABELS: Array<{ value: SearchSort; label: string }> = [
  { value: "relevance", label: "相关度" },
  { value: "newest", label: "最新" },
];

function EntryRow({ item }: { item: EntrySearchItem }) {
  return (
    <a href={`/w/${item.slug}`} className="block px-4 py-3 hover:bg-card-hover">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <Badge variant="info" size="sm">
          条目
        </Badge>
        <h3 className="min-w-0 text-sm font-medium leading-snug">{item.title}</h3>
      </div>
      {item.highlight ? (
        <p
          className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted-foreground [&_mark]:bg-highlight-subtle [&_mark]:text-foreground"
          dangerouslySetInnerHTML={{ __html: item.highlight }}
        />
      ) : null}
    </a>
  );
}

function ResultRow({ item }: { item: SearchResultItem }) {
  return (
    <a href={`/t/${item.id}`} className="block px-4 py-3 hover:bg-card-hover">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        {item.isSolved ? (
          <Badge variant="success" size="sm" dot>
            已解决
          </Badge>
        ) : null}
        {item.isFeatured ? (
          <Badge variant="primary" size="sm" dot>
            精华
          </Badge>
        ) : null}
        <span className="font-mono text-2xs uppercase tracking-widest text-subtle-foreground">
          {item.board.name}
        </span>
        <h3 className="min-w-0 text-sm font-medium leading-snug">{item.title}</h3>
      </div>

      {item.highlight ? (
        <p
          className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted-foreground [&_mark]:bg-highlight [&_mark]:px-0.5 [&_mark]:text-foreground"
          dangerouslySetInnerHTML={{ __html: item.highlight }}
        />
      ) : null}

      <div className="mt-1 flex flex-wrap items-center gap-x-3 font-mono text-2xs tabular-nums text-subtle-foreground">
        <span>@{item.author.handle}</span>
        <span>{item.postCount} 回复</span>
        <span>{item.viewCount} 浏览</span>
      </div>
    </a>
  );
}

export function SearchScreen({ query: routeQuery }: SearchScreenProps) {
  const { route, query: locationQuery } = useLocation();
  // preact-iso 把 URL 的查询串放在 location.query 里，同时也会作为 props 传进来。
  // 两个都取一下：屏幕既能被路由直接挂载，也能在测试里单独渲染。
  const initialQ = routeQuery?.q ?? locationQuery?.q ?? "";

  const [draft, setDraft] = useState(initialQ);
  const [q, setQ] = useState(initialQ);
  const [sort, setSort] = useState<SearchSort>("relevance");

  // URL 变了（比如点了面包屑回到上一页）就同步到输入框，否则输入框里是旧词。
  useEffect(() => {
    setDraft(initialQ);
    setQ(initialQ);
  }, [initialQ]);

  const search = useSearch({ q, sort });
  const { results, entries, hasMore } = flattenSearch(search.data?.pages);

  // 与 login.tsx 同一个理由：JSX 类型统一走 React，onSubmit 的参数必须是 FormEvent。
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next = draft.trim();
    setQ(next);
    // 用 replace 而不是 push：连续微调关键词不该在历史里堆一串条目，
    // 用户按一次后退应该回到进入搜索之前的那一页。
    route(next ? `/search?q=${encodeURIComponent(next)}` : "/search", true);
  }

  const errorMessage =
    search.error instanceof ApiError ? search.error.message : "检索失败，请稍后再试";

  return (
    <div className="px-4 md:px-6 py-6">
      <h1 className="text-2xl font-semibold tracking-tight">搜索</h1>

      <form onSubmit={submit} className="mt-4 flex flex-wrap items-center gap-2">
        <div className="relative min-w-0 flex-1">
          <Input
            name="q"
            value={draft}
            placeholder="搜索主题与回复"
            className="h-9 pl-8 font-sans text-sm"
            onInput={(event) => setDraft((event.target as HTMLInputElement).value)}
          />
          <Search
            aria-hidden
            className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-subtle-foreground"
          />
        </div>
        <Button type="submit" variant="primary" size="sm">
          搜索
        </Button>
        <Segmented value={sort} onValueChange={(value) => setSort(value as SearchSort)}>
          {SORT_LABELS.map((item) => (
            <SegmentedItem key={item.value} value={item.value}>
              {item.label}
            </SegmentedItem>
          ))}
        </Segmented>
      </form>

      <div className="mt-4">
        {q.trim().length === 0 ? (
          <EmptyState title="输入关键词开始搜索" />
        ) : null}

        {search.isPending && q.trim().length > 0 ? (
          <div className="space-y-2">
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-16 w-full" />
          </div>
        ) : null}

        {search.isError ? (
          <Banner variant="destructive" title="没能完成检索">
            {errorMessage}
          </Banner>
        ) : null}

        {search.isSuccess && results.length === 0 && entries.length === 0 ? (
          <EmptyState title={`没有找到与「${q}」相关的内容`} />
        ) : null}

        {entries.length > 0 ? (
          <div className="mb-4">
            <p className="mb-2 font-mono text-2xs uppercase tracking-widest text-subtle-foreground">
              条目
            </p>
            <ListCard>
              {entries.map((item) => (
                <EntryRow key={item.id} item={item} />
              ))}
            </ListCard>
          </div>
        ) : null}

        {results.length > 0 ? (
          <>
            <p className="mb-2 font-mono text-2xs uppercase tracking-widest text-subtle-foreground">
              {results.length} 条结果
            </p>
            <ListCard>
              {results.map((item) => (
                <ResultRow key={item.id} item={item} />
              ))}
            </ListCard>
            <InfiniteScroll
              loading={search.isFetchingNextPage}
              done={!hasMore}
              onLoadMore={() => {
                if (hasMore && !search.isFetchingNextPage) void search.fetchNextPage();
              }}
            >
              没有更多结果了
            </InfiniteScroll>
          </>
        ) : null}
      </div>
    </div>
  );
}
