/**
 * @提及的解析。
 *
 * 从纯文本里找 @handle。规则收得很紧：
 *   - handle 只允许字母数字下划线（与注册规则一致，见 auth/schema.ts）
 *   - 前面必须是行首或空白：邮箱 user@example.com 里的 @ 不算提及，
 *     否则每个贴邮箱的人都会误通知一个叫 example 的用户
 *   - 后面不能紧跟字母数字，避免 @lin 命中 @linzhiyuan
 *
 * 不解析 HTML：正文里 @ 可能出现在 <a> 的 href 或 class 里，
 * 先转纯文本再扫，比在 HTML 上写正则可靠得多（准则十三的同类判断）。
 */

const MENTION = /(^|\s)@([a-zA-Z0-9_]{3,32})(?![a-zA-Z0-9_])/g;

export function extractMentions(text: string): string[] {
  const found = new Set<string>();
  for (const match of text.matchAll(MENTION)) {
    const handle = match[2];
    if (handle) found.add(handle.toLowerCase());
  }
  return [...found];
}
