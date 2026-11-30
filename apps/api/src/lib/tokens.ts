import { cut, load } from "@node-rs/jieba";

/** PostgreSQL 的 tsvector 解析器把整句中文当一个词，所以在写入时用 jieba 切好存进 *_tokens */

// 词典只需要加载一次，进程内共享。放在模块顶层，第一次 import 时完成。
load();

/** tsvector 的位置上限是 16383，超过整条失败，所以按词数截断到 12000 */
const MAX_TOKENS = 12000;

const CJK = /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]/;
const WORD = /[\p{L}\p{N}]/u;

/** 纯标点丢掉、拉丁词统一小写、中文保持原样：分词结果本身就是词，没有大小写 */
function normalize(token: string): string | null {
  const trimmed = token.trim();
  if (trimmed.length === 0) return null;

  // 至少要有一个字母或数字，否则是纯标点。
  if (!WORD.test(trimmed)) return null;

  // 中文不做大小写折叠（没有大小写），其余一律 toLowerCase。
  if (CJK.test(trimmed)) return trimmed;
  return trimmed.toLowerCase();
}

/** 返回空格分隔的字符串而不是数组：调用方存进库的就是这个串，转换只在这里发生一次 */
export function tokenizeForSearch(text: string): string {
  if (!text) return "";

  const tokens: string[] = [];

  // cut 第二参数是 HMM 新词发现："挪回" 这类词典里没有的组合也能被切成一个词
  for (const raw of cut(text, true)) {
    const token = normalize(raw);
    if (token === null) continue;
    tokens.push(token);
    if (tokens.length >= MAX_TOKENS) break;
  }

  return tokens.join(" ");
}

/** 查询与写入必须走同一套分词器，否则同一句话在两边切成不同的词，永远匹配不上 */
export function tokenizeQuery(query: string): string {
  return tokenizeForSearch(query);
}
