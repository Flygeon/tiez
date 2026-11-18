/**
 * 本文件刻意在注释里写出违规样例，用来证明「注释不算违规」：
 *   import dayjs from "dayjs";
 *   <button className="p-13 bg-slate-100">旧按钮</button>
 *   const c = "#0277BD";  const d = rgb(1 2 3);
 *   <div style={{ color: "#fff", padding: 8 }} />
 * 参考地址 https://example.com/design-system （URL 里的双斜杠不是注释起点）
 * // 行注释里写 p-[13px] 与 text-5xl 也不该被报出来
 */
import {
  Badge,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Progress,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@flygeon/design-system";
import { MessageSquare } from "lucide-react";
import type { Article } from "@/types/article";

const listClass = "flex flex-col gap-3";
const noteClass = "text-sm text-muted-foreground";

export function ArticleList({ articles = [] }: { articles?: Article[] }) {
  return (
    <ul className={listClass}>
      <Card>
        <CardHeader className="p-4 pb-2">
          <CardTitle className="text-lg font-semibold">最新</CardTitle>
        </CardHeader>
        <CardContent className="p-4 pb-0">
          <Progress value={62} />
          <Table className="mt-4">
            <TableHeader>
              <TableRow className="border-b border-border">
                <TableHead className="h-9">标题</TableHead>
                <TableHead className="h-9 w-24 text-right">评论</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {articles.map((article) => (
                <TableRow key={article.id} className="border-b border-border/60">
                  <TableCell className="py-2.5">{article.title}</TableCell>
                  <TableCell className="py-2.5 text-right">
                    <Badge variant="secondary" className="gap-1">
                      <MessageSquare className="size-3" />
                      {article.comments}
                    </Badge>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <p className={noteClass}>共 {articles.length} 篇</p>
        </CardContent>
      </Card>
    </ul>
  );
}
