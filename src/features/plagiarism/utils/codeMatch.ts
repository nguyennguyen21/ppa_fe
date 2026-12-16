// ---------------------------------------------------------------------------
// So khớp mã nguồn với một trích đoạn tìm được trên Internet.
//
// Khác với trang So sánh (hai bài nộp cùng thang, ghép dòng 1-1), trích đoạn
// nguồn ở đây chỉ là một đoạn ngắn nên không thể ghép dòng tương ứng. Cách làm:
//   - Bỏ từ khóa/kiểu dữ liệu phổ biến (int, for, return, string...) vì chúng
//     có ở mọi tệp và sẽ khiến dòng nào cũng "giống".
//   - Một dòng được coi là giống nguồn khi ≥70% token đặc trưng của dòng xuất
//     hiện trong nguồn; ≥90% là giống mạnh.
//   - Dòng chỉ có dấu (`{`, `}`, `};`...) hoặc toàn từ khóa chung không được
//     tính vào tỉ lệ.
// ---------------------------------------------------------------------------

export const LINE_MATCH_THRESHOLD = 0.7;
export const STRONG_MATCH_THRESHOLD = 0.9;

/** Từ khóa, kiểu dữ liệu và hàm thư viện quá phổ biến để dùng làm bằng chứng. */
const STOP_WORDS = new Set([
  "int", "long", "short", "char", "float", "double", "bool", "boolean", "void",
  "auto", "const", "static", "final", "public", "private", "protected", "class",
  "struct", "enum", "interface", "namespace", "using", "typedef", "template",
  "typename", "virtual", "override", "new", "delete", "this", "self", "super",
  "return", "break", "continue", "if", "else", "switch", "case", "default",
  "for", "while", "do", "try", "catch", "finally", "throw", "throws", "import",
  "from", "include", "package", "def", "elif", "lambda", "pass", "yield",
  "async", "await", "function", "var", "let", "true", "false", "null", "none",
  "undefined", "string", "str", "list", "dict", "set", "map", "vector", "array",
  "printf", "scanf", "cout", "cin", "endl", "main", "print", "println", "system",
  "out", "extends", "implements", "instanceof", "typeof", "with", "not", "and",
  "or", "size", "length", "begin", "end", "push", "pop", "append", "insert",
]);

const QUERY_MAX_LENGTH = 160;

/** Dòng khai báo thư viện/import không phải đoạn code đặc trưng để tìm. */
const QUERY_SKIP = /^\s*(?:#\s*(?:include|define|pragma)|import\b|from\s+\w+\s+import\b|package\b|using\s+namespace\b|\/\/|\/\*|\*)/;

export const normalizeLine = (line: string) => line.trim().replace(/\s+/g, " ");

export function tokenize(text: string): string[] {
  return text.toLowerCase().split(/[^a-z0-9_]+/g).filter(Boolean);
}

/** Token đủ dài và không phải từ khóa phổ biến — mới đáng dùng làm bằng chứng. */
export const isDistinctive = (token: string) => token.length >= 3 && !STOP_WORDS.has(token);

export interface ComparedLine {
  text: string;
  /** Số token đặc trưng (không trùng lặp) của dòng. */
  distinctive: number;
  /** Tỉ lệ token đặc trưng của dòng có trong nguồn (0..1). */
  coverage: number;
  /** Dòng có nội dung để đối chiếu (có ít nhất một token đặc trưng). */
  content: boolean;
}

export interface SourceComparison {
  localLines: ComparedLine[];
  /** Token đặc trưng xuất hiện ở cả mã người dùng và nguồn — dùng để tô bên nguồn. */
  sharedTokens: Set<string>;
  totalDistinctive: number;
  matchedDistinctive: number;
  matchedLines: number;
  contentLines: number;
  /** % dòng có nội dung được coi là giống nguồn. */
  percent: number;
}

/**
 * Đối chiếu mã người dùng với trích đoạn nguồn ở mức token.
 *
 * @param code mã nguồn người dùng dán vào (nhiều dòng)
 * @param source trích đoạn lấy từ nguồn công khai (thường chỉ một đoạn ngắn)
 */
export function compareWithSource(code: string, source: string): SourceComparison {
  const sourceTokens = new Set(tokenize(source).filter(isDistinctive));
  const sharedTokens = new Set<string>();
  const localDistinct = new Set<string>();

  let matchedLines = 0;
  let contentLines = 0;

  const localLines = code.split("\n").map<ComparedLine>((text) => {
    const tokens = [...new Set(tokenize(text).filter(isDistinctive))];
    if (tokens.length === 0) {
      return { text, distinctive: 0, coverage: 0, content: false };
    }
    tokens.forEach((token) => localDistinct.add(token));
    const shared = tokens.filter((token) => sourceTokens.has(token));
    shared.forEach((token) => sharedTokens.add(token));
    contentLines += 1;
    const coverage = shared.length / tokens.length;
    if (coverage >= LINE_MATCH_THRESHOLD) matchedLines += 1;
    return { text, distinctive: tokens.length, coverage, content: true };
  });

  // Tỉ lệ tổng tính trên token khác nhau để không phụ thuộc số dòng lặp lại.
  return {
    localLines,
    sharedTokens,
    totalDistinctive: localDistinct.size,
    matchedDistinctive: sharedTokens.size,
    matchedLines,
    contentLines,
    percent: contentLines === 0 ? 0 : Math.round((matchedLines / contentLines) * 100),
  };
}

export interface QuerySuggestion {
  /** Số dòng (1-based) trong mã người dùng. */
  line: number;
  text: string;
}

/**
 * Gợi ý dòng đặc trưng nhất để dùng làm truy vấn tìm kiếm: nhiều token riêng
 * (tên biến, hàm) và không quá dài so với giới hạn của nhà cung cấp tìm kiếm.
 */
export function suggestQueryLine(code: string, maxLength = QUERY_MAX_LENGTH): QuerySuggestion | null {
  const lines = code.split("\n");
  let best: { line: number; text: string; score: number } | null = null;

  for (let i = 0; i < lines.length; i += 1) {
    const text = normalizeLine(lines[i] ?? "");
    if (text.length < 8 || text.length > maxLength) continue;
    if (QUERY_SKIP.test(text)) continue;
    const distinctive = new Set(tokenize(text).filter(isDistinctive)).size;
    if (distinctive < 2) continue;
    const score = distinctive * 100 + Math.min(text.length, maxLength);
    if (!best || score > best.score) best = { line: i + 1, text, score };
  }
  if (best) return { line: best.line, text: best.text };

  // Không có dòng đặc trưng → lấy dòng dài nhất còn dùng được làm truy vấn.
  let fallback: QuerySuggestion | null = null;
  for (let i = 0; i < lines.length; i += 1) {
    const text = normalizeLine(lines[i] ?? "");
    if (tokenize(text).length < 2) continue;
    if (!fallback || text.length > fallback.text.length) {
      fallback = { line: i + 1, text: text.slice(0, maxLength) };
    }
  }
  return fallback;
}
