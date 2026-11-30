import { useState } from "react";
import {
  Avatar,
  Banner,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  EmptyState,
  Segmented,
  SegmentedItem,
  Skeleton,
} from "@flygeon/design-system";
import { useLeaderboard } from "@/features/community/queries";
import type { LeaderboardEntry, LeaderboardRange } from "@/lib/types";

function Board({ title, unit, entries }: { title: string; unit: string; entries: LeaderboardEntry[] }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
      </CardHeader>
      <CardContent className="px-2">
        {entries.length === 0 ? (
          <EmptyState title="暂无数据" />
        ) : (
          <ol className="fds-stagger flex flex-col">
            {entries.map((entry, index) => (
              <li key={entry.handle}>
                <a
                  href={`/u/${entry.handle}`}
                  className="flex items-center gap-3 rounded-md px-2 py-2 transition-colors hover:bg-card-hover"
                >
                  <span
                    className={
                      "w-6 text-center font-mono text-sm font-semibold tabular-nums " +
                      (index < 3 ? "text-primary-strong" : "text-subtle-foreground")
                    }
                  >
                    {index + 1}
                  </span>
                  <Avatar name={entry.displayName} src={entry.avatarUrl ?? undefined} size="sm" tone="neutral" />
                  <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">
                    {entry.displayName}
                  </span>
                  <span className="font-mono text-sm tabular-nums text-muted-foreground">
                    {entry.value} {unit}
                  </span>
                </a>
              </li>
            ))}
          </ol>
        )}
      </CardContent>
    </Card>
  );
}

export function LeaderboardScreen() {
  const [range, setRange] = useState<LeaderboardRange>("week");
  const query = useLeaderboard(range);

  return (
    <div className="px-4 md:px-6 py-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">排行榜</h1>
        <Segmented value={range} onValueChange={(next) => setRange(next as LeaderboardRange)}>
          <SegmentedItem value="week">本周</SegmentedItem>
          <SegmentedItem value="month">本月</SegmentedItem>
          <SegmentedItem value="all">总榜</SegmentedItem>
        </Segmented>
      </div>
      {query.isError ? <Banner variant="destructive" title="没能加载排行榜" className="mt-4" /> : null}
      {query.isPending ? (
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <Skeleton className="h-96 w-full" />
          <Skeleton className="h-96 w-full" />
        </div>
      ) : null}
      {query.data ? (
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <Board title="发帖" unit="帖" entries={query.data.posts} />
          <Board title="获赞" unit="赞" entries={query.data.likes} />
        </div>
      ) : null}
    </div>
  );
}
