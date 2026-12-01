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
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
  Toggle,
} from "@flygeon/design-system";
import { useLocation } from "preact-iso";
import { Search } from "lucide-react";
import { ApiError } from "@/lib/api";
import { flattenSearch, useSearch } from "@/features/search/search-queries";
import { useBoards } from "@/features/threads/queries";
import type { SearchResultItem, SearchSort } from "@/lib/types";

/** 查询词放 URL 的 ?q= 以便分享刷新后退；高亮片段由服务端转义渲染，前端再净化会弄坏 <mark> */

export interface SearchScreenProps {
  query?: Record<string, string>;
}

const SORT_LABELS: Array<{ value: SearchSort; label: string }> = [
  { value: "relevance", label: "相关度" },
  { value: "newest", label: "最新" },
];

function ResultRow({ item }: { item: SearchResultItem }) {
  return (
    <a href={`/t/${item.number}`} className="block px-4 py-3 transition-colors hover:bg-card-hover">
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
        <span className="font-mono text-2xs text-subtle-foreground">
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
  // 查询串既在 props 也在 location.query：两个都取，路由挂载与测试单独渲染都能用
  const initialQ = routeQuery?.q ?? locationQuery?.q ?? "";

  const [draft, setDraft] = useState(initialQ);
  const [q, setQ] = useState(initialQ);
  const [sort, setSort] = useState<SearchSort>("relevance");
  const [scope, setScope] = useState<"all" | "threads" | "users">("all");

  // URL 变了（比如点了面包屑回到上一页）就同步到输入框，否则输入框里是旧词。
  useEffect(() => {
    setDraft(initialQ);
    setQ(initialQ);
  }, [initialQ]);

  const [board, setBoard] = useState("all");
  const [range, setRange] = useState("any");
  const [authorDraft, setAuthorDraft] = useState("");
  const [author, setAuthor] = useState("");
  const [solvedOnly, setSolvedOnly] = useState(false);
  const boards = useBoards();

  const search = useSearch({
    q,
    sort,
    board: board === "all" ? undefined : board,
    range: range === "any" ? undefined : range,
    author: author || undefined,
    solvedOnly,
  });
  const { results, users, hasMore } = flattenSearch(search.data?.pages);

  // 与 login.tsx 同一个理由：JSX 类型统一走 React，onSubmit 的参数必须是 FormEvent。
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next = draft.trim();
    setQ(next);
    setAuthor(authorDraft.trim().replace(/^@/, ""));
    // 用 replace 不用 push：连续微调关键词不该堆历史，后退该回到进入搜索之前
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
        <Segmented
          value={scope}
          onValueChange={(value) => setScope(value as "all" | "threads" | "users")}
        >
          <SegmentedItem value="all">全部</SegmentedItem>
          <SegmentedItem value="threads">主题</SegmentedItem>
          <SegmentedItem value="users">成员</SegmentedItem>
        </Segmented>
        {/* 筛选：版块、时间、作者、只看已解决；作者随「搜索」一起提交，其余即改即查 */}
        <div className="flex w-full flex-wrap items-center gap-2">
          <Select value={board} onValueChange={setBoard}>
            <SelectTrigger className="w-36" aria-label="版块">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">全部版块</SelectItem>
              {(boards.data ?? []).map((item) => (
                <SelectItem key={item.slug} value={item.slug}>
                  {item.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={range} onValueChange={setRange}>
            <SelectTrigger className="w-32" aria-label="时间">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="any">不限时间</SelectItem>
              <SelectItem value="day">一天内</SelectItem>
              <SelectItem value="week">一周内</SelectItem>
              <SelectItem value="month">一个月内</SelectItem>
              <SelectItem value="year">一年内</SelectItem>
            </SelectContent>
          </Select>
          <Input
            name="author"
            value={authorDraft}
            placeholder="作者 @handle"
            aria-label="作者"
            className="h-9 w-40"
            onInput={(event) => setAuthorDraft((event.target as HTMLInputElement).value)}
          />
          <Toggle variant="outline" size="sm" pressed={solvedOnly} onPressedChange={setSolvedOnly}>
            只看已解决
          </Toggle>
        </div>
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

        {search.isSuccess && results.length === 0 && users.length === 0 ? (
          <EmptyState title={`没有找到与「${q}」相关的内容`} />
        ) : null}

        {(scope === "all" || scope === "users") && users.length > 0 ? (
          <div className="mb-4">
            <p className="mb-2 font-mono text-2xs text-subtle-foreground">
              成员
            </p>
            <ListCard>
              {users.map((item) => (
                <a
                  key={item.handle}
                  href={`/u/${item.handle}`}
                  className="flex items-center justify-between px-4 py-2.5 text-sm transition-colors hover:bg-accent"
                >
                  <span className="font-medium">{item.displayName}</span>
                  <span className="font-mono text-2xs text-subtle-foreground">@{item.handle}</span>
                </a>
              ))}
            </ListCard>
          </div>
        ) : null}

        {(scope === "all" || scope === "threads") && results.length > 0 ? (
          <>
            <p className="mb-2 font-mono text-2xs text-subtle-foreground">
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
