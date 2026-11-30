import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/preact-query";
import { apiGet, apiSend } from "@/lib/api";
import type {
  AdminBoardItem,
  AdminBoardsResponse,
  AdminUsersResponse,
  AdminUserStatus,
  AuditItem,
  AuditResponse,
  MetricsBoards,
  MetricsOverview,
  MetricsSeries,
  FollowListResponse,
  ProfilePostsResponse,
  ProfileThreadsResponse,
  PublicProfile,
  SettingsExport,
  SettingsImportResult,
  UserRole,
  SeriesMetric,
  NotificationItem,
  ReportItem,
  ReportStatus,
  ReportsResponse,
  NotificationsResponse,
  SearchResponse,
  SearchSort,
  SubscriptionMode,
  SubscriptionResponse,
  UnreadCountResponse,
  PrivilegesResponse,
  PublicConfig,
  SiteSettingsResponse,
  SiteSettingValue,
  SessionsResponse,
  AdminPasswordResetResponse,
  AuditOverview,
  BoardModeratorsResponse,
  CreateInvitationInput,
  InvitationItem,
  InvitationsResponse,
  AdminTagItem,
  AdminGroupItem,
  AdminGroupsResponse,
  GroupMembersResponse,
  AdminTagsResponse,
  TagMergeResponse,
  BlocksResponse,
  ConversationResponse,
  ConversationsResponse,
  UnreadMessagesResponse,
} from "@/lib/types";


/** 检索用 useInfiniteQuery：游标在服务端，第二页必须带上一页的 nextCursor */
export interface SearchParams {
  q: string;
  board?: string;
  tag?: string;
  sort: SearchSort;
  /** 作者 handle */
  author?: string;
  /** 时间范围 day / week / month / year，缺省不限 */
  range?: string;
  solvedOnly?: boolean;
  enabled?: boolean;
}

export function useSearch(params: SearchParams) {
  return useInfiniteQuery({
    // 查询词进 queryKey：换一个词就是另一份结果，不能复用上一词的缓存。
    queryKey: [
      "search",
      params.q,
      params.board ?? "all",
      params.tag ?? "all",
      params.sort,
      params.author ?? "",
      params.range ?? "any",
      params.solvedOnly ? "solved" : "all",
    ],
    enabled: (params.enabled ?? true) && params.q.trim().length > 0,
    queryFn: async ({ pageParam }: { pageParam: string | undefined }) => {
      const search = new URLSearchParams();
      search.set("q", params.q);
      search.set("sort", params.sort);
      if (params.board) search.set("board", params.board);
      if (params.tag) search.set("tag", params.tag);
      if (params.author) search.set("author", params.author);
      if (params.range) search.set("range", params.range);
      if (params.solvedOnly) search.set("solved", "1");
      if (pageParam) search.set("cursor", pageParam);
      return apiGet<SearchResponse>(`/api/search?${search.toString()}`);
    },
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage: SearchResponse) => lastPage.nextCursor ?? undefined,
  });
}

export function flattenSearch(pages: SearchResponse[] | undefined) {
  if (!pages || pages.length === 0) return { results: [], users: [], hasMore: false };
  const results = pages.flatMap((page) => page.results);
  const users = pages[0]?.users ?? [];
  return { results, users, hasMore: pages[pages.length - 1]?.nextCursor != null };
}

/* ---------- 通知 ---------- */

export function useNotifications(filter: "all" | "unread", enabled = true) {
  return useInfiniteQuery({
    queryKey: ["notifications", filter],
    // 未登录靠 enabled 关请求：hooks 必须在 early return 前调用，组件里不能写 if
    enabled,
    queryFn: async ({ pageParam }: { pageParam: string | undefined }) => {
      const search = new URLSearchParams();
      search.set("filter", filter);
      search.set("limit", "20");
      if (pageParam) search.set("cursor", pageParam);
      return apiGet<NotificationsResponse>(`/api/notifications?${search.toString()}`);
    },
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage: NotificationsResponse) => lastPage.nextCursor ?? undefined,
  });
}

export function flattenNotifications(pages: NotificationsResponse[] | undefined): {
  items: NotificationItem[];
  hasMore: boolean;
  unread: number;
} {
  if (!pages || pages.length === 0) return { items: [], hasMore: false, unread: 0 };
  return {
    items: pages.flatMap((page) => page.notifications),
    hasMore: pages[pages.length - 1]?.nextCursor != null,
    // unread 取最后一页的值：它是服务端算的实时数，不是逐页累加的关系。
    unread: pages[pages.length - 1]?.unread ?? 0,
  };
}

