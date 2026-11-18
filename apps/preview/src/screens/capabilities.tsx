import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Progress,
  Separator,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@flygeon/design-system";
import {
  BookOpen,
  Boxes,
  Brain,
  CircleCheckBig,
  Compass,
  Database,
  FileText,
  Gauge,
  GitBranch,
  KeyRound,
  Layers,
  MessageSquareText,
  Search,
  ShieldCheck,
  Sparkles,
  Telescope,
  Users,
  Zap,
} from "lucide-react";

interface Capability {
  id: string;
  code: string;
  title: string;
  detail: string;
  icon: React.ReactNode;
  status: "planned" | "core" | "later";
  notes: string[];
}

const CAPABILITIES: Capability[] = [
  {
    id: "thread",
    code: "C-01",
    title: "主题与回复的完整生命周期",
    detail: "主题、回复、引用、楼中楼、最佳答案、锁定、置顶、合并、拆分。",
    icon: <MessageSquareText />,
    status: "core",
    notes: ["楼层号稳定且不随删除重排", "合并主题时保留原楼层引用", "最佳答案可撤销并留痕"],
  },
  {
    id: "identity",
    code: "C-02",
    title: "身份、角色与信任等级",
    detail: "账号、角色（成员/资深/维护者/管理员）、信任等级与权限矩阵。",
    icon: <Users />,
    status: "core",
    notes: ["权限判定集中在服务端，前端只做呈现", "信任等级按行为累积而非人工授予", "支持按板块覆写角色权限"],
  },
  {
    id: "search",
    code: "C-03",
    title: "检索：全文、标签、成员维度",
    detail: "Postgres tsvector + pg_trgm；标题加权、正文次之、标签再次。",
    icon: <Search />,
    status: "core",
    notes: ["中文用 jieba 分词后写入 tsvector", "搜索结果高亮片段由服务端生成", "支持「仅未读」「仅精华」这类筛选"],
  },
  {
    id: "notify",
    code: "C-04",
    title: "通知与订阅",
    detail: "被回复、被提及、主题有新回复、被授予徽章，四类事件统一进收件箱。",
    icon: <Zap />,
    status: "core",
    notes: ["已读状态按 (用户, 事件) 粒度存", "支持按主题静音而不是全局关通知", "邮件摘要按天聚合，实时只发站内信"],
  },
  {
    id: "moderation",
    code: "C-05",
    title: "审核与治理",
    detail: "举报队列、内容隐藏、用户禁言、操作日志、申诉入口。",
    icon: <ShieldCheck />,
    status: "core",
    notes: ["所有治理动作写不可篡改的审计日志", "隐藏内容保留原文供复审", "举报的处置结果回告举报人"],
  },
  {
    id: "wiki",
    code: "C-06",
    title: "知识沉淀：从帖子到条目",
    detail: "把高价值主题提升为「条目」，可协作编辑，保留修订历史。",
    icon: <BookOpen />,
    status: "planned",
    notes: ["帖子与条目是两种内容，不做隐式转换", "条目支持 [[双链]] 与反向索引", "修订历史可逐版对比"],
  },
  {
    id: "editor",
    code: "C-07",
    title: "编辑器与内容安全",
    detail: "RichTextEditor 承载写作；服务端统一 sanitize；代码块高亮在服务端完成。",
    icon: <FileText />,
    status: "core",
    notes: ["客户端不做 sanitize 的可信边界", "粘贴 HTML 一律降级为纯文本后重新排版", "图片走独立上传通道，不内联 base64"],
  },
  {
    id: "realtime",
    code: "C-08",
    title: "在线状态与实时更新",
    detail: "帖子页的新回复提示、在线人数、正在输入。",
    icon: <Gauge />,
    status: "later",
    notes: ["先做轮询，实时通道作为第二阶段", "在线状态不做精确到秒的展示", "所有实时能力都要有降级路径"],
  },
  {
    id: "analytics",
    code: "C-09",
    title: "社区健康度度量",
    detail: "首回复时长、解决率、回访率、沉默主题比例。",
    icon: <Telescope />,
    status: "planned",
    notes: ["指标要能被解释，不做黑箱分数", "按周聚合而不是按天", "对运营可见，不对普通成员展示排名"],
  },
  {
    id: "api",
    code: "C-10",
    title: "对外接口与可嵌入性",
    detail: "只读 REST + RSS；单主题可嵌入到其他站点。",
    icon: <Boxes />,
    status: "later",
    notes: ["读接口无需鉴权，写接口一律 token", "限流按 IP + 账号双维度", "嵌入视图不带任何写操作"],
  },
  {
    id: "import",
    code: "C-11",
    title: "数据导入与导出",
    detail: "从 Discourse / Flarum 迁入；全站导出为可解析格式。",
    icon: <Database />,
    status: "later",
    notes: ["导入必须可重放且幂等", "导入前先跑一遍字段映射校验", "导出保留原始楼层顺序"],
  },
  {
    id: "i18n",
    code: "C-12",
    title: "语言与时区",
    detail: "界面文案与内容分离；时间统一存 UTC，按用户时区渲染。",
    icon: <Layers />,
    status: "planned",
    notes: ["相对时间超过 7 天转为绝对日期", "不做运行时自动翻译", "后台可配置默认语言"],
  },
];

const STATUS_LABEL: Record<Capability["status"], { text: string; variant: "primary" | "success" | "neutral" }> = {
  core: { text: "第一版", variant: "primary" },
  planned: { text: "接下来", variant: "success" },
  later: { text: "之后", variant: "neutral" },
};

