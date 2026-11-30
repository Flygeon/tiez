import { Avatar, Badge, Skeleton } from "@flygeon/design-system";
import { useActiveMembers, usePopularTags, useSiteStats } from "@/features/home/rail";
import { RailSection } from "@/shell/shell";

/** 首页右栏三块各自取数、各自加载：任何一块慢或失败都不该拖住主列 */

/** 大数字用等宽：位数变化不跳动，2 位和 4 位在视觉上占同样的槽。 */
function StatValue({ label, value }: { label: string; value: number }) {
  return (
    <div>
      <div className="font-mono text-lg font-medium tracking-tight text-foreground">
        {value.toLocaleString("zh-CN")}
      </div>
      <div className="text-2xs text-subtle-foreground">{label}</div>
    </div>
  );
}

function StatsSection() {
  const stats = useSiteStats();

  return (
    <RailSection label="社区状态">
      {stats.isPending ? <Skeleton className="h-12 w-full" /> : null}
      {stats.isError ? (
        <p className="text-2xs text-subtle-foreground">暂时读不到社区数据</p>
      ) : null}
      {stats.data ? (
        <div className="grid grid-cols-3 gap-x-3">
          <StatValue label="主题" value={stats.data.threads} />
          <StatValue label="回复" value={stats.data.posts} />
          <StatValue label="成员" value={stats.data.members} />
        </div>
      ) : null}
    </RailSection>
  );
}

function MembersSection() {
  const members = useActiveMembers(6);

  return (
    <RailSection label="活跃成员">
      {members.isPending ? (
        <div className="space-y-2">
          <Skeleton className="h-8 w-full" />
          <Skeleton className="h-8 w-full" />
        </div>
      ) : null}
      {members.isError ? (
        <p className="text-2xs text-subtle-foreground">暂时读不到成员</p>
      ) : null}
      {members.data && members.data.length === 0 ? (
        <p className="text-2xs text-subtle-foreground">近 30 天还没有人发言</p>
      ) : null}
      {members.data && members.data.length > 0 ? (
        <ul className="flex flex-col gap-2">
          {members.data.map((member) => (
            <li key={member.handle}>
              {/* Avatar 是 span 不是交互元素，套在 <a> 里不会和链接抢键盘焦点 */}
              <a
                href={`/u/${member.handle}`}
                className="flex items-center gap-2 rounded-sm hover:bg-surface-muted"
              >
                <Avatar
                  name={member.displayName}
                  src={member.avatarUrl ?? undefined}
                  size="sm"
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs font-medium text-foreground">
                    {member.displayName}
                  </span>
                  <span className="block truncate font-mono text-2xs text-subtle-foreground">
                    @{member.handle}
                  </span>
                </span>
                {/* 数字必须带单位，否则会被读成评分或等级 */}
                <span className="shrink-0 font-mono text-2xs text-subtle-foreground">
                  {member.postCount} 条
                </span>
              </a>
            </li>
          ))}
        </ul>
      ) : null}
    </RailSection>
  );
}

function TagsSection() {
  const tags = usePopularTags(12);

  return (
    <RailSection label="热门标签">
      {tags.isPending ? (
        <div className="flex flex-wrap gap-1.5">
          <Skeleton className="h-4 w-12" />
          <Skeleton className="h-4 w-16" />
          <Skeleton className="h-4 w-10" />
        </div>
      ) : null}
      {tags.isError ? (
        <p className="text-2xs text-subtle-foreground">暂时读不到标签</p>
      ) : null}
      {tags.data && tags.data.length === 0 ? (
        <p className="text-2xs text-subtle-foreground">还没有标签</p>
      ) : null}
      {tags.data && tags.data.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {tags.data.map((tag) => (
            <a key={tag.slug} href={`/tags/${tag.slug}`}>
              <Badge variant="neutral" size="md">
                #{tag.name}
                <span className="font-mono text-subtle-foreground">{tag.threadCount}</span>
              </Badge>
            </a>
          ))}
        </div>
      ) : null}
    </RailSection>
  );
}

export function HomeRail() {
  return (
    <div className="flex flex-col gap-5">
      <StatsSection />
      <MembersSection />
      <TagsSection />
    </div>
  );
}
