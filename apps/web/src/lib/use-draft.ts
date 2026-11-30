import { useEffect, useState } from "react";

const STORAGE_PREFIX = "tiez:draft:";

function readStorage(key: string): string {
  try {
    return window.localStorage.getItem(STORAGE_PREFIX + key) ?? "";
  } catch {
    return "";
  }
}

function writeStorage(key: string, value: string): void {
  try {
    if (value.trim() === "") {
      window.localStorage.removeItem(STORAGE_PREFIX + key);
    } else {
      window.localStorage.setItem(STORAGE_PREFIX + key, value);
    }
  } catch {
    // 隐私模式或配额满时静默降级为纯内存状态。
  }
}

/**
 * 本地草稿自动保存：写入防抖 400ms，存在未提交内容时拦截页面关闭/刷新。
 * 传 fallback 用于编辑已有内容时仅在无草稿时回填初始值。
 */
export function useDraft(key: string, fallback = "") {
  const [value, setValue] = useState<string>(() => {
    const saved = readStorage(key);
    return saved !== "" ? saved : fallback;
  });

  useEffect(() => {
    const saved = readStorage(key);
    setValue(saved !== "" ? saved : fallback);
  }, [key, fallback]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (value === fallback) {
        writeStorage(key, "");
      } else {
        writeStorage(key, value);
      }
    }, 400);
    return () => window.clearTimeout(timer);
  }, [key, value, fallback]);

  useEffect(() => {
    const dirty = value.trim() !== "" && value !== fallback;
    if (!dirty) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [value, fallback]);

  function clearDraft() {
    writeStorage(key, "");
  }

  return [value, setValue, clearDraft] as const;
}
