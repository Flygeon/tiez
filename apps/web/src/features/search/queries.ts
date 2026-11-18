import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/preact-query";
import { apiGet, apiSend } from "@/lib/api";
import type {
  AdminBoardItem,
  AdminBoardsResponse,
  AdminUsersResponse,
  AdminUserStatus,
  AuditItem,
  AuditResponse,
  CreateEntryInput,
  EntriesResponse,
  EntryDetail,
  EntryItem,
  EntryRevisionsResponse,
  MetricsBoards,
  MetricsOverview,
  MetricsSeries,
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
  SubscriptionsResponse,
  SuggestResponse,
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
  AdminTitlesResponse,
  GroupMembersResponse,
  MyTitlesResponse,
  TitleItem,
  AdminTagsResponse,
  TagMergeResponse,
  BlocksResponse,
  ConversationResponse,
  ConversationsResponse,
  UnreadMessagesResponse,
} from "@/lib/types";


/**
 * 检索的数据获取。
 *
 * 用 useInfiniteQuery 而不是「先取一页再手动翻」：游标在服务端，
 * 第二页要带上一页的 nextCursor，手写状态机只会把这件事做错一次。
 */
export interface SearchParams {
  q: string;
  board?: string;
  tag?: string;
  sort: SearchSort;
  enabled?: boolean;
}

export function useSearch(params: SearchParams) {
  return useInfiniteQuery({
    // 查询词进 queryKey：换一个词就是另一份结果，不能复用上一词的缓存。
    queryKey: ["search", params.q, params.board ?? "all", params.tag ?? "all", params.sort],
    enabled: (params.enabled ?? true) && params.q.trim().length > 0,
    queryFn: async ({ pageParam }: { pageParam: string | undefined }) => {
      const search = new URLSearchParams();
      search.set("q", params.q);
      search.set("sort", params.sort);
      if (params.board) search.set("board", params.board);
      if (params.tag) search.set("tag", params.tag);
      if (pageParam) search.set("cursor", pageParam);
      return apiGet<SearchResponse>(`/api/search?${search.toString()}`);
    },
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage: SearchResponse) => lastPage.nextCursor ?? undefined,
  });
}

export function flattenSearch(pages: SearchResponse[] | undefined) {
  if (!pages || pages.length === 0) return { results: [], entries: [], hasMore: false };
  const results = pages.flatMap((page) => page.results);
  // 条目只挂在第一页，所以直接取第一页的那一份，不用跨页累加。
  const entries = pages[0]?.entries ?? [];
  return { results, entries, hasMore: pages[pages.length - 1]?.nextCursor != null };
}

/**
 * 前缀补全。
 *
 * staleTime 设得很短：补全的结果随输入变化，缓存住只会让人看到旧的建议。
 * 而且它只在输入框聚焦且有关键词时才发请求。
 */
export function useSuggest(q: string) {
  return useQuery<SuggestResponse>({
    queryKey: ["suggest", q],
    queryFn: () => apiGet<SuggestResponse>(`/api/search/suggest?q=${encodeURIComponent(q)}`),
    enabled: q.trim().length > 0,
    staleTime: 10_000,
  });
}

/* ---------- 通知 ---------- */

