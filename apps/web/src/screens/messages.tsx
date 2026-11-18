import { useState } from "react";
import {
  Badge,
  Banner,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  ConfirmDialog,
  EmptyState,
  RelativeTime,
  Skeleton,
  Textarea,
} from "@flygeon/design-system";
import { useLocation } from "preact-iso";
import { ApiError } from "@/lib/api";
import { useSession } from "@/features/auth/session";
import {
  useBlockUser,
  useBlocks,
  useConversation,
  useConversations,
  useSendMessage,
  useUnblockUser,
} from "@/features/search/queries";

/**
 * 私信。
 *
 * 左边是会话列表，右边是对话，路径 /messages/:handle。
 * 会话由「最后一条消息」推出来，没有单独的会话表 —— 打开一个从没说过话的人
 * 也照样能进来（服务端会回空列表 + 对方资料），所以从成员主页直接发第一条是通的。
 */

export interface MessagesScreenProps {
  params?: { handle?: string };
}

export function MessagesScreen({ params }: MessagesScreenProps) {
  const { user } = useSession();
  const { route } = useLocation();
  const handle = params?.handle ?? "";
  const enabled = Boolean(user);
  const conversations = useConversations(enabled);
  const conversation = useConversation(handle, enabled);
  const blocks = useBlocks(enabled);
  const sendMessage = useSendMessage(handle);
  const blockUser = useBlockUser();
  const unblockUser = useUnblockUser();
  const [draft, setDraft] = useState("");
  const [confirmBlock, setConfirmBlock] = useState(false);

  if (!user) {
    return (
      <div className="px-4 md:px-6 py-6">
        <Banner variant="info" title="登录后才能收发私信">
          <Button variant="primary" size="sm" onClick={() => route("/login")}>
            去登录
          </Button>
        </Banner>
      </div>
    );
  }

  const peer = conversation.data?.peer;
  const blocked = Boolean(peer) && (blocks.data?.blocks ?? []).some((item) => item.handle === peer?.handle);

  function submit() {
    const body = draft.trim();
    if (!body) return;
    sendMessage.mutate(
      { body },
      {
        onSuccess: () => setDraft(""),
      },
    );
  }

  return (
    <div className="px-4 md:px-6 py-6">
      <h1 className="text-xl font-semibold tracking-tight">私信</h1>

      <div className="mt-4 flex flex-col gap-4 md:flex-row">
        <aside className="shrink-0 md:w-72">
          {conversations.isPending ? <Skeleton className="h-40 w-full" /> : null}
          {conversations.isError ? (
            <Banner variant="destructive" title="没能加载会话列表" />
          ) : null}
          {conversations.data && conversations.data.conversations.length === 0 ? (
            <EmptyState title="还没有私信" />
          ) : null}
          {conversations.data && conversations.data.conversations.length > 0 ? (
            <Card>
              <CardContent className="p-0">
                {conversations.data.conversations.map((item) => (
                  <a
                    key={item.peer.handle}
                    href={"/messages/" + item.peer.handle}
                    className={
                      "block border-b border-border px-4 py-3 last:border-b-0 hover:bg-card-hover" +
                      (item.peer.handle === handle ? " bg-surface-muted" : "")
                    }
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-medium">{item.peer.displayName}</span>
                      {item.unread > 0 ? (
                        <Badge variant="primary" size="sm" dot>
                          {item.unread}
                        </Badge>
                      ) : null}
                    </div>
                    <div className="mt-0.5 flex items-center gap-2">
                      <span className="truncate text-xs text-muted-foreground">
                        {item.lastMessage.mine ? "我：" : ""}
                        {item.lastMessage.body}
                      </span>
                    </div>
                  </a>
                ))}
              </CardContent>
            </Card>
          ) : null}
        </aside>

        <section className="min-w-0 flex-1">
          {handle === "" ? (
            <Banner variant="info" title="选一个会话开始，或者到成员主页点「发私信」" />
          ) : null}

          {handle !== "" && conversation.isPending ? <Skeleton className="h-60 w-full" /> : null}

          {handle !== "" && conversation.isError ? (
            <Banner
              variant={conversation.error instanceof ApiError && conversation.error.code === "not_found" ? "info" : "destructive"}
              title={
                conversation.error instanceof ApiError && conversation.error.code === "not_found"
                  ? "这个成员不存在"
                  : "没能加载对话"
              }
            />
          ) : null}

          {conversation.data ? (
            <Card>
              <CardHeader className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle>
                  {conversation.data.peer.displayName}
                  <span className="ml-2 font-mono text-2xs text-subtle-foreground">
                    @{conversation.data.peer.handle}
                  </span>
                </CardTitle>
                {blocked ? (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={unblockUser.isPending}
                    onClick={() => unblockUser.mutate({ handle: conversation.data.peer.handle })}
                  >
                    解除屏蔽
                  </Button>
                ) : (
                  <Button variant="ghost" size="sm" onClick={() => setConfirmBlock(true)}>
                    屏蔽
                  </Button>
                )}
              </CardHeader>
              <CardContent>
                {conversation.data.messages.length === 0 ? (
                  <EmptyState title="还没有消息" />
                ) : (
                  <div className="flex max-h-96 flex-col gap-2 overflow-y-auto">
                    {conversation.data.messages.map((message) => (
                      <div
                        key={message.id}
                        className={message.mine ? "flex justify-end" : "flex justify-start"}
                      >
                        <div
                          className={
                            "max-w-2xl rounded-md px-3 py-2 text-sm " +
                            (message.mine ? "bg-primary-subtle" : "bg-surface-muted")
                          }
                        >
                          <p className="whitespace-pre-wrap break-words">{message.body}</p>
                          <p className="mt-1 font-mono text-2xs text-subtle-foreground">
                            <RelativeTime value={message.createdAt} locale="zh-CN" />
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {conversation.data.canSend ? (
                  <div className="mt-4 flex flex-col gap-2">
                    <Textarea
                      aria-label="私信内容"
                      value={draft}
                      rows={3}
                      onInput={(event) => setDraft((event.target as HTMLTextAreaElement).value)}
                    />
                    {sendMessage.isError ? (
                      <Banner
                        variant="destructive"
                        title={sendMessage.error instanceof ApiError ? sendMessage.error.message : "没能发送"}
                      />
                    ) : null}
                    <div className="flex justify-end">
                      <Button
                        variant="primary"
                        size="sm"
                        disabled={sendMessage.isPending || draft.trim() === ""}
                        onClick={submit}
                      >
                        发送
                      </Button>
                    </div>
                  </div>
                ) : (
                  <Banner variant="info" title="你们之间暂时无法发送私信" />
                )}
              </CardContent>
            </Card>
          ) : null}
        </section>
      </div>

      <ConfirmDialog
        open={confirmBlock}
        onOpenChange={setConfirmBlock}
        title="屏蔽这个人？"
        description="屏蔽后双方都发不出私信，历史消息仍然能读。"
        confirmLabel="屏蔽"
        tone="destructive"
        loading={blockUser.isPending}
        onConfirm={() => {
          if (!peer) return;
          blockUser.mutate({ handle: peer.handle }, { onSuccess: () => setConfirmBlock(false) });
        }}
      />
    </div>
  );
}
