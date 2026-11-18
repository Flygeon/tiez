import { useState } from "react";
import {
  Button,
  Field,
  FieldHint,
  FieldLabel,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Textarea,
} from "@flygeon/design-system";

type Draft = { title: string; body: string; topic: string };

const DOCS_URL = "https://example.com/design-system";

export function Composer() {
  const [draft, setDraft] = useState<Draft>({ title: "", body: "", topic: "general" });
  const progress = draft.body.length === 0 ? 0 : Math.min(100, draft.body.length / 8);

  return (
    <form className="flex flex-col gap-4 rounded-xl border border-border bg-card p-6 shadow-md">
      <Field>
        <FieldLabel>标题</FieldLabel>
        <Input
          value={draft.title}
          onChange={(event) => setDraft({ ...draft, title: event.target.value })}
          maxLength={80}
        />
        <FieldHint>{80 - draft.title.length} 字可用</FieldHint>
      </Field>
      <Field>
        <FieldLabel>正文</FieldLabel>
        <Textarea
          value={draft.body}
          rows={6}
          onChange={(event) => setDraft({ ...draft, body: event.target.value })}
        />
      </Field>
      <Field>
        <FieldLabel>分区</FieldLabel>
        <Select value={draft.topic} onValueChange={(topic) => setDraft({ ...draft, topic })}>
          <SelectTrigger className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="general">综合</SelectItem>
            <SelectItem value="frontend">前端</SelectItem>
          </SelectContent>
        </Select>
      </Field>
      <div className="h-1.5 overflow-hidden rounded-full bg-surface-muted">
        <div
          className="h-full rounded-full bg-primary transition-colors duration-200"
          style={{ width: (progress + "%") }}
        />
      </div>
      <a className="text-sm text-primary-strong underline-offset-2 hover:underline" href={DOCS_URL}>
        规范
      </a>
      <div className="flex items-center justify-end gap-2">
        <Button variant="ghost">取消</Button>
        <Button>发布</Button>
      </div>
    </form>
  );
}