function CapabilityCard({ item }: { item: Capability }) {
  const status = STATUS_LABEL[item.status];
  return (
    <Card>
      <CardHeader>
        <div className="flex items-center gap-2">
          <span className="grid size-7 shrink-0 place-items-center rounded-xs bg-surface-muted text-muted-foreground [&_svg]:size-3.5">
            {item.icon}
          </span>
          <span className="font-mono text-2xs tracking-widest text-subtle-foreground">{item.code}</span>
          <span className="ml-auto">
            <Badge variant={status.variant}>{status.text}</Badge>
          </span>
        </div>
        <CardTitle className="mt-1">{item.title}</CardTitle>
      </CardHeader>
      <CardContent>
        <p className="text-xs leading-relaxed text-muted-foreground">{item.detail}</p>
        <Separator className="my-2.5" />
        <ul className="flex flex-col gap-1">
          {item.notes.map((note) => (
            <li key={note} className="flex gap-1.5 text-2xs leading-relaxed text-subtle-foreground">
              <CircleCheckBig aria-hidden className="mt-0.5 size-3 shrink-0 text-success" />
              <span>{note}</span>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

export function CapabilitiesScreen() {
  return (
    <div className="h-full overflow-y-auto">
      <div className="max-w-5xl px-6 py-6">
        <div className="mb-5">
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">能力清单</h1>
        </div>

        <div className="mb-5 grid grid-cols-1 gap-4 sm:grid-cols-3">
          <Card>
            <CardHeader>
              <CardTitle>第一版范围</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="flex items-baseline gap-1.5">
                <span className="font-mono text-xl font-medium text-foreground">6</span>
                <span className="text-2xs text-subtle-foreground">项能力</span>
              </div>
              <Progress value={50} size="sm" aria-label="第一版完成度" className="mt-2" />
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>依赖就绪</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="flex items-baseline gap-1.5">
                <span className="font-mono text-xl font-medium text-foreground">11</span>
                <span className="text-2xs text-subtle-foreground">条规则全绿</span>
              </div>
              <div className="mt-2 flex items-center gap-1.5 text-2xs text-subtle-foreground">
                <span className="size-1.5 rounded-full bg-success" />
                <span>设计系统遵守检测通过</span>
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>设计系统覆盖</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="flex items-baseline gap-1.5">
                <span className="font-mono text-xl font-medium text-foreground">38</span>
                <span className="text-2xs text-subtle-foreground">个组件已就绪</span>
              </div>
              <div className="mt-2 flex items-center gap-1.5 text-2xs text-subtle-foreground">
                <span className="size-1.5 rounded-full bg-warning" />
                <span>缺 4 个：头像 / 分页 / 面包屑 / 反应</span>
              </div>
            </CardContent>
          </Card>
        </div>

        <Tabs defaultValue="all">
          <TabsList>
            <TabsTrigger value="all">全部 12 项</TabsTrigger>
            <TabsTrigger value="core">第一版</TabsTrigger>
            <TabsTrigger value="planned">接下来</TabsTrigger>
            <TabsTrigger value="later">之后</TabsTrigger>
          </TabsList>

          <TabsContent value="all">
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {CAPABILITIES.map((item) => (
                <CapabilityCard key={item.id} item={item} />
              ))}
            </div>
          </TabsContent>

          {(["core", "planned", "later"] as const).map((key) => (
            <TabsContent key={key} value={key}>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {CAPABILITIES.filter((item) => item.status === key).map((item) => (
                  <CapabilityCard key={item.id} item={item} />
                ))}
              </div>
            </TabsContent>
          ))}
        </Tabs>

        <div className="mt-6">
          <Card>
            <CardHeader>
              <div className="flex items-center gap-2">
                <span className="grid size-7 place-items-center rounded-xs bg-primary-subtle text-primary-strong [&_svg]:size-3.5">
                  <Sparkles />
                </span>
                <CardTitle>需要补充的设计系统组件</CardTitle>
              </div>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {[
                  ["Avatar", "现在用 patterns/avatar.tsx 临时拼，建议沉进设计系统", <Users key="a" />],
                  ["Pagination", "列表分页缺统一形态，别让每个页面自己写", <Layers key="p" />],
                  ["Breadcrumb", "详情页导航目前是手拼的 span 序列", <Compass key="b" />],
                  ["Reaction", "点赞/表情反应，落库结构比 UI 更关键", <Gauge key="r" />],
                  ["WikiLink", "[[双链]] 的渲染与悬停预览", <GitBranch key="w" />],
                  ["Mention", "@提及的解析、补全与渲染", <KeyRound key="m" />],
                  ["RelativeTime", "相对时间格式化的单一入口", <Gauge key="t" />],
                  ["InfiniteScroll", "或「加载更早」，二选一，不要两套并存", <Brain key="i" />],
                ].map(([name, reason, icon]) => (
                  <div key={String(name)} className="flex items-start gap-2">
                    <span className="mt-0.5 text-subtle-foreground [&_svg]:size-3.5">{icon as React.ReactNode}</span>
                    <div className="min-w-0">
                      <div className="font-mono text-xs font-medium text-foreground">{String(name)}</div>
                      <div className="text-2xs leading-relaxed text-subtle-foreground">{String(reason)}</div>
                    </div>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button variant="ghost" size="icon-xs" aria-label="查看说明">
                          <CircleCheckBig />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>先进设计系统，再进论坛</TooltipContent>
                    </Tooltip>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