/** 实时连接正常时不轮询；SSE 断开才退回 20 秒兜底 */
export function useUnreadCount(enabled: boolean, realtimeConnected = false) {
  return useQuery<UnreadCountResponse>({
    queryKey: ["unread-count"],
    queryFn: () => apiGet<UnreadCountResponse>("/api/notifications/unread-count"),
    enabled,
    /** SSE 连着时不轮询，断了才退回 20 秒轮询 */
    refetchInterval: realtimeConnected ? false : 20_000,
    staleTime: realtimeConnected ? 60_000 : 10_000,
  });
}

export function useMarkRead() {
  const queryClient = useQueryClient();
  return useMutation<{ updated: number; unread: number }, unknown, string[]>({
    mutationFn: (ids) => apiSend("POST", "/api/notifications/read", { ids }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["notifications"] });
      void queryClient.invalidateQueries({ queryKey: ["unread-count"] });
    },
  });
}

export function useMarkAllRead() {
  const queryClient = useQueryClient();
  return useMutation<{ updated: number; unread: number }, unknown, void>({
    mutationFn: () => apiSend("POST", "/api/notifications/read-all"),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["notifications"] });
      void queryClient.invalidateQueries({ queryKey: ["unread-count"] });
    },
  });
}

/* ---------- 订阅 ---------- */

export function useSubscription(threadId: string | undefined, enabled: boolean) {
  return useQuery<SubscriptionResponse>({
    queryKey: ["subscription", threadId ?? ""],
    queryFn: () => apiGet<SubscriptionResponse>(`/api/threads/${threadId}/subscription`),
    enabled: enabled && Boolean(threadId),
  });
}

export function useSetSubscription(threadId: string) {
  const queryClient = useQueryClient();
  return useMutation<{ mode: SubscriptionMode }, unknown, SubscriptionMode>({
    mutationFn: (mode) =>
      apiSend("PUT", `/api/threads/${threadId}/subscription`, { mode }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["subscription", threadId] });
      void queryClient.invalidateQueries({ queryKey: ["subscriptions"] });
    },
  });
}

/* ---------- 治理 ---------- */

export function useReports(status: ReportStatus | "all") {
  return useInfiniteQuery({
    queryKey: ["reports", status],
    queryFn: async ({ pageParam }: { pageParam: string | undefined }) => {
      const search = new URLSearchParams();
      if (status !== "all") search.set("status", status);
      search.set("limit", "20");
      if (pageParam) search.set("cursor", pageParam);
      return apiGet<ReportsResponse>(`/api/moderation/reports?${search.toString()}`);
    },
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage: ReportsResponse) => lastPage.nextCursor ?? undefined,
  });
}

export function flattenReports(pages: ReportsResponse[] | undefined) {
  if (!pages || pages.length === 0) return { reports: [] as ReportItem[], hasMore: false };
  return {
    reports: pages.flatMap((page) => page.reports),
    hasMore: pages[pages.length - 1]?.nextCursor != null,
  };
}

/** 处置动作统一失效「举报队列」与「审计日志」两个前缀。 */
export function useResolveReport() {
  const queryClient = useQueryClient();
  return useMutation<void, unknown, { id: string; status: "accepted" | "rejected"; resolution?: string }>({
    mutationFn: ({ id, status, resolution }) =>
      apiSend("POST", `/api/moderation/reports/${id}/resolve`, { status, resolution }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["reports"] });
      void queryClient.invalidateQueries({ queryKey: ["audit"] });
    },
  });
}

export function useBatchResolveReports() {
  const queryClient = useQueryClient();
  return useMutation<
    { done: number; total: number },
    unknown,
    { ids: string[]; status: "accepted" | "rejected" }
  >({
    mutationFn: (input) => apiSend("POST", "/api/moderation/reports/batch", input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["reports"] });
      void queryClient.invalidateQueries({ queryKey: ["audit"] });
    },
  });
}

export function useSetPostVisibility() {
  const queryClient = useQueryClient();
  return useMutation<void, unknown, { postId: string; state: "visible" | "hidden" | "deleted" }>({
    mutationFn: ({ postId, state }) =>
      apiSend("PUT", `/api/moderation/posts/${postId}/visibility`, { state }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["reports"] });
      void queryClient.invalidateQueries({ queryKey: ["audit"] });
      // 楼层可见性变了，主题详情的缓存也过期了。
      void queryClient.invalidateQueries({ queryKey: ["thread"] });
    },
  });
}

