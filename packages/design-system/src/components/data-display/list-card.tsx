import * as React from "react";
import { cn } from "../../lib/utils";

/** 一张卡装多行：行间用虚线规则分隔保持左缘连续，仅容器带样式，行的 padding/hover/链接语义各行自持 */
export interface ListCardProps extends React.HTMLAttributes<HTMLDivElement> {
  /** 行间分隔线：dashed 默认、solid 用于大块行、none 靠留白 */
  divider?: "dashed" | "solid" | "none";
}

export const ListCard = React.forwardRef<HTMLDivElement, ListCardProps>(
  ({ className, divider = "dashed", ...props }, ref) => (
    <div
      ref={ref}
      className={cn(
        "overflow-hidden rounded-card border border-card-border bg-card text-card-foreground",
        // 用子选择器给非首行加顶边框，调用方无需判断首行
        divider === "dashed" && "[&>*+*]:border-t [&>*+*]:border-dashed [&>*+*]:border-border",
        divider === "solid" && "[&>*+*]:border-t [&>*+*]:border-border",
        className,
      )}
      {...props}
    />
  ),
);
ListCard.displayName = "ListCard";
