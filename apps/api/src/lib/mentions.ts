/** 只从纯文本里找 @handle，前面必须是行首或空白：否则邮箱 user@example.com 会误通知 example */

const MENTION = /(^|\s)@([a-zA-Z0-9_]{3,32})(?![a-zA-Z0-9_])/g;

export function extractMentions(text: string): string[] {
  const found = new Set<string>();
  for (const match of text.matchAll(MENTION)) {
    const handle = match[2];
    if (handle) found.add(handle.toLowerCase());
  }
  return [...found];
}
