export interface TopicSeed {
  id: string;
  title: string;
  excerpt: string;
  category: string;
  author: string;
  role: string;
  time: string;
  replies: number;
  views: string;
  likes: number;
  tags: string[];
  status?: "solved" | "pinned" | "featured" | "unread";
  participants: string[];
}

export const topics: TopicSeed[] = [
  {
    id: "4821",
    title: "把表单状态从 Redux 挪回 URL 之后，我们删了 1400 行代码",
    excerpt:
      "迁移只花了两个下午。真正花时间的是说服自己：这个筛选面板里的每一个状态，本来就该是链接的一部分，而不是 store 里的一个字段。",
    category: "工程实践",
    author: "林知远",
    role: "维护者",
    time: "42 分钟前",
    replies: 18,
    views: "1.2k",
    likes: 24,
    tags: ["前端", "状态管理", "重构"],
    status: "solved",
    participants: ["周衍", "陈默", "苏晚"],
  },
  {
    id: "4818",
    title: "Postgres 的 GIN 索引做中文检索，到底值不值",
    excerpt:
      "两千万行数据，jieba 分词写进 tsvector，查询从 900ms 降到 40ms。代价是写入慢了 3 倍，以及每次改分词词典都要重建索引。",
    category: "数据库",
    author: "周衍",
    role: "资深",
    time: "2 小时前",
    replies: 31,
    views: "3.4k",
    likes: 47,
    tags: ["postgres", "检索", "性能"],
    status: "featured",
    participants: ["何岸", "江临", "林知远", "顾南"],
  },
  {
    id: "4815",
    title: "300 行的小工具，替掉了我们两年的脚本仓库",
    excerpt:
      "那堆脚本没有一个写过测试，也没有一个知道自己的输入约定是什么。新工具只做一件事：把参数声明成 schema，其余全部生成。",
    category: "工具链",
    author: "陈默",
    role: "工程师",
    time: "今天 09:14",
    replies: 9,
    views: "880",
    likes: 12,
    tags: ["工具链", "类型系统"],
    status: "unread",
    participants: ["苏晚", "白鹭"],
  },
  {
    id: "4809",
    title: "为什么我把组件的默认样式全部删掉了",
    excerpt:
      "默认样式不是中立的。它悄悄决定了所有下游页面长什么样，然后所有人开始用覆盖来对抗它，最后没人知道某个间距是从哪来的。",
    category: "设计系统",
    author: "苏晚",
    role: "设计工程",
    time: "昨天 21:06",
    replies: 42,
    views: "5.1k",
    likes: 96,
    tags: ["设计系统", "css", "组件"],
    status: "featured",
    participants: ["林知远", "陈默", "周衍"],
  },
  {
    id: "4802",
    title: "线上事故复盘：一次没有回滚的迁移",
    excerpt:
      "迁移脚本跑完了，回滚脚本没测过。凌晨两点我们决定往前修，而不是往回退。这是那 97 分钟里做出的每一个判断。",
    category: "工程实践",
    author: "何岸",
    role: "SRE",
    time: "昨天 14:30",
    replies: 56,
    views: "7.8k",
    likes: 134,
    tags: ["复盘", "迁移", "运维"],
    status: "pinned",
    participants: ["江临", "顾南", "林知远", "白鹭"],
  },
  {
    id: "4796",
    title: "React 19 的 useOptimistic 在真实项目里的三个坑",
    excerpt:
      "它在过渡期间才有意义，在事件处理里直接调用不会报错但也不会生效；回滚粒度是整个过渡，不是单个操作；以及它和表单 action 的时序关系。",
    category: "前端",
    author: "江临",
    role: "工程师",
    time: "11 月 12 日",
    replies: 23,
    views: "2.6k",
    likes: 38,
    tags: ["react", "前端", "并发"],
    status: "unread",
    participants: ["周衍", "苏晚"],
  },
  {
    id: "4788",
    title: "自建搜索还是用 Algolia：三年之后算这笔账",
    excerpt:
      "第一年省钱，第二年省事，第三年开始为当初省下的那些事付费。把三年的运维工时、索引成本和查询延迟摊开来看。",
    category: "架构",
    author: "顾南",
    role: "架构",
    time: "11 月 11 日",
    replies: 17,
    views: "1.9k",
    likes: 29,
    tags: ["架构", "检索", "成本"],
    participants: ["周衍", "何岸"],
  },
  {
    id: "4771",
    title: "写给新同事的代码评审清单",
    excerpt:
      "不是规范，是清单。评审时先看这个改动改变了什么行为，再看它有没有在别处留下同样的问题。",
    category: "团队",
    author: "白鹭",
    role: "工程师",
    time: "11 月 09 日",
    replies: 64,
    views: "9.2k",
    likes: 158,
    tags: ["团队", "评审"],
    participants: ["陈默", "苏晚", "林知远"],
  },
];

export const hotTopics: string[] = [
  "迁移到 Postgres 17 之后我们踩到的五个坑",
  "把设计 token 从 Figma 同步进代码的三条路",
  "为什么你的 loading 状态永远少一个",
  "一个小团队如何做容量规划",
  "关于「重构」这件事的两种误解",
];

export interface MemberSeed {
  name: string;
  handle: string;
  role: string;
  points: string;
}

export const members: MemberSeed[] = [
  { name: "林知远", handle: "linzhiyuan", role: "维护者", points: "12.4k" },
  { name: "周衍", handle: "zhouyan", role: "资深", points: "9.8k" },
  { name: "苏晚", handle: "suwan", role: "设计工程", points: "8.1k" },
  { name: "陈默", handle: "chenmo", role: "工程师", points: "6.7k" },
  { name: "何岸", handle: "hean", role: "SRE", points: "6.2k" },
  { name: "江临", handle: "jianglin", role: "工程师", points: "5.4k" },
  { name: "顾南", handle: "gunan", role: "架构", points: "4.9k" },
  { name: "白鹭", handle: "bailu", role: "工程师", points: "4.1k" },
];

export const tags: { name: string; count: string }[] = [
  { name: "前端", count: "318" },
  { name: "postgres", count: "204" },
  { name: "设计系统", count: "176" },
  { name: "性能", count: "142" },
  { name: "复盘", count: "96" },
  { name: "类型系统", count: "88" },
];

export const stats: { label: string; value: string }[] = [
  { label: "主题", value: "4 821" },
  { label: "回复", value: "37 402" },
  { label: "成员", value: "1 286" },
  { label: "今日", value: "63" },
];

export interface ReplySeed {
  author: string;
  role: string;
  floor: string;
  time: string;
  body: string;
  quote?: string;
  likes: number;
  best?: boolean;
}

export const replies: ReplySeed[] = [
  {
    author: "周衍",
    role: "资深",
    floor: "2 楼",
    time: "38 分钟前",
    quote: "真正花时间的是说服自己：这个筛选面板里的每一个状态，本来就该是链接的一部分。",
    body: "这句话是整件事的关键。我们做同样迁移的时候，卡住的不是技术，是「搜索框里的半成品输入算不算状态」这种问题。最后的结论是不算——它没有到达服务端，就不该有地址。",
    likes: 14,
  },
  {
    author: "陈默",
    role: "工程师",
    floor: "3 楼",
    time: "31 分钟前",
    body: "有个细节想问：分页参数你们是怎么处理的？用 cursor 的话 URL 会变得很难看，用 offset 又会在大偏移量上退化。",
    likes: 6,
  },
  {
    author: "林知远",
    role: "维护者",
    floor: "4 楼",
    time: "26 分钟前",
    quote: "分页参数你们是怎么处理的？",
    body: "cursor。URL 里存的是 Base64，肉眼不可读但稳定。可读性让位给正确性——offset 在有人同时发帖时会跳页，这个 bug 我们修过三次。",
    likes: 21,
    best: true,
  },
];

export const railStats = stats;