export function useSetSuspension() {
  const queryClient = useQueryClient();
  return useMutation<{ status: string }, unknown, { userId: string; suspended: boolean }>({
    mutationFn: ({ userId, suspended }) =>
      apiSend("PUT", `/api/moderation/users/${userId}/suspension`, { suspended }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["audit"] });
    },
  });
}

export function useAuditLog(
  enabled: boolean,
  filter: { actor: string; action: string } = { actor: "", action: "" },
) {
  return useInfiniteQuery({
    queryKey: ["audit", filter.actor, filter.action],
    enabled,
    queryFn: async ({ pageParam }: { pageParam: string | undefined }) => {
      const search = new URLSearchParams();
      search.set("limit", "30");
      if (filter.actor) search.set("actor", filter.actor);
      if (filter.action) search.set("action", filter.action);
      if (pageParam) search.set("cursor", pageParam);
      return apiGet<AuditResponse>(`/api/moderation/audit?${search.toString()}`);
    },
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage: AuditResponse) => lastPage.nextCursor ?? undefined,
  });
}

export function flattenAudit(pages: AuditResponse[] | undefined) {
  if (!pages || pages.length === 0) return { logs: [] as AuditItem[], hasMore: false };
  return {
    logs: pages.flatMap((page) => page.logs),
    hasMore: pages[pages.length - 1]?.nextCursor != null,
  };
}

/* ---------- 成员 ---------- */

export function useProfile(handle: string | undefined) {
  return useQuery<PublicProfile>({
    queryKey: ["profile", handle ?? ""],
    queryFn: () => apiGet<PublicProfile>(`/api/users/${handle}`),
    enabled: Boolean(handle),
  });
}

export function useFollowList(
  handle: string | undefined,
  direction: "followers" | "following",
  enabled: boolean,
) {
  return useQuery<FollowListResponse>({
    queryKey: ["follow-list", handle ?? "", direction],
    queryFn: () => apiGet<FollowListResponse>(`/api/users/${handle}/${direction}`),
    enabled: Boolean(handle) && enabled,
  });
}

/** 关注/取关后重取资料（计数与按钮状态）、关注列表，以及首页「关注」筛选的主题 */
export function useToggleFollow(handle: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (follow: boolean) =>
      apiSend<void>(follow ? "PUT" : "DELETE", `/api/users/${handle}/follow`),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ["profile"] });
      void queryClient.invalidateQueries({ queryKey: ["follow-list"] });
      void queryClient.invalidateQueries({ queryKey: ["threads"] });
    },
  });
}

export function useProfileThreads(handle: string | undefined) {
  return useQuery<ProfileThreadsResponse>({
    queryKey: ["profile-threads", handle ?? ""],
    queryFn: () => apiGet<ProfileThreadsResponse>(`/api/users/${handle}/threads`),
    enabled: Boolean(handle),
  });
}

export function useProfilePosts(handle: string | undefined, enabled: boolean) {
  return useQuery<ProfilePostsResponse>({
    queryKey: ["profile-posts", handle ?? ""],
    queryFn: () => apiGet<ProfilePostsResponse>(`/api/users/${handle}/posts`),
    enabled: Boolean(handle) && enabled,
  });
}


/* ---------- 管理后台 ---------- */

export function useAdminUsers(
  params: { q: string; role: UserRole | "all"; status: AdminUserStatus | "all"; offset: number },
  enabled: boolean,
) {
  return useQuery<AdminUsersResponse>({
    queryKey: ["admin-users", params.q, params.role, params.status, params.offset],
    queryFn: () => {
      const search = new URLSearchParams();
      if (params.q) search.set("q", params.q);
      if (params.role !== "all") search.set("role", params.role);
      if (params.status !== "all") search.set("status", params.status);
      search.set("offset", String(params.offset));
      search.set("limit", "20");
      return apiGet<AdminUsersResponse>(`/api/admin/users?${search.toString()}`);
    },
    enabled,
  });
}

export function useSetUserSuspension() {
  const queryClient = useQueryClient();
  return useMutation<{ status: "active" | "suspended" }, unknown, { id: string; suspended: boolean }>({
    mutationFn: ({ id, suspended }) => apiSend("PUT", `/api/admin/users/${id}/suspension`, { suspended }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin-users"] });
    },
  });
}

