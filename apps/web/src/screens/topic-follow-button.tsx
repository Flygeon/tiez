import { Button, useToast } from "@flygeon/design-system";
import { BellPlus, BellRing } from "lucide-react";
import { useSession } from "@/features/auth/session";
import { useFollowTopics, useToggleTopicFollow } from "@/features/community/queries";

/** 关注版块或标签：有新主题时收到通知；未登录不显示 */
export function TopicFollowButton({ kind, slug }: { kind: "boards" | "tags"; slug: string }) {
  const { user } = useSession();
  const topics = useFollowTopics(Boolean(user));
  const toggle = useToggleTopicFollow(kind, slug);
  const { toast } = useToast();
  if (!user) return null;

  const list = kind === "boards" ? topics.data?.boards : topics.data?.tags;
  const following = (list ?? []).some((item) => item.slug.toLowerCase() === slug.toLowerCase());

  return (
    <Button
      variant={following ? "outline" : "secondary"}
      size="sm"
      disabled={toggle.isPending || topics.isPending}
      onClick={() =>
        toggle.mutate(!following, {
          onError: (error) => toast({ title: error.message, variant: "destructive" }),
        })
      }
    >
      {following ? <BellRing /> : <BellPlus />}
      {following ? "已关注" : "关注"}
    </Button>
  );
}
