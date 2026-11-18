import { Menu } from "lucide-react";
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Separator,
} from "@flygeon/design-system";
import { ArticleList } from "./components/ArticleList";

export function App() {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="sticky top-0 z-10 border-b border-border bg-background/80 backdrop-blur-sm">
        <div className="mx-auto flex h-14 max-w-5xl items-center gap-3 px-6">
          <Button size="icon" variant="ghost" aria-label="打开导航">
            <Menu className="size-4" />
          </Button>
          <Separator orientation="vertical" className="h-5" />
          <h1 className="text-xl font-semibold tracking-tight">文章</h1>
        </div>
      </header>
      <main className="mx-auto grid max-w-5xl grid-cols-1 gap-6 px-6 py-8 md:grid-cols-3">
        <section className="col-span-2 flex flex-col gap-4">
          <ArticleList />
        </section>
        <aside className="flex flex-col gap-3">
          <Card>
            <CardHeader className="gap-1 p-4 pb-0">
              <CardTitle className="text-md">侧栏</CardTitle>
            </CardHeader>
            <CardContent className="p-4">
              <p className="text-sm text-muted-foreground">刻度示例</p>
              <div className="mt-18 w-sidebar rounded-lg border border-border p-0.5 text-2xs shadow-sm">
                <span className="h-1.5 w-full text-2xs">刻度内取值</span>
              </div>
            </CardContent>
          </Card>
        </aside>
      </main>
    </div>
  );
}