export function useDeleteAdminUser() {
  const queryClient = useQueryClient();
  return useMutation<{ mode: "hard" | "soft"; handle: string }, unknown, { id: string }>({
    mutationFn: ({ id }) => apiSend("DELETE", `/api/admin/users/${id}`),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin-users"] });
    },
  });
}

export function useSetUserRole() {
  const queryClient = useQueryClient();
  return useMutation<{ role: UserRole }, unknown, { id: string; role: UserRole }>({
    mutationFn: ({ id, role }) => apiSend("PUT", `/api/admin/users/${id}/role`, { role }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin-users"] });
    },
  });
}

export function useAdminBoards(enabled: boolean) {
  return useQuery<AdminBoardsResponse>({
    queryKey: ["admin-boards"],
    queryFn: () => apiGet<AdminBoardsResponse>("/api/admin/boards"),
    enabled,
  });
}

export function useCreateBoard() {
  const queryClient = useQueryClient();
  return useMutation<
    AdminBoardItem,
    unknown,
    { slug: string; name: string; summary?: string; position?: number }
  >({
    mutationFn: (input) => apiSend("POST", "/api/admin/boards", input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin-boards"] });
      // 侧栏与首页的板块列表也要跟着变。
      void queryClient.invalidateQueries({ queryKey: ["boards"] });
    },
  });
}

export function usePatchBoard() {
  const queryClient = useQueryClient();
  return useMutation<
    AdminBoardItem,
    unknown,
    { id: string; name?: string; summary?: string | null; position?: number }
  >({
    mutationFn: ({ id, ...patch }) => apiSend("PATCH", `/api/admin/boards/${id}`, patch),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin-boards"] });
      void queryClient.invalidateQueries({ queryKey: ["boards"] });
    },
  });
}

/** 板块下还有主题时后端拒绝（422），前端不做预判 */
export function useDeleteBoard() {
  const queryClient = useQueryClient();
  return useMutation<{ id: string }, unknown, string>({
    mutationFn: (id) => apiSend("DELETE", `/api/admin/boards/${id}`),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin-boards"] });
      void queryClient.invalidateQueries({ queryKey: ["boards"] });
    },
  });
}

/* ---------- 标签整理 ---------- */

export function useAdminTags(query: string, enabled: boolean) {
  return useQuery<AdminTagsResponse>({
    queryKey: ["admin-tags", query],
    queryFn: () => {
      const search = new URLSearchParams();
      if (query.trim()) search.set("q", query.trim());
      const suffix = search.toString();
      return apiGet<AdminTagsResponse>(`/api/admin/tags${suffix ? "?" + suffix : ""}`);
    },
    enabled,
  });
}

export function usePatchTag() {
  const queryClient = useQueryClient();
  return useMutation<AdminTagItem, unknown, { id: string; name?: string; slug?: string }>({
    mutationFn: ({ id, ...patch }) => apiSend("PATCH", `/api/admin/tags/${id}`, patch),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin-tags"] });
      void queryClient.invalidateQueries({ queryKey: ["suggest"] });
    },
  });
}

/** 合并标签不可撤销，页面必须走确认弹窗，并失效主题与搜索缓存 */
export function useMergeTag() {
  const queryClient = useQueryClient();
  return useMutation<TagMergeResponse, unknown, { sourceId: string; targetId: string }>({
    mutationFn: ({ sourceId, targetId }) =>
      apiSend("POST", `/api/admin/tags/${sourceId}/merge`, { targetId }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin-tags"] });
      void queryClient.invalidateQueries({ queryKey: ["thread"] });
      void queryClient.invalidateQueries({ queryKey: ["search"] });
      void queryClient.invalidateQueries({ queryKey: ["suggest"] });
    },
  });
}

/** 站点设置：表单的字段、标签与取值范围全由服务端 catalog 下发 */
export function useAdminSettings(enabled: boolean) {
  return useQuery<SiteSettingsResponse>({
    queryKey: ["admin-settings"],
    queryFn: () => apiGet<SiteSettingsResponse>("/api/admin/settings"),
    enabled,
  });
}

