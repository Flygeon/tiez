import {
  ArticleCard,
  Avatar,
  AvatarStack,
  Badge,
  Banner,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
  EmptyState,
  Progress,
  Segmented,
  SegmentedItem,
  Separator,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@flygeon/design-system";
import {
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  Clock,
  Ellipsis,
  Eye,
  Flame,
  MessageSquare,
  Pin,
  Rss,
  Sparkles,
  TrendingUp,
} from "lucide-react";
import { useState } from "react";
import { hotTopics, members, stats, tags, topics } from "../data";
import type { TopicSeed } from "../data";
import { RailSection, StatGrid } from "../shell";

function StatusBadge({ status }: { status?: TopicSeed["status"] }) {
  if (status === "solved") {
    return (
      <Badge variant="success" dot>
        已解决
      </Badge>
    );
  }
  if (status === "featured") {
    return <Badge variant="primary">精华</Badge>;
  }
  if (status === "pinned") {
    return <Badge variant="warning">置顶</Badge>;
  }
  return null;
}

function TopicRow({ topic, compact }: { topic: TopicSeed; compact: boolean }) {
  return (
    <article className={compact ? "px-5 py-3" : "px-5 py-4"}>
      <div className="flex items-start gap-3">
        <Avatar
          name={topic.author}
          size={compact ? "xs" : "sm"}
          tone={topic.status === "featured" ? "primary" : "neutral"}
        />
        <div className="min-w-0 flex-1">
          <div className="mb-1 flex flex-wrap items-center gap-1.5">
            {topic.status === "pinned" ? (
              <Pin aria-hidden className="size-3 shrink-0 text-warning" />
            ) : null}
            <StatusBadge status={topic.status} />
            <span className="font-mono text-2xs uppercase tracking-wider text-subtle-foreground">
              {topic.category}
            </span>
            <span aria-hidden className="size-0.5 rounded-full bg-border-strong" />
            <span className="text-2xs text-subtle-foreground">{topic.time}</span>
          </div>

          <h3 className="text-base font-semibold leading-snug tracking-tight text-foreground">
            <a href="#topic" className="hover:text-primary-strong">
              {topic.title}
            </a>
          </h3>

          {compact ? null : (
            <p className="mt-1 line-clamp-2 font-serif text-sm leading-relaxed text-muted-foreground">
              {topic.excerpt}
            </p>
          )}

          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <span className="text-2xs text-muted-foreground">
              <span className="font-medium text-foreground">{topic.author}</span>
              <span className="ml-1 text-subtle-foreground">{topic.role}</span>
            </span>
            {topic.tags.slice(0, compact ? 1 : 3).map((tag) => (
              <span key={tag} className="font-mono text-2xs text-subtle-foreground">
                #{tag}
              </span>
            ))}
            <span className="ml-auto flex items-center gap-3 text-2xs text-subtle-foreground">
              <span className="flex items-center gap-1">
                <MessageSquare aria-hidden className="size-3" />
                {topic.replies}
              </span>
              <span className="flex items-center gap-1">
                <Eye aria-hidden className="size-3" />
                {topic.views}
              </span>
              <AvatarStack max={3}>
                {topic.participants.map((name) => (
                  <Avatar key={name} name={name} size="2xs" />
                ))}
              </AvatarStack>
            </span>
          </div>
        </div>
      </div>
    </article>
  );
}

export function HomeRail() {
  return (
    <div className="h-full overflow-y-auto">
      <RailSection label="社区状态">
        <StatGrid items={stats} />
        <div className="mt-3 flex items-center gap-1.5 text-2xs text-subtle-foreground">
          <span className="size-1.5 rounded-full bg-success" />
          <span>过去 24 小时新增 63 个主题</span>
        </div>
      </RailSection>

      <RailSection label="正在发生">
        <ol className="flex flex-col gap-2.5">
          {hotTopics.map((title, index) => (
            <li key={title} className="flex gap-2">
              <span className="w-3 shrink-0 font-mono text-2xs text-subtle-foreground">{index + 1}</span>
              <a href="#topic" className="text-xs leading-snug text-foreground hover:text-primary-strong">
                {title}
              </a>
            </li>
          ))}
        </ol>
      </RailSection>

      <RailSection label="活跃成员">
        <ul className="flex flex-col gap-2">
          {members.slice(0, 5).map((member) => (
            <li key={member.handle} className="flex items-center gap-2">
              <Avatar name={member.name} size="sm" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-xs font-medium text-foreground">{member.name}</span>
                <span className="block truncate font-mono text-2xs text-subtle-foreground">
                  @{member.handle}
                </span>
              </span>
              <span className="font-mono text-2xs text-subtle-foreground">{member.points}</span>
            </li>
          ))}
        </ul>
      </RailSection>

      <RailSection label="热门标签">
        <div className="flex flex-wrap gap-1.5">
          {tags.map((tag) => (
            <Badge key={tag.name} variant="neutral">
              #{tag.name}
              <span className="font-mono text-subtle-foreground">{tag.count}</span>
            </Badge>
          ))}
        </div>
      </RailSection>
    </div>
  );
}

export function HomeScreen() {
  const [density, setDensity] = useState("comfortable");
  const compact = density === "compact";

  return (
    <div className="h-full overflow-y-auto">
      <div className="max-w-5xl px-6 py-6">
        {/* 页面标题 */}
        <div className="mb-5 flex items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-foreground">全部主题</h1>
          </div>
          <div className="flex items-center gap-2">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="sm">
                  <TrendingUp />
                  最新回复
                  <ChevronDown />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuLabel>排序</DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem>
                  最新回复
                  <DropdownMenuShortcut>1</DropdownMenuShortcut>
                </DropdownMenuItem>
                <DropdownMenuItem>
                  最新发布
                  <DropdownMenuShortcut>2</DropdownMenuShortcut>
                </DropdownMenuItem>
                <DropdownMenuItem>
                  最多回复
                  <DropdownMenuShortcut>3</DropdownMenuShortcut>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem>只看未读</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>

            <Segmented value={density} onValueChange={setDensity} aria-label="列表密度">
              <SegmentedItem value="comfortable">舒适</SegmentedItem>
              <SegmentedItem value="compact">紧凑</SegmentedItem>
            </Segmented>
          </div>
        </div>

        <Banner
          variant="info"
          icon={<Sparkles />}
          title="本周话题：你最后一次删掉自己写的代码是什么时候"
          action={
            <Button variant="ghost" size="xs">
              参与
              <ArrowUpRight />
            </Button>
          }
        />

        <div className="mt-5">
          <Tabs defaultValue="latest">
            <TabsList>
              <TabsTrigger value="latest">
                <Flame />
                最新
              </TabsTrigger>
              <TabsTrigger value="top">本周精华</TabsTrigger>
              <TabsTrigger value="unanswered">待解决</TabsTrigger>
              <TabsTrigger value="following">我参与的</TabsTrigger>
            </TabsList>

            <TabsContent value="latest">
              <div className="overflow-hidden rounded-card border border-card-border bg-card">
                {topics.map((topic, index) => (
                  <div key={topic.id}>
                    {index > 0 ? <Separator /> : null}
                    <TopicRow topic={topic} compact={compact} />
                  </div>
                ))}
              </div>
              <div className="mt-4 flex items-center justify-between">
                <span className="text-2xs text-subtle-foreground">显示 8 / 4 821 个主题</span>
                <Button variant="outline" size="sm">
                  加载更早的主题
                </Button>
              </div>
            </TabsContent>

            <TabsContent value="top">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                {topics.slice(0, 4).map((topic, index) => (
                  <ArticleCard
                    key={topic.id}
                    title={topic.title}
                    excerpt={topic.excerpt}
                    category={topic.category}
                    author={topic.author}
                    date={topic.time}
                    readingTime={`${topic.replies} 条回复`}
                    feature={index === 0}
                    href="#topic"
                  />
                ))}
              </div>
            </TabsContent>

            <TabsContent value="unanswered">
              <EmptyState
                icon={<CheckCircle2 />}
                title="没有待解决的主题"
                action={
                  <Button variant="outline" size="sm">
                    去看最新主题
                  </Button>
                }
              />
            </TabsContent>

            <TabsContent value="following">
              <EmptyState icon={<Clock />} title="你还没有参与过任何主题" />
            </TabsContent>
          </Tabs>
        </div>

        <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
          <Card>
            <CardHeader>
              <CardTitle>本周活跃度</CardTitle>
            </CardHeader>
            <CardContent>
              <Progress value={68} size="sm" aria-label="本周目标完成度" />
              <div className="mt-2 flex items-center justify-between text-2xs text-subtle-foreground">
                <span>68%</span>
                <span className="flex items-center gap-1">
                  <Rss aria-hidden className="size-3" />
                  目标：120 个回复
                </span>
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>待处理举报</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="flex items-baseline gap-2">
                <span className="font-mono text-xl font-medium text-foreground">2</span>
                <span className="text-2xs text-subtle-foreground">条待审</span>
              </div>
              <Button variant="link" size="xs" className="mt-2 px-0">
                打开队列
                <ArrowUpRight />
              </Button>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>更多操作</CardTitle>
            </CardHeader>
            <CardContent>
              <Button variant="ghost" size="icon-xs" aria-label="更多">
                <Ellipsis />
              </Button>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
