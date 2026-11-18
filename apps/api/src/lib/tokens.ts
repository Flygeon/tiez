import { cut, load } from "@node-rs/jieba";

/**
 * 中文分词。
 *
 * PostgreSQL 内置的 tsvector 解析器按空白与标点切词，碰到中文整句会当成一个词，
 * 所以「表单状态」这样的查询永远匹配不到「把表单状态从 Redux 挪回 URL」这句话。
 * 做法是在写入时用 jieba 切好、用空格连起来存进 title_tokens / body_tokens，
 * 再交给 to_tsvector('simple', ...) 建索引；查询时用同一套分词切查询串。
 *
 * 不用 zhparser 是因为它需要在数据库侧编译 C 扩展，部署成本比这高得多。
 */

// 词典只需要加载一次，进程内共享。放在模块顶层，第一次 import 时完成。
load();

/**
 * tsvector 的位置上限是 16383，超过就整条失败。
 * 60000 字符的正文切出来可能有两万多个词，所以按词数截断。
 * 截断是安全的：被截掉的尾部对搜索召回的影响远小于「写入直接报错」。
 */
const MAX_TOKENS = 12000;

const CJK = /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]/;
const WORD = /[\p{L}\p{N}]/u;

/**
 * 把一个词归一化。
 *
 * - 纯标点、纯空白 → 丢掉（tsvector 会自己处理标点，但先丢掉能少传一半数据）
 * - 拉丁词统一小写（搜索不区分大小写，存大写会让 Redux/redux 变成两个词）
 * - 中文保持原样（分词结果本身就是词，没有大小写）
 */
function normalize(token: string): string | null {
  const trimmed = token.trim();
  if (trimmed.length === 0) return null;

  // 至少要有一个字母或数字，否则是纯标点。
  if (!WORD.test(trimmed)) return null;

  // 中文不做大小写折叠（没有大小写），其余一律 toLowerCase。
  if (CJK.test(trimmed)) return trimmed;
  return trimmed.toLowerCase();
}

/**
 * 把一段文本切成空格分隔的词序列，供 tsvector 使用。
 *
 * 返回的是「已经可以直接喂给 to_tsvector('simple', $1)」的字符串，
 * 不是数组 —— 调用方存进数据库的就是这个串，转换只在这里发生一次。
 */
export function tokenizeForSearch(text: string): string {
  if (!text) return "";

  const tokens: string[] = [];

  // cut 的第二个参数是 HMM（新词发现）。开启它，"挪回" 这类词典里没有的
  // 组合也能被切成一个词，代价是偶尔会把两个词粘在一起。对搜索召回来说值得。
  for (const raw of cut(text, true)) {
    const token = normalize(raw);
    if (token === null) continue;
    tokens.push(token);
    if (tokens.length >= MAX_TOKENS) break;
  }

  return tokens.join(" ");
}

/**
 * 查询串的分词。
 *
 * 和写入走同一套分词器，否则「表单状态」写入时切成 ["表单","状态"]、
 * 查询时切成 ["表单状态"]，永远匹配不上。这个一致性是整条检索链的前提。
 */
export function tokenizeQuery(query: string): string {
  return tokenizeForSearch(query);
}
