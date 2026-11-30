import { Quote } from "lucide-react";
import type { QuoteReference } from "@/lib/types";

/** 引用块是排版而非控件，不进设计系统；层级用 border-l-2 表达，颜色全取自语义 token */
export function QuoteBlock({ quote }: { quote: QuoteReference }) {
  return (
    <blockquote className="mt-2 border-l-2 border-border-strong pl-3 text-xs text-muted-foreground">
      <span className="mb-0.5 inline-flex items-center gap-1 font-mono text-2xs text-subtle-foreground">
        <Quote className="size-3" />
        {quote.handle} · 第 {quote.floor} 楼
      </span>
      <p className="line-clamp-4 font-serif leading-relaxed">{quote.bodyText}</p>
    </blockquote>
  );
}
