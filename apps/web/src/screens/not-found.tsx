import { Button, EmptyState } from "@flygeon/design-system";

export function NotFoundScreen() {
  return (
    <div className="px-4 md:px-6 py-16">
      <EmptyState
        title="这一页不存在"
        action={
          <Button variant="secondary" size="sm" onClick={() => window.history.back()}>
            返回上一页
          </Button>
        }
      />
    </div>
  );
}