export function useNotifications(filter: "all" | "unread", enabled = true) {
  return useInfiniteQuery({
    queryKey: ["notifications", filter],
    // 未登录时关掉请求：hooks 必须在 early return 之前调用，
    // 所以「要不要发这个请求」只能靠 enabled 表达，不能在组件里写 if。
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

/**
 * 未读数。
 *
 * C-08 之前它是唯一的更新机制（20 秒轮询）；现在实时在时完全不轮询，
 * 只有 SSE 断开才退回 20 秒 —— 让「实时挂掉」退化成「慢 20 秒」，
 * 而不是「不再更新」。
 */
export function useUnreadCount(enabled: boolean, realtimeConnected = false) {
  return useQuery<UnreadCountResponse>({
    queryKey: ["unread-count"],
    queryFn: () => apiGet<UnreadCountResponse>("/api/notifications/unread-count"),
    enabled,
    /**
     * SSE 连着时不轮询，断了才退回 20 秒轮询。
     *
     * 这是 C-08 的核心收益：实时在时不需要任何轮询；
     * 而实时挂掉时功能仍在（只是延迟回到 20 秒），不是突然不更新了。
     */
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

export function useSubscriptions(enabled: boolean) {
  return useQuery<SubscriptionsResponse>({
    queryKey: ["subscriptions"],
    queryFn: () => apiGet<SubscriptionsResponse>("/api/subscriptions"),
    enabled,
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

export function useAuditLog(enabled: boolean) {
  return useInfiniteQuery({
    queryKey: ["audit"],
    enabled,
    queryFn: async ({ pageParam }: { pageParam: string | undefined }) => {
      const search = new URLSearchParams();
      search.set("limit", "30");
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

/* ---------- 条目 ---------- */

export function useEntries() {
  return useInfiniteQuery({
    queryKey: ["entries"],
    queryFn: async ({ pageParam }: { pageParam: string | undefined }) => {
      const search = new URLSearchParams();
      search.set("limit", "20");
      if (pageParam) search.set("cursor", pageParam);
      return apiGet<EntriesResponse>(`/api/entries?${search.toString()}`);
    },
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage: EntriesResponse) => lastPage.nextCursor ?? undefined,
  });
}

export function flattenEntries(pages: EntriesResponse[] | undefined) {
  if (!pages || pages.length === 0) return { entries: [] as EntryItem[], hasMore: false };
  return {
    entries: pages.flatMap((page) => page.entries),
    hasMore: pages[pages.length - 1]?.nextCursor != null,
  };
}

export function useEntry(slug: string | undefined) {
  return useQuery<EntryDetail>({
    queryKey: ["entry", slug ?? ""],
    queryFn: () => apiGet<EntryDetail>(`/api/entries/${slug}`),
    enabled: Boolean(slug),
  });
}

export function useEntryRevisions(slug: string | undefined, enabled = true) {
  return useQuery<EntryRevisionsResponse>({
    queryKey: ["entry-revisions", slug ?? ""],
    queryFn: () => apiGet<EntryRevisionsResponse>(`/api/entries/${slug}/revisions`),
    enabled: Boolean(slug) && enabled,
  });
}

export function useCreateEntry() {
  const queryClient = useQueryClient();
  return useMutation<{ id: string; slug: string }, unknown, CreateEntryInput>({
    mutationFn: (input) => apiSend("POST", "/api/entries", input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["entries"] });
    },
  });
}

export function useUpdateEntry(slug: string) {
  const queryClient = useQueryClient();
  return useMutation<
    { version: number },
    unknown,
    { title?: string; bodyHtml?: string; status?: "draft" | "published" }
  >({
    mutationFn: (input) => apiSend("PATCH", `/api/entries/${slug}`, input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["entry", slug] });
      void queryClient.invalidateQueries({ queryKey: ["entry-revisions", slug] });
      void queryClient.invalidateQueries({ queryKey: ["entries"] });
    },
  });
}



/* ---------- 成员 ---------- */

export function useProfile(handle: string | undefined) {
  return useQuery<PublicProfile>({
    queryKey: ["profile", handle ?? ""],
    queryFn: () => apiGet<PublicProfile>(`/api/users/${handle}`),
    enabled: Boolean(handle),
  });
}

export function useProfileThreads(handle: string | undefined) {
  return useQuery<ProfileThreadsResponse>({
    queryKey: ["profile-threads", handle ?? ""],
    queryFn: () => apiGet<ProfileThreadsResponse>(`/api/users/${handle}/threads`),
    enabled: Boolean(handle),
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

/**
 * 删板块。
 *
 * 板块下还有主题时后端会拒绝（422），前端不做预判：那一条规则写在服务端，
 * 抄一份到前端只会让两边不一致。
 */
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

/**
 * 合并标签。合并不可撤销，所以页面那边必须走确认弹窗。
 *
 * 合并会改写主题与标签的关系，所以顺带失效主题列表与搜索结果 ——
 * 否则用户会看到「刚合并完，主题上还挂着旧标签」。
 */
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

/**
 * 站点设置。
 *
 * 返回值里带着 catalog：表单的字段、标签、取值范围都由服务端给，
 * 前端不再抄一份，也就不会出现「前端说 60 字，后端说 200 字」。
 */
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
      // 直接把响应写回缓存：服务端返回的就是「改完之后」的完整设置，
      // 再单独取一次只会让表单短暂闪回旧值。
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

/**
 * 后台权限面板。
 *
 * 带关键词时服务端会去全站搜人：不搜的话，想给一个普通成员单独开一项权限，
 * 就只剩「先把角色提到维护者」这一条路，而那一步顺带给了治理权限。
 */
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

/**
 * 站点公开配置。
 *
 * 未登录也要能拿：侧栏标题与注册入口都依赖它，
 * 而这些正是一个人打开首页最先看到的东西。
 */
export function usePublicConfig() {
  return useQuery<PublicConfig>({
    queryKey: ["public-config"],
    queryFn: () => apiGet<PublicConfig>("/api/public/config"),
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

export function useArchiveEntry(slug: string) {
  const queryClient = useQueryClient();
  return useMutation<void, unknown, void>({
    mutationFn: () => apiSend("DELETE", `/api/entries/${slug}`),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["entries"] });
    },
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

export function useUnreadMessages(enabled: boolean) {
  return useQuery<UnreadMessagesResponse>({
    queryKey: ["unread-messages"],
    queryFn: () => apiGet<UnreadMessagesResponse>("/api/messages/unread"),
    enabled,
    refetchInterval: 60_000,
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

/* ---------- 头衔 ---------- */

export function useMyTitles(enabled: boolean) {
  return useQuery<MyTitlesResponse>({
    queryKey: ["my-titles"],
    queryFn: () => apiGet<MyTitlesResponse>("/api/users/me/titles"),
    enabled,
  });
}

export function useAdminTitles(enabled: boolean) {
  return useQuery<AdminTitlesResponse>({
    queryKey: ["admin-titles"],
    queryFn: () => apiGet<AdminTitlesResponse>("/api/admin/titles"),
    enabled,
  });
}

export function useCreateTitle() {
  const queryClient = useQueryClient();
  return useMutation<TitleItem, unknown, {
    slug: string;
    name: string;
    description?: string;
    minPosts: number;
    minLikes: number;
    minDays: number;
    priority: number;
    isActive: boolean;
  }>({
    mutationFn: (input) => apiSend("POST", "/api/admin/titles", input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin-titles"] });
      void queryClient.invalidateQueries({ queryKey: ["my-titles"] });
    },
  });
}

export function useUpdateTitle() {
  const queryClient = useQueryClient();
  return useMutation<TitleItem, unknown, { id: string } & Partial<{
    slug: string;
    name: string;
    description: string | null;
    minPosts: number;
    minLikes: number;
    minDays: number;
    priority: number;
    isActive: boolean;
  }>>({
    mutationFn: ({ id, ...patch }) => apiSend("PATCH", "/api/admin/titles/" + id, patch),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin-titles"] });
      void queryClient.invalidateQueries({ queryKey: ["my-titles"] });
    },
  });
}

export function useDeleteTitle() {
  const queryClient = useQueryClient();
  return useMutation<{ id: string }, unknown, string>({
    mutationFn: (id) => apiSend("DELETE", "/api/admin/titles/" + id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin-titles"] });
      void queryClient.invalidateQueries({ queryKey: ["my-titles"] });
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