import {
  Badge,
  Banner,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Field,
  FieldError,
  FieldGroup,
  FieldHint,
  FieldLabel,
  Input,
  RichTextEditor,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Separator,
  Switch,
  Textarea,
} from "@flygeon/design-system";
import { Save } from "lucide-react";
import { useState } from "react";
import { tags } from "../data";

const DRAFT = `
<p>上周把筛选面板的状态从 Redux 挪到 URL 之后，删掉了 1400 行。<strong>但这件事的重点不是"删了多少"，而是"哪些状态本来就不该存在"。</strong></p>
<h2>迁走了什么</h2>
<p>我们原来的写法是把七个筛选维度全部塞进一个 <code>filters</code> 对象，然后靠中间件同步它和 URL。这套逻辑本身就是 bug 的产地——它需要在两个方向上同时正确：读 URL 时要还原成对象，写对象时要序列化回 URL。只要有任何一个方向写歪，就会出现"刷新后状态丢了"或者"前进后退不对"。</p>
<h3>判定标准</h3>
<ul>
  <li>能被分享出去的状态，才配进 URL</li>
  <li>只影响单次渲染的状态，留在组件里</li>
  <li>派生值不要存，永远当场算</li>
</ul>
<h2>没迁的部分</h2>
<p>排序方式留在了本地 store：它不影响别人看到的内容，也没必要出现在分享链接里。这块的判断依据是「接收方打开链接时，需不需要看到和我一样的排序」。</p>
`;

export function ComposeScreen() {
  const [draft, setDraft] = useState(true);
  const [notify, setNotify] = useState(true);
  const [solved, setSolved] = useState(false);

  return (
    <div className="h-full overflow-y-auto">
      <div className="max-w-4xl px-6 py-6">
        <div className="mb-5 flex items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-foreground">发新帖</h1>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="sm">
              存草稿
              <Save />
            </Button>
            <Button variant="primary" size="sm">
              发布主题
            </Button>
          </div>
        </div>

        <Banner
          variant="warning"
          title="草稿会每 20 秒自动保存"
          action={
            <Button variant="ghost" size="xs">
              关闭提醒
            </Button>
          }
        />

        <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-3">
          <div className="lg:col-span-2">
            <Card>
              <CardContent className="py-4">
                <FieldGroup>
                  <Field>
                    <FieldLabel htmlFor="title">标题</FieldLabel>
                    <Input id="title" placeholder="一句话说清这个主题在讨论什么" defaultValue="" />
                    <FieldHint>不要在标题里重复分类名</FieldHint>
                  </Field>

                  <Field>
                    <FieldLabel htmlFor="body">正文</FieldLabel>
                    <RichTextEditor
                      placeholder="把完整的上下文写下来：你试过什么，看到了什么，期望是什么"
                      content={DRAFT}
                    />
                    <FieldHint>支持 Markdown 快捷键，拖入图片可直接上传</FieldHint>
                  </Field>

                  <Field>
                    <FieldLabel htmlFor="tags">标签</FieldLabel>
                    <div className="flex flex-wrap items-center gap-1.5 rounded-md border border-border bg-surface-raised px-2 py-2">
                      <Badge variant="primary">前端</Badge>
                      <Badge variant="primary">重构</Badge>
                      <Input
                        id="tags"
                        aria-label="添加标签"
                        placeholder="添加标签…"
                        className="h-auto min-w-0 flex-1 border-0 bg-transparent px-1 py-0 font-mono text-2xs shadow-none"
                      />
                    </div>
                    <FieldHint>最多 5 个。按回车确认，输入已存在的标签会自动补全</FieldHint>
                  </Field>
                </FieldGroup>
              </CardContent>
            </Card>
          </div>

          <div className="flex flex-col gap-4">
            <Card>
              <CardHeader>
                <CardTitle>发布设置</CardTitle>
              </CardHeader>
              <CardContent>
                <FieldGroup>
                  <Field>
                    <FieldLabel htmlFor="category">分类</FieldLabel>
                    <Select defaultValue="eng">
                      <SelectTrigger id="category" aria-label="分类">
                        <SelectValue placeholder="选择分类" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="eng">工程实践</SelectItem>
                        <SelectItem value="db">数据库</SelectItem>
                        <SelectItem value="ds">设计系统</SelectItem>
                        <SelectItem value="tools">工具链</SelectItem>
                        <SelectItem value="team">团队</SelectItem>
                        <SelectItem value="arch">架构</SelectItem>
                      </SelectContent>
                    </Select>
                  </Field>
                </FieldGroup>

                <Separator className="my-3" />

                <div className="flex flex-col gap-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-foreground">存为草稿</div>
                      <div className="text-2xs text-subtle-foreground">只有你能看到</div>
                    </div>
                    <Switch checked={draft} onCheckedChange={setDraft} aria-label="存为草稿" />
                  </div>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-foreground">有新回复时通知我</div>
                      <div className="text-2xs text-subtle-foreground">站内信 + 邮件</div>
                    </div>
                    <Switch checked={notify} onCheckedChange={setNotify} aria-label="有新回复时通知我" />
                  </div>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-foreground">允许标记为已解决</div>
                      <div className="text-2xs text-subtle-foreground">提问类主题建议开启</div>
                    </div>
                    <Switch checked={solved} onCheckedChange={setSolved} aria-label="允许标记为已解决" />
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>常用标签</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="flex flex-wrap gap-1.5">
                  {tags.map((tag) => (
                    <Badge key={tag.name} variant="outline">
                      #{tag.name}
                      <span className="font-mono text-subtle-foreground">{tag.count}</span>
                    </Badge>
                  ))}
                </div>
              </CardContent>
            </Card>

            <Field>
              <FieldLabel htmlFor="preview-summary">摘要预览</FieldLabel>
              <Textarea
                id="preview-summary"
                rows={3}
                defaultValue="迁移只花了两个下午。真正花时间的是说服自己……"
              />
              <FieldError>摘要超过 160 字，列表页会截断</FieldError>
            </Field>
          </div>
        </div>
      </div>
    </div>
  );
}
