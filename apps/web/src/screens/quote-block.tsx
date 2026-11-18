import { Quote } from "lucide-react";
import type { QuoteReference } from "@/lib/types";

/**
 * 引用块。
 *
 * 这是 spec 7.3 的第二个「伪组件」：它就是一段排版，不是控件，
 * 所以不进设计系统。用 border-l-2 border-border-strong 表达引用层级，
 * 颜色与边框粗细都来自语义 token，没有一处裸色值。
 */
export function QuoteBlock({ quote }: { quote: QuoteReference }) {
  return (
    <blockquote className="mt-2 border-l-2 border-border-strong pl-3 text-xs text-muted-foreground">
      <span className="mb-0.5 inline-flex items-center gap-1 font-mono text-2xs uppercase tracking-widest text-subtle-foreground">
        <Quote className="size-3" />
        {quote.handle} · 第 {quote.floor} 楼
      </span>
      <p className="line-clamp-4 font-serif leading-relaxed">{quote.bodyText}</p>
    </blockquote>
  );
}
