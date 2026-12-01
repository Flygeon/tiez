import { useState } from "react";
import { ApiError } from "@/lib/api";
import {
  Banner,
  Button,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  FieldLabel,
  Input,
  Skeleton,
} from "@flygeon/design-system";
import { useBoardModerators, useSetBoardModerators } from "@/features/search/queries";
import type { BoardModeratorUser } from "@/lib/types";

/** 版主不是维护者：角色仍是成员，只在本板块能锁主题、藏楼层、改标题 */
export function BoardModeratorsDialog({
  board,
  onClose,
}: {
  board: { id: string; name: string } | null;
  onClose: () => void;
}) {
  const [q, setQ] = useState("");
  const [error, setError] = useState<string | null>(null);
  const moderators = useBoardModerators(board?.id ?? "", q, board !== null);
  const save = useSetBoardModerators();
  const current: BoardModeratorUser[] = moderators.data?.moderators ?? [];
  const candidates: BoardModeratorUser[] = moderators.data?.candidates ?? [];

  function apply(userIds: string[]) {
    if (!board) return;
    setError(null);
    save.mutate(
      { id: board.id, userIds },
      { onError: (e) => setError(e instanceof ApiError ? e.message : "没有保存成功，请重试") },
    );
  }

  return (
    <Dialog
      open={board !== null}
      onOpenChange={(open) => {
        if (!open) {
          setQ("");
          setError(null);
          onClose();
        }
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{board ? board.name + " · 版主" : "版主"}</DialogTitle>
        </DialogHeader>
        {error ? <Banner variant="destructive" title="没有保存成功" className="mb-3">{error}</Banner> : null}
        <div className="space-y-4 py-2">
          <div>
            <p className="mb-2 text-2xs font-medium text-subtle-foreground">当前版主</p>
            {current.length === 0 ? (
              <p className="text-sm text-muted-foreground">还没有指定版主</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {current.map((item) => (
                  <span key={item.id} className="flex items-center gap-2 rounded-sm border border-border px-2 py-1 text-sm">
                    {item.displayName}
                    <Button variant="ghost" size="xs" disabled={save.isPending} aria-label={"移除 " + item.handle} onClick={() => apply(current.filter((one) => one.id !== item.id).map((one) => one.id))}>移除</Button>
                  </span>
                ))}
              </div>
            )}
          </div>
          <div>
            <Field>
              <FieldLabel htmlFor="board-moderator-search">添加成员</FieldLabel>
              <Input id="board-moderator-search" name="q" value={q} onInput={(event) => setQ((event.target as HTMLInputElement).value)} />
            </Field>
            <div className="mt-2 space-y-1">
              {moderators.isPending ? <Skeleton className="h-16 w-full" /> : null}
              {!moderators.isPending && candidates.length === 0 ? <p className="text-sm text-muted-foreground">没有可选成员</p> : null}
              {candidates.map((item) => (
                <div key={item.id} className="flex items-center gap-2">
                  <span className="text-sm">{item.displayName}</span>
                  <span className="font-mono text-2xs text-muted-foreground">@{item.handle}</span>
                  <Button variant="outline" size="xs" className="ml-auto" disabled={save.isPending} onClick={() => apply([...current.map((one) => one.id), item.id])}>添加</Button>
                </div>
              ))}
            </div>
          </div>
        </div>
        <DialogFooter><Button variant="secondary" onClick={onClose}>关闭</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
