import { useState } from "react";
import {
  Button,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  FieldError,
  FieldLabel,
  Input,
  Textarea,
} from "@flygeon/design-system";
import { Coins } from "lucide-react";
import { ApiError } from "@/lib/api";
import { usePublicConfig } from "@/features/search/queries";
import { useRewardPost } from "@/features/currency/queries";

/** 金额与留言一起提交；上下限来自公开配置，前端提前挡住只是不让人白填，服务端同一套数字 */
export function RewardDialog({
  postId,
  handle,
  open,
  onOpenChange,
}: {
  postId: string;
  handle: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { data: config } = usePublicConfig();
  const reward = useRewardPost(postId);
  const [amount, setAmount] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState<string | null>(null);

  const min = config?.rewardMin ?? 1;
  const max = config?.rewardMax ?? 1000;

  function submit() {
    setError(null);
    const value = Number(amount.trim());
    if (!Number.isInteger(value) || value < min || value > max) {
      setError(`打赏金额要在 ${min} 到 ${max} 之间`);
      return;
    }
    reward.mutate(
      { amount: value, message: message.trim() === "" ? undefined : message.trim() },
      {
        onSuccess: () => {
          setAmount("");
          setMessage("");
          onOpenChange(false);
        },
        onError: (failure) => {
          setError(failure instanceof ApiError ? failure.message : "网络请求失败，请重试");
        },
      },
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>打赏 @{handle}</DialogTitle>
        </DialogHeader>

        <div className="space-y-3">
          <Field>
            <FieldLabel htmlFor="reward-amount">金额</FieldLabel>
            <Input
              id="reward-amount"
              inputMode="numeric"
              value={amount}
              onChange={(event) => setAmount(event.currentTarget.value)}
              placeholder={`${min} – ${max}`}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="reward-message">留言</FieldLabel>
            <Textarea
              id="reward-message"
              maxLength={100}
              rows={2}
              value={message}
              onChange={(event) => setMessage(event.currentTarget.value)}
            />
          </Field>
          {error ? <FieldError>{error}</FieldError> : null}
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button onClick={submit} disabled={reward.isPending}>
            <Coins />
            打赏
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** 只在有人打赏过时渲染：每层挂一行「还没有打赏」会让页面满是空话 */
export function PostRewardList({
  rewards,
}: {
  rewards: Array<{ id: string; fromHandle: string; amount: number; message: string | null }>;
}) {
  if (rewards.length === 0) return null;
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-border pt-2">
      {rewards.map((item) => (
        <span key={item.id} className="text-2xs text-subtle-foreground">
          @{item.fromHandle} 打赏 {item.amount}
          {item.message ? "：" + item.message : ""}
        </span>
      ))}
    </div>
  );
}