export function useUpdateSettings() {
  const queryClient = useQueryClient();
  return useMutation<SiteSettingsResponse, unknown, { values: Record<string, SiteSettingValue> }>({
    mutationFn: ({ values }) => apiSend("PUT", "/api/admin/settings", { values }),
    onSuccess: (payload) => {
      // 直接把响应写回缓存，再单独取一次会让表单闪回旧值
      queryClient.setQueryData(["admin-settings"], payload);
      void queryClient.invalidateQueries({ queryKey: ["public-config"] });
    },
  });
}

/** 导出站点配置。敏感项只导出「配没配」，导不出密钥本身。 */
export function useExportSettings() {
  return useMutation<SettingsExport, unknown, void>({
    mutationFn: () => apiGet<SettingsExport>("/api/admin/settings/export"),
  });
}

/** 导入站点配置：整套校验在服务端，前端只负责把文件内容交上去。 */
export function useImportSettings() {
  const queryClient = useQueryClient();
  return useMutation<SettingsImportResult, unknown, SettingsExport>({
    mutationFn: (payload) => apiSend("POST", "/api/admin/settings/import", payload),
    onSuccess: (payload) => {
      queryClient.setQueryData(["admin-settings"], payload);
      void queryClient.invalidateQueries({ queryKey: ["public-config"] });
    },
  });
}

/** 带关键词时服务端全站搜人，避免只能先把角色提到维护者才能赋权 */
export function usePrivileges(query: string, enabled: boolean) {
  return useQuery<PrivilegesResponse>({
    queryKey: ["admin-privileges", query],
    queryFn: () => {
      const search = new URLSearchParams();
      if (query) search.set("q", query);
      return apiGet<PrivilegesResponse>("/api/admin/privileges?" + search.toString());
    },
    enabled,
  });
}

export function useSetPrivileges() {
  const queryClient = useQueryClient();
  return useMutation<{ grants: string[] }, unknown, { userId: string; grants: string[] }>({
    mutationFn: ({ userId, grants }) => apiSend("PUT", "/api/admin/privileges/" + userId, { grants }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin-privileges"] });
    },
  });
}

let cachedBootConfig: PublicConfig | undefined;
let bootConfigRead = false;

function readBootConfig(): PublicConfig | undefined {
  if (bootConfigRead) return cachedBootConfig;
  bootConfigRead = true;
  try {
    const raw = document.head
      .querySelector<HTMLMetaElement>('meta[name="tiez-boot"]')
      ?.getAttribute("content");
    if (raw) cachedBootConfig = JSON.parse(raw) as PublicConfig;
  } catch {
    // 忽略损坏的引导元数据，回退到接口请求
  }
  return cachedBootConfig;
}

/** 未登录也要能拿：侧栏标题与注册入口都依赖站点公开配置 */
export function usePublicConfig() {
  return useQuery<PublicConfig>({
    queryKey: ["public-config"],
    queryFn: () => apiGet<PublicConfig>("/api/public/config"),
    placeholderData: readBootConfig(),
    staleTime: 60_000,
  });
}

/** 置顶 / 精华 / 锁定 / 归档。维护者及以上。 */
export function useSetThreadStatus() {
  const queryClient = useQueryClient();
  return useMutation<
    unknown,
    unknown,
    { threadId: string; pinned?: boolean; featured?: boolean; locked?: boolean; archived?: boolean }
  >({
    mutationFn: ({ threadId, ...patch }) =>
      apiSend("PUT", `/api/threads/${threadId}/status`, patch),
    onSuccess: (_data, variables) => {
      void queryClient.invalidateQueries({ queryKey: ["thread", variables.threadId] });
      void queryClient.invalidateQueries({ queryKey: ["threads"] });
    },
  });
}


/* ---------- 治理：删除账号 ---------- */

export function useDeleteUser() {
  const queryClient = useQueryClient();
  return useMutation<{ mode: "hard" | "soft"; handle: string }, unknown, { id: string }>({
    mutationFn: ({ id }) => apiSend("DELETE", `/api/moderation/users/${id}`),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin-users"] });
    },
  });
}

/* ---------- 度量 ---------- */

export type MetricsRange = "7d" | "30d" | "90d";

export function useMetricsOverview(range: MetricsRange, enabled: boolean) {
  return useQuery<MetricsOverview>({
    queryKey: ["metrics-overview", range],
    queryFn: () => apiGet<MetricsOverview>(`/api/metrics/overview?range=${range}`),
    enabled,
  });
}

export function useMetricsSeries(range: MetricsRange, metric: SeriesMetric, enabled: boolean) {
  return useQuery<MetricsSeries>({
    queryKey: ["metrics-series", range, metric],
    queryFn: () =>
      apiGet<MetricsSeries>(`/api/metrics/series?range=${range}&metric=${metric}`),
    enabled,
  });
}

