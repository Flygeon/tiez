import { useMutation, useQueryClient } from "@tanstack/preact-query";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Spinner,
  useToast,
} from "@flygeon/design-system";
import { Gift, Sparkles, Trophy, Users } from "lucide-react";
import { ApiError, apiSend } from "@/lib/api";
import { useSession } from "@/features/auth/session";
import { threadDetailFilter } from "@/features/threads/queries";
import type { LotteryPayload } from "@/lib/types";

export interface LotteryCardProps {
  threadId: string;
  lottery: LotteryPayload;
  locked: boolean;
}

export function LotteryCard({ threadId, lottery, locked }: LotteryCardProps) {
  const { user } = useSession();
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const join = useMutation<{ joined: boolean }, unknown, void>({
    mutationFn: () => apiSend("POST", `/api/threads/${threadId}/lottery/join`),
    onSuccess: () => {
      void queryClient.invalidateQueries(threadDetailFilter(threadId));
      toast({ title: "已参与抽奖，祝你好运", variant: "success" });
    },
    onError: (err) => {
      toast({
        title: err instanceof ApiError ? err.message : "参与失败",
        variant: "destructive",
      });
    },
  });

  const draw = useMutation<
    { drawnAt: string; winners: Array<{ handle: string; displayName: string }> },
    unknown,
    void
  >({
    mutationFn: () => apiSend("POST", `/api/threads/${threadId}/lottery/draw`),
    onSuccess: () => {
      void queryClient.invalidateQueries(threadDetailFilter(threadId));
      toast({ title: "开奖成功", variant: "success" });
    },
    onError: (err) => {
      toast({
        title: err instanceof ApiError ? err.message : "开奖失败",
        variant: "destructive",
      });
    },
  });

  const isDrawn = Boolean(lottery.drawnAt);

  return (
    <Card className="mt-4">
      <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
        <CardTitle className="flex items-center gap-2 text-base">
          <Gift className="size-4 text-primary-strong" />
          抽奖：{lottery.prize}
        </CardTitle>
        <Badge variant={isDrawn ? "success" : "primary"} size="sm">
          {isDrawn ? "已开奖" : "进行中"}
        </Badge>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap items-center gap-4 text-xs text-muted-foreground">
          <span>中奖名额：{lottery.winnerCount} 名</span>
          <span className="inline-flex items-center gap-1">
            <Users className="size-3.5" />
            已有 {lottery.entryCount} 人参与
          </span>
        </div>

        {isDrawn ? (
          <div className="rounded-sm border border-success bg-success-subtle p-3">
            <p className="flex items-center gap-1.5 text-xs font-medium text-success-strong">
              <Trophy className="size-3.5" />
              中奖名单
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              {lottery.winners.map((w) => (
                <a key={w.handle} href={`/u/${w.handle}`}>
                  <Badge variant="primary" size="sm">
                    {w.displayName} (@{w.handle})
                  </Badge>
                </a>
              ))}
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            {user && !lottery.canDraw ? (
              <Button
                type="button"
                variant={lottery.joined ? "outline" : "primary"}
                size="sm"
                disabled={lottery.joined || locked || join.isPending}
                onClick={() => join.mutate()}
              >
                {join.isPending ? <Spinner className="size-3.5" /> : <Sparkles className="size-3.5" />}
                {lottery.joined ? "已参与抽奖" : "参与抽奖"}
              </Button>
            ) : null}
            {lottery.canDraw ? (
              <Button
                type="button"
                variant="primary"
                size="sm"
                disabled={lottery.entryCount === 0 || draw.isPending}
                onClick={() => draw.mutate()}
              >
                {draw.isPending ? <Spinner className="size-3.5" /> : <Trophy className="size-3.5" />}
                立即开奖
              </Button>
            ) : null}
            {!user ? (
              <span className="text-xs text-muted-foreground">登录后可参与抽奖</span>
            ) : null}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
