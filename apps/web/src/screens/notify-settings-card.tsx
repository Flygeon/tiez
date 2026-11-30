import { useEffect, useState } from "react";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  FieldLabel,
  Separator,
  Switch,
  useToast,
} from "@flygeon/design-system";
import { X } from "lucide-react";
import {
  currentPushSubscription,
  disablePush,
  enablePush,
  pushSupported,
  useFollowTopics,
  useNotifyPrefs,
  useSaveNotifyPrefs,
  useToggleTopicFollow,
} from "@/features/community/queries";
import type { NotifyPrefKind } from "@/lib/types";

const PREF_LABELS: Array<{ kind: NotifyPrefKind; label: string }> = [
  { kind: "reply", label: "回复我" },
  { kind: "mention", label: "@ 提及我" },
  { kind: "thread_post", label: "订阅的主题有新回复" },
  { kind: "watched", label: "关注的成员、版块、标签发了新主题" },
  { kind: "follow", label: "有人关注我" },
  { kind: "reward", label: "收到打赏" },
  { kind: "badge", label: "获得成就" },
];

function UnfollowBadge({ kind, slug, name }: { kind: "boards" | "tags"; slug: string; name: string }) {
  const toggle = useToggleTopicFollow(kind, slug);
  return (
    <Badge variant="neutral" size="sm">
      {kind === "tags" ? `#${name}` : name}
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label={`取消关注 ${name}`}
        disabled={toggle.isPending}
        onClick={() => toggle.mutate(false)}
        className="-mr-1 size-4"
      >
        <X />
      </Button>
    </Badge>
  );
}

/** 通知偏好：按类型开关站内通知、浏览器推送、关注的版块与标签 */
export function NotifySettingsCard() {
  const prefs = useNotifyPrefs(true);
  const save = useSaveNotifyPrefs();
  const topics = useFollowTopics(true);
  const { toast } = useToast();
  const [pushOn, setPushOn] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const supported = pushSupported();

  useEffect(() => {
    if (!supported) return;
    void currentPushSubscription().then((sub) => setPushOn(sub !== null));
  }, [supported]);

  const current = prefs.data?.prefs ?? {};

  async function togglePush(next: boolean) {
    setPushBusy(true);
    try {
      if (next) await enablePush();
      else await disablePush();
      setPushOn(next);
    } catch (error) {
      toast({ title: error instanceof Error ? error.message : "操作失败", variant: "destructive" });
    } finally {
      setPushBusy(false);
    }
  }

  return (
    <Card className="mt-4">
      <CardHeader>
        <CardTitle>通知</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {PREF_LABELS.map((item) => (
          <div key={item.kind} className="flex items-center justify-between gap-2">
            <FieldLabel htmlFor={`notify-${item.kind}`}>{item.label}</FieldLabel>
            <Switch
              id={`notify-${item.kind}`}
              checked={current[item.kind] !== false}
              disabled={prefs.isPending || save.isPending}
              onCheckedChange={(checked) => save.mutate({ ...current, [item.kind]: checked })}
            />
          </div>
        ))}

        {supported ? (
          <>
            <Separator />
            <div className="flex items-center justify-between gap-2">
              <FieldLabel htmlFor="notify-push">在这台设备上接收浏览器推送</FieldLabel>
              <Switch
                id="notify-push"
                checked={pushOn}
                disabled={pushBusy}
                onCheckedChange={(checked) => void togglePush(checked)}
              />
            </div>
          </>
        ) : null}

        {(topics.data?.boards.length ?? 0) + (topics.data?.tags.length ?? 0) > 0 ? (
          <>
            <Separator />
            <FieldLabel>关注的版块与标签</FieldLabel>
            <div className="flex flex-wrap gap-2">
              {topics.data?.boards.map((board) => (
                <UnfollowBadge key={`b:${board.slug}`} kind="boards" slug={board.slug} name={board.name} />
              ))}
              {topics.data?.tags.map((tag) => (
                <UnfollowBadge key={`t:${tag.slug}`} kind="tags" slug={tag.slug} name={tag.name} />
              ))}
            </div>
          </>
        ) : null}
      </CardContent>
    </Card>
  );
}