export function useMetricsBoards(range: MetricsRange, enabled: boolean) {
  return useQuery<MetricsBoards>({
    queryKey: ["metrics-boards", range],
    queryFn: () => apiGet<MetricsBoards>(`/api/metrics/boards?range=${range}`),
    enabled,
  });
}

/* ---------- 登录设备 ---------- */

export function useSessions(enabled: boolean) {
  return useQuery<SessionsResponse>({
    queryKey: ["sessions"],
    queryFn: () => apiGet<SessionsResponse>("/api/auth/sessions"),
    enabled,
  });
}

export function useRevokeSession() {
  const queryClient = useQueryClient();
  return useMutation<{ current: boolean }, unknown, { id: string }>({
    mutationFn: ({ id }) => apiSend("DELETE", `/api/auth/sessions/${id}`),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["sessions"] });
    },
  });
}

export function useRevokeOtherSessions() {
  const queryClient = useQueryClient();
  return useMutation<{ revokedSessions: number }, unknown, void>({
    mutationFn: () => apiSend("DELETE", "/api/auth/sessions"),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["sessions"] });
    },
  });
}


/* ---------- 邀请码 ---------- */

export function useAdminInvitations(enabled: boolean) {
  return useQuery<InvitationsResponse>({
    queryKey: ["admin-invitations"],
    queryFn: () => apiGet<InvitationsResponse>("/api/admin/invitations"),
    enabled,
  });
}

export function useCreateInvitation() {
  const queryClient = useQueryClient();
  return useMutation<InvitationItem, unknown, CreateInvitationInput>({
    mutationFn: (input) => apiSend("POST", "/api/admin/invitations", input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin-invitations"] });
    },
  });
}

export function useRevokeInvitation() {
  const queryClient = useQueryClient();
  return useMutation<{ id: string }, unknown, { id: string }>({
    mutationFn: ({ id }) => apiSend("DELETE", `/api/admin/invitations/${id}`),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin-invitations"] });
    },
  });
}

/* ---------- 审计日志 ---------- */

export function useAuditOverview(enabled: boolean) {
  return useQuery<AuditOverview>({
    queryKey: ["admin-audit"],
    queryFn: () => apiGet<AuditOverview>("/api/admin/audit"),
    enabled,
  });
}

export function usePruneAudit() {
  const queryClient = useQueryClient();
  return useMutation<{ deleted: number; cutoff: string }, unknown, void>({
    mutationFn: () => apiSend("POST", "/api/admin/audit/prune"),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin-audit"] });
    },
  });
}
/** 板块版主名单与候选成员（带 ?q= 搜索）。 */
export function useBoardModerators(boardId: string, query: string, enabled: boolean) {
  return useQuery<BoardModeratorsResponse>({
    queryKey: ["board-moderators", boardId, query],
    queryFn: () => {
      const search = new URLSearchParams();
      if (query.trim()) search.set("q", query.trim());
      const suffix = search.toString();
      return apiGet<BoardModeratorsResponse>(
        "/api/admin/boards/" + boardId + "/moderators" + (suffix ? "?" + suffix : ""),
      );
    },
    enabled: enabled && Boolean(boardId),
  });
}

export function useSetBoardModerators() {
  const queryClient = useQueryClient();
  return useMutation<{ moderators: BoardModeratorsResponse["moderators"] }, unknown, { id: string; userIds: string[] }>({
    mutationFn: ({ id, userIds }) =>
      apiSend("PUT", "/api/admin/boards/" + id + "/moderators", { userIds }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["board-moderators"] });
    },
  });
}

/** 管理员重置成员密码：返回的临时密码只出现这一次。 */
export function useAdminResetPassword() {
  const queryClient = useQueryClient();
  return useMutation<AdminPasswordResetResponse, unknown, { id: string }>({
    mutationFn: ({ id }) => apiSend("POST", `/api/admin/users/${id}/password-reset`),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin-users"] });
    },
  });
}


/* ---------- 私信与屏蔽 ---------- */

export function useConversations(enabled: boolean) {
  return useQuery<ConversationsResponse>({
    queryKey: ["conversations"],
    queryFn: () => apiGet<ConversationsResponse>("/api/messages/conversations"),
    enabled,
  });
}

