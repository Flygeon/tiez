import { Button, Card, CardContent, Progress } from "@flygeon/design-system";
import { useCastVote } from "@/features/posts/mutations";
import { useSession } from "@/features/auth/session";
import type { PollPayload } from "@/lib/types";

/**
 * 投票卡片。
 *
 * 一行一个选项：按钮负责投票与改票，旁边是票数与占比，下面一条进度条。
 * 不用单选组再配一个「提交」：投票只有一次点击的决策量，多一步提交只是多一步。
 */
export interface PollCardProps {
  threadId: string;
  poll: PollPayload;
  /** 主题已锁定时只能看结果，不能再投。 */
  locked: boolean;
}

export function PollCard({ threadId, poll, locked }: PollCardProps) {
  const { user } = useSession();
  const vote = useCastVote(threadId);

  return (
    <Card className="mt-4">
      <CardContent className="space-y-3 py-4">
        {poll.options.map((option) => {
          const mine = poll.myOptionId === option.id;
          const votes = option.votes;
          const share =
            poll.revealed && votes !== null && poll.totalVotes
              ? Math.round((votes / poll.totalVotes) * 100)
              : 0;

          return (
            <div key={option.id} className="space-y-1">
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant={mine ? "primary" : "outline"}
                  size="sm"
                  className="justify-start"
                  disabled={!user || locked || vote.isPending}
                  onClick={() => vote.mutate(option.id)}
                >
                  {option.label}
                </Button>
                {poll.revealed && votes !== null ? (
                  <span className="ml-auto shrink-0 font-mono text-2xs tabular-nums text-muted-foreground">
                    {votes}
                  </span>
                ) : null}
              </div>
              {poll.revealed ? <Progress value={share} /> : null}
            </div>
          );
        })}

        <p className="font-mono text-2xs tabular-nums text-subtle-foreground">
          {poll.revealed
            ? `${poll.totalVotes ?? 0} 票`
            : poll.visibility === "author_only"
              ? "仅发帖人可见票数"
              : "投票后可见结果"}
        </p>
      </CardContent>
    </Card>
  );
}