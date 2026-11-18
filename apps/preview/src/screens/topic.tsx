import {
  Avatar,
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
  CardHeader,
  CardTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Tabs,
  TabsList,
  TabsTrigger,
  Textarea,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@flygeon/design-system";
import {
  Bookmark,
  CheckCircle2,
  CornerDownRight,
  Ellipsis,
  Eye,
  Flag,
  MessageSquare,
  Quote,
  Share2,
  ThumbsUp,
  Clock,
} from "lucide-react";
import { replies, stats, tags } from "../data";
import { RailSection, StatGrid } from "../shell";

export function TopicRail() {
  return (
    <div className="h-full overflow-y-auto">
      <RailSection label="主题信息">
        <dl className="flex flex-col gap-2 text-xs">
          {[
            ["创建", "今天 08:12"],
            ["最后回复", "26 分钟前"],
            ["回复", "18 条"],
            ["浏览", "1.2k"],
            ["参与者", "4 人"],
          ].map(([label, value]) => (
            <div key={label} className="flex items-center justify-between gap-3">
              <dt className="text-subtle-foreground">{label}</dt>
              <dd className="font-mono text-foreground">{value}</dd>
            </div>
          ))}
        </dl>
      </RailSection>

      <RailSection label="相关主题">
        <ul className="flex flex-col gap-2.5">
          {[
            "把搜索状态放进 URL 的三种做法",
            "为什么我们用回了服务端渲染",
            "一次没有回滚的迁移",
          ].map((title) => (
            <li key={title}>
              <a href="#topic" className="text-xs leading-snug text-foreground hover:text-primary-strong">
                {title}
              </a>
            </li>
          ))}
        </ul>
      </RailSection>

      <RailSection label="社区状态">
        <StatGrid items={stats} />
      </RailSection>

      <RailSection label="热门标签">
        <div className="flex flex-wrap gap-1.5">
          {tags.slice(0, 4).map((tag) => (
            <Badge key={tag.name} variant="neutral">
              #{tag.name}
            </Badge>
          ))}
        </div>
      </RailSection>
    </div>
  );
}

export function TopicScreen() {
  return (
    <div className="flex h-full">
      <div className="min-w-0 flex-1 overflow-y-auto">
        <div className="max-w-3xl px-6 py-6">
          <Breadcrumb className="mb-4">
            <BreadcrumbList className="text-2xs text-subtle-foreground">
              <BreadcrumbItem>
                <BreadcrumbLink href="#home">全部主题</BreadcrumbLink>
              </BreadcrumbItem>
              <BreadcrumbSeparator />
              <BreadcrumbItem>
                <BreadcrumbLink href="#home">工程实践</BreadcrumbLink>
              </BreadcrumbItem>
              <BreadcrumbSeparator />
              <BreadcrumbItem>
                <BreadcrumbPage className="truncate font-mono text-muted-foreground">
                  主题 4821
                </BreadcrumbPage>
              </BreadcrumbItem>
            </BreadcrumbList>
          </Breadcrumb>

          {/* 主题头 */}
          <header className="mb-5">
            <div className="mb-2 flex flex-wrap items-center gap-1.5">
              <Badge variant="success" dot>
                已解决
              </Badge>
              <span className="font-mono text-2xs uppercase tracking-wider text-subtle-foreground">
                工程实践
              </span>
              <span className="text-2xs text-subtle-foreground">· 今天 08:12 发布</span>
            </div>

            <h1 className="text-2xl font-semibold leading-tight tracking-tight text-foreground">
              把表单状态从 Redux 挪回 URL 之后，我们删了 1400 行代码
            </h1>

            <div className="mt-3 flex items-center gap-2">
              <Avatar name="林知远" size="md" tone="primary" />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span className="text-xs font-medium text-foreground">林知远</span>
                  <Badge variant="primary">维护者</Badge>
                </div>
                <div className="font-mono text-2xs text-subtle-foreground">@linzhiyuan · 12.4k</div>
              </div>
              <div className="flex items-center gap-1">
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button variant="ghost" size="icon-sm" aria-label="收藏">
                      <Bookmark />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>收藏</TooltipContent>
                </Tooltip>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button variant="ghost" size="icon-sm" aria-label="分享">
                      <Share2 />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>分享</TooltipContent>
                </Tooltip>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" size="icon-sm" aria-label="更多操作">
                      <Ellipsis />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem>
                      <Flag />
                      举报
                    </DropdownMenuItem>
                    <DropdownMenuItem>
                      <Clock />
                      稍后阅读
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem>复制链接</DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            </div>
          </header>

          {/* 正文 */}
          <div className="rounded-card border border-card-border bg-card">
            <div className="px-5 py-5">
              <p className="font-serif text-sm leading-relaxed text-foreground">
                迁移只花了两个下午。真正花时间的是说服自己：这个筛选面板里的每一个状态，本来就该是链接的一部分，而不是 store 里的一个字段。
              </p>
              <p className="mt-3 font-serif text-sm leading-relaxed text-muted-foreground">
                我们原来的做法是把七个筛选维度全部塞进一个 <code className="rounded-xs bg-code-bg px-1 py-0.5 font-mono text-2xs text-foreground">filters</code> 对象，然后靠同步逻辑保证它和 URL 一致。这个同步逻辑本身就是 bug 的产地——它需要在两个方向上都正确，而两个方向上都写对，比只写一个方向难一倍。
              </p>
              <p className="mt-3 font-serif text-sm leading-relaxed text-muted-foreground">
                现在的做法是：URL 是唯一真相。任何筛选变化都是一次导航，任何导航都会重新读一遍 URL。删掉的 1400 行里，有 900 行是同步代码，500 行是那些「为了应对同步失败」而写的兜底。
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 border-t border-border px-5 py-3">
              {["前端", "状态管理", "重构"].map((tag) => (
                <Badge key={tag} variant="neutral">
                  #{tag}
                </Badge>
              ))}
              <span className="ml-auto flex items-center gap-1">
                <Button variant="ghost" size="xs">
                  <ThumbsUp />
                  24
                </Button>
                <span className="flex items-center gap-1 px-1 text-2xs text-subtle-foreground">
                  <Eye aria-hidden className="size-3" />
                  1.2k
                </span>
                <span className="flex items-center gap-1 px-1 text-2xs text-subtle-foreground">
                  <MessageSquare aria-hidden className="size-3" />
                  18
                </span>
              </span>
            </div>
          </div>

          {/* 最佳答案 */}
          <Banner
            className="mt-4"
            variant="success"
            icon={<CheckCircle2 />}
            title="已标记最佳答案"
            action={
              <Button variant="ghost" size="xs">
                跳到 4 楼
              </Button>
            }
          />

          {/* 回复区 */}
          <div className="mt-6">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-foreground">
                18 条回复
              </h2>
              <Tabs value="oldest">
                <TabsList>
                  <TabsTrigger value="oldest">最早</TabsTrigger>
                  <TabsTrigger value="newest">最新</TabsTrigger>
                  <TabsTrigger value="best">最佳</TabsTrigger>
                </TabsList>
              </Tabs>
            </div>

            <div className="flex flex-col gap-3">
              {replies.map((reply) => (
                <article
                  key={reply.floor}
                  className={
                    reply.best
                      ? "rounded-card border border-success bg-success-subtle"
                      : "rounded-card border border-card-border bg-card"
                  }
                >
                  <div className="flex items-start gap-3 px-4 py-4">
                    <Avatar name={reply.author} size="sm" tone={reply.best ? "success" : "neutral"} />
                    <div className="min-w-0 flex-1">
                      <div className="mb-1.5 flex items-center gap-1.5">
                        <span className="text-xs font-medium text-foreground">{reply.author}</span>
                        <span className="text-2xs text-subtle-foreground">{reply.role}</span>
                        <span aria-hidden className="size-0.5 rounded-full bg-border-strong" />
                        <span className="text-2xs text-subtle-foreground">{reply.floor}</span>
                        <span className="text-2xs text-subtle-foreground">{reply.time}</span>
                        {reply.best ? (
                          <Badge variant="success" dot>
                            最佳答案
                          </Badge>
                        ) : null}
                      </div>

                      {reply.quote ? (
                        <blockquote className="mb-2 flex gap-2 border-l-2 border-border-strong pl-2.5">
                          <Quote aria-hidden className="mt-0.5 size-3 shrink-0 text-subtle-foreground" />
                          <p className="font-serif text-2xs leading-relaxed text-subtle-foreground">
                            {reply.quote}
                          </p>
                        </blockquote>
                      ) : null}

                      <p className="font-serif text-sm leading-relaxed text-muted-foreground">{reply.body}</p>

                      <div className="mt-2 flex items-center gap-1">
                        <Button variant="ghost" size="xs">
                          <ThumbsUp />
                          {reply.likes}
                        </Button>
                        <Button variant="ghost" size="xs">
                          <CornerDownRight />
                          回复
                        </Button>
                        <Button variant="ghost" size="icon-xs" aria-label="更多">
                          <Ellipsis />
                        </Button>
                      </div>
                    </div>
                  </div>
                </article>
              ))}
            </div>

            {/* 回复输入 */}
            <Card className="mt-4">
              <CardHeader>
                <CardTitle>写下你的回复</CardTitle>
              </CardHeader>
              <CardContent>
                <Textarea rows={4} placeholder="支持 Markdown，⌘↵ 发送" aria-label="回复内容" />
                <div className="mt-2 flex items-center justify-between">
                  <span className="text-2xs text-subtle-foreground">加入 1 个引用 · 3 个标签</span>
                  <div className="flex items-center gap-2">
                    <Button variant="ghost" size="sm">
                      预览
                    </Button>
                    <Button variant="primary" size="sm">
                      发布回复
                    </Button>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>
        </div>
      </div>
    </div>
  );
}