export function useConversation(handle: string, enabled: boolean) {
  return useQuery<ConversationResponse>({
    queryKey: ["conversation", handle],
    queryFn: () => apiGet<ConversationResponse>("/api/messages/" + encodeURIComponent(handle)),
    enabled: enabled && Boolean(handle),
  });
}

export function useSendMessage(handle: string) {
  const queryClient = useQueryClient();
  return useMutation<{ id: string }, unknown, { body: string }>({
    mutationFn: ({ body }) => apiSend("POST", "/api/messages/" + encodeURIComponent(handle), { body }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["conversation", handle] });
      void queryClient.invalidateQueries({ queryKey: ["conversations"] });
      void queryClient.invalidateQueries({ queryKey: ["unread-messages"] });
    },
  });
}

/** 同通知未读数：SSE 的 message 事件会失效这条缓存，连着时不必再每分钟轮询 */
export function useUnreadMessages(enabled: boolean, realtimeConnected = false) {
  return useQuery<UnreadMessagesResponse>({
    queryKey: ["unread-messages"],
    queryFn: () => apiGet<UnreadMessagesResponse>("/api/messages/unread"),
    enabled,
    refetchInterval: realtimeConnected ? false : 60_000,
  });
}

export function useBlocks(enabled: boolean) {
  return useQuery<BlocksResponse>({
    queryKey: ["blocks"],
    queryFn: () => apiGet<BlocksResponse>("/api/blocks"),
    enabled,
  });
}

export function useBlockUser() {
  const queryClient = useQueryClient();
  return useMutation<{ blocked: boolean }, unknown, { handle: string }>({
    mutationFn: ({ handle }) => apiSend("PUT", "/api/blocks/" + encodeURIComponent(handle)),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["blocks"] });
      void queryClient.invalidateQueries({ queryKey: ["conversation"] });
    },
  });
}

export function useUnblockUser() {
  const queryClient = useQueryClient();
  return useMutation<{ blocked: boolean }, unknown, { handle: string }>({
    mutationFn: ({ handle }) => apiSend("DELETE", "/api/blocks/" + encodeURIComponent(handle)),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["blocks"] });
      void queryClient.invalidateQueries({ queryKey: ["conversation"] });
    },
  });
}

/* ---------- 权限组 ---------- */

export function useAdminGroups(query: string, enabled: boolean) {
  return useQuery<AdminGroupsResponse>({
    queryKey: ["admin-groups", query],
    queryFn: () => {
      const search = new URLSearchParams();
      if (query.trim()) search.set("q", query.trim());
      const suffix = search.toString();
      return apiGet<AdminGroupsResponse>("/api/admin/groups" + (suffix ? "?" + suffix : ""));
    },
    enabled,
  });
}

export function useCreateGroup() {
  const queryClient = useQueryClient();
  return useMutation<AdminGroupItem, unknown, {
    slug: string;
    name: string;
    description?: string;
    permissions: string[];
  }>({
    mutationFn: (input) => apiSend("POST", "/api/admin/groups", input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin-groups"] });
    },
  });
}

export function useUpdateGroup() {
  const queryClient = useQueryClient();
  return useMutation<AdminGroupItem, unknown, { id: string } & Partial<{
    slug: string;
    name: string;
    description: string | null;
    permissions: string[];
  }>>({
    mutationFn: ({ id, ...patch }) => apiSend("PATCH", "/api/admin/groups/" + id, patch),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin-groups"] });
    },
  });
}

export function useDeleteGroup() {
  const queryClient = useQueryClient();
  return useMutation<{ id: string }, unknown, string>({
    mutationFn: (id) => apiSend("DELETE", "/api/admin/groups/" + id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin-groups"] });
    },
  });
}

export function useGroupMembers(groupId: string | null) {
  return useQuery<GroupMembersResponse>({
    queryKey: ["admin-group-members", groupId],
    queryFn: () => apiGet<GroupMembersResponse>("/api/admin/groups/" + groupId + "/members"),
    enabled: Boolean(groupId),
  });
}

export function useSetGroupMembers() {
  const queryClient = useQueryClient();
  return useMutation<GroupMembersResponse, unknown, { groupId: string; userIds: string[] }>({
    mutationFn: ({ groupId, userIds }) => apiSend("PUT", "/api/admin/groups/" + groupId + "/members", { userIds }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin-group-members"] });
      void queryClient.invalidateQueries({ queryKey: ["admin-groups"] });
    },
  });
}