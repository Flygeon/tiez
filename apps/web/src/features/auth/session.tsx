import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { apiGet, apiSend, resetCsrfToken } from "@/lib/api";
import type { AuthResponse, MeResponse, SessionUser } from "@/lib/types";

/** cookie 是 httpOnly，前端读不到；「是否登录」只能问服务端，由本 provider 问一次并缓存 */

export interface SessionContextValue {
  user: SessionUser | null;
  /** 首次询问还没回来。此时不该把「未登录」当成结论。 */
  isPending: boolean;
  login: (identifier: string, password: string) => Promise<void>;
  register: (input: RegisterInput) => Promise<void>;
  logout: () => Promise<void>;
  /** 服务端返回了新的用户对象时用它覆盖（改资料、改密码后）。 */
  setUser: (user: SessionUser | null) => void;
  /** 有没有某项权限。未登录恒为 false。 */
  can: (capability: string) => boolean;
}

export interface RegisterInput {
  handle: string;
  displayName: string;
  email: string;
  password: string;
  /** 仅「邀请注册」模式的站点需要；其它模式不传，服务端也不看。 */
  inviteCode?: string;
}

const SessionContext = createContext<SessionContextValue | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [isPending, setIsPending] = useState(true);

  /** 未登录时 /api/auth/me 返回 200 + user: null 而非 401，所以只有一条成功路径 */
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const data = await apiGet<MeResponse>("/api/auth/me");
        if (!cancelled) setUser(data.user);
      } catch {
        // 会话过期或服务端不可用都按未登录处理，不弹错误
        if (!cancelled) setUser(null);
      } finally {
        if (!cancelled) setIsPending(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const value = useMemo<SessionContextValue>(
    () => ({
      user,
      isPending,
      /* 登录/登出后必须丢弃 CSRF 令牌缓存：令牌绑在会话 secret 上，旧令牌写请求全 403 */
      login: async (identifier, password) => {
        resetCsrfToken();
        const data = await apiSend<AuthResponse>("POST", "/api/auth/login", {
          identifier,
          password,
        });
        setUser(data.user);
      },
      register: async (input) => {
        const data = await apiSend<AuthResponse>("POST", "/api/auth/register", input);
        setUser(data.user);
      },
      logout: async () => {
        resetCsrfToken();
        await apiSend<void>("POST", "/api/auth/logout");
        // 服务端登出永远成功：本地也必须清掉，否则界面留着不存在的登录态
        setUser(null);
      },
      setUser,
      can: (capability) => user?.capabilities.includes(capability) ?? false,
    }),
    [user, isPending],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionContextValue {
  const value = useContext(SessionContext);
  if (!value) {
    throw new Error("useSession 必须在 <SessionProvider> 内部使用。");
  }
  return value;
}
