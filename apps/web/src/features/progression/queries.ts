import { useMutation, useQuery, useQueryClient } from "@tanstack/preact-query";
import { apiGet, apiSend } from "@/lib/api";

export interface MatrixRow {
  id: string;
  label: string;
  hint?: string;
  cells: Record<string, string>;
  highlightFrom?: number;
}

export interface MatrixGroup {
  id: string;
  title: string;
  rows: MatrixRow[];
}

export interface ProgressionMatrixResponse {
  viewerLevel: number | null;
  levels: Array<{ level: number; name: string; description: string; minPoints: number }>;
  groups: MatrixGroup[];
}

export interface QuestItem {
  id: string;
  slug: string;
  title: string;
  period: "daily" | "weekly";
  metric: string;
  target: number;
  progress: number;
  completed: boolean;
  claimed: boolean;
  rewardPoints: number;
  actionHref: string;
  actionLabel: string;
}

export interface AchievementItem {
  id: string;
  slug: string;
  title: string;
  description: string;
  category: "post" | "interact" | "streak" | "rare";
  tier: "bronze" | "silver" | "gold";
  metric: string;
  target: number;
  current: number;
  rewardPoints: number;
  unlocked: boolean;
  unlockedAt: string | null;
  pinned: boolean;
}

export interface ProgressionLevelNode {
  level: number;
  name: string;
  description: string;
  minPoints: number;
  reached: boolean;
  groups: Array<{
    conditions: Array<{
      type: string;
      label: string;
      target: number;
      current: number;
      met: boolean;
    }>;
  }>;
}

export interface ProgressionOverviewResponse {
  currentLevel: number;
  levelName: string;
  points?: { balance: number; totalEarned: number };
  nextLevel: ProgressionLevelNode | null;
  levels: ProgressionLevelNode[];
  stats: {
    postCount: number;
    threadCount: number;
    receivedLikes: number;
    accountAgeDays: number;
    readThreadCount: number;
    readSeconds: number;
  };
  quests: QuestItem[];
  achievements: AchievementItem[];
  pinnedCount: number;
  recentRewards: Array<{
    id: string;
    amount: number;
    type: string;
    description: string | null;
    createdAt: string;
  }>;
}

export interface UserPublicAchievementsResponse {
  totalUnlocked: number;
  /** 成就墙：全部启用中的成就，未解锁的 unlockedAt 为 null */
  all: Array<{
    id: string;
    title: string;
    description: string;
    category: string;
    tier: string;
    unlockedAt: string | null;
  }>;
  pinned: Array<{
    id: string;
    slug: string;
    title: string;
    description: string;
    category: string;
    tier: string;
    unlockedAt: string;
  }>;
}

export interface AdminProgressionResponse {
  quests: Array<{
    id: string;
    slug: string;
    title: string;
    period: "daily" | "weekly";
    metric: string;
    target: number;
    rewardPoints: number;
    actionHref: string;
    actionLabel: string;
    isActive: boolean;
    sortOrder: number;
  }>;
  achievements: Array<{
    id: string;
    slug: string;
    title: string;
    description: string;
    category: "post" | "interact" | "streak" | "rare";
    tier: "bronze" | "silver" | "gold";
    metric: string;
    target: number;
    rewardPoints: number;
    isActive: boolean;
    sortOrder: number;
  }>;
  matrixGroups: MatrixGroup[];
  levels: Array<{ level: number; name: string; description: string }>;
  questMetrics: Record<string, string>;
  achievementMetrics: Record<string, string>;
}

export function useProgressionMatrix() {
  return useQuery<ProgressionMatrixResponse>({
    queryKey: ["progression-matrix"],
    queryFn: () => apiGet<ProgressionMatrixResponse>("/api/progression/matrix"),
    staleTime: 60_000,
  });
}

export function useProgressionOverview(enabled: boolean) {
  return useQuery<ProgressionOverviewResponse>({
    queryKey: ["progression-overview"],
    queryFn: () => apiGet<ProgressionOverviewResponse>("/api/progression/overview"),
    enabled,
    staleTime: 15_000,
  });
}

export function useClaimQuest() {
  const queryClient = useQueryClient();
  return useMutation<{ claimedAt: string; rewardPoints: number }, unknown, string>({
    mutationFn: (questId) => apiSend("POST", `/api/progression/quests/${questId}/claim`),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["progression-overview"] });
      void queryClient.invalidateQueries({ queryKey: ["currency-wallet"] });
      void queryClient.invalidateQueries({ queryKey: ["currency-transactions"] });
    },
  });
}

export function usePinAchievement() {
  const queryClient = useQueryClient();
  return useMutation<{ pinned: boolean }, unknown, { id: string; pinned: boolean }>({
    mutationFn: ({ id, pinned }) =>
      apiSend("PUT", `/api/progression/achievements/${id}/pin`, { pinned }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["progression-overview"] });
      void queryClient.invalidateQueries({ queryKey: ["user-achievements"] });
    },
  });
}

export function useUserAchievements(handle: string | undefined) {
  return useQuery<UserPublicAchievementsResponse>({
    queryKey: ["user-achievements", handle ?? ""],
    queryFn: () => apiGet<UserPublicAchievementsResponse>(`/api/users/${handle}/achievements`),
    enabled: Boolean(handle),
    staleTime: 60_000,
  });
}

export function useAdminProgression(enabled: boolean) {
  return useQuery<AdminProgressionResponse>({
    queryKey: ["admin-progression"],
    queryFn: () => apiGet<AdminProgressionResponse>("/api/admin/progression"),
    enabled,
  });
}

export function useSaveAdminQuest(id: string | null) {
  const queryClient = useQueryClient();
  return useMutation<unknown, unknown, Record<string, unknown>>({
    mutationFn: (body) =>
      id
        ? apiSend("PATCH", `/api/admin/progression/quests/${id}`, body)
        : apiSend("POST", "/api/admin/progression/quests", body),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin-progression"] });
      void queryClient.invalidateQueries({ queryKey: ["progression-overview"] });
    },
  });
}

export function useDeleteAdminQuest() {
  const queryClient = useQueryClient();
  return useMutation<void, unknown, string>({
    mutationFn: (id) => apiSend("DELETE", `/api/admin/progression/quests/${id}`),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin-progression"] });
      void queryClient.invalidateQueries({ queryKey: ["progression-overview"] });
    },
  });
}

export function useSaveAdminAchievement(id: string | null) {
  const queryClient = useQueryClient();
  return useMutation<unknown, unknown, Record<string, unknown>>({
    mutationFn: (body) =>
      id
        ? apiSend("PATCH", `/api/admin/progression/achievements/${id}`, body)
        : apiSend("POST", "/api/admin/progression/achievements", body),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin-progression"] });
      void queryClient.invalidateQueries({ queryKey: ["progression-overview"] });
    },
  });
}

export function useDeleteAdminAchievement() {
  const queryClient = useQueryClient();
  return useMutation<void, unknown, string>({
    mutationFn: (id) => apiSend("DELETE", `/api/admin/progression/achievements/${id}`),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin-progression"] });
      void queryClient.invalidateQueries({ queryKey: ["progression-overview"] });
    },
  });
}

export function useSaveAdminMatrix() {
  const queryClient = useQueryClient();
  return useMutation<
    unknown,
    unknown,
    { levelDescriptions: Array<{ level: number; description: string }>; groups: MatrixGroup[] }
  >({
    mutationFn: (body) => apiSend("PUT", "/api/admin/progression/matrix", body),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin-progression"] });
      void queryClient.invalidateQueries({ queryKey: ["progression-matrix"] });
    },
  });
}
