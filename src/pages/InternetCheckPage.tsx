import { useEffect, useMemo, useRef, useState } from "react";
import type { RefObject } from "react";
import { Link } from "react-router-dom";
import {
  FaArrowUpRightFromSquare,
  FaCode,
  FaCodeCompare,
  FaFileArrowUp,
  FaGlobe,
  FaMagnifyingGlass,
  FaWandMagicSparkles,
} from "react-icons/fa6";

import { api, type InternetQuerySearchResponseDto } from "../lib/api";
import { detectLanguage, languageLabel } from "../features/plagiarism/utils/aiClassify";
import {
  LINE_MATCH_THRESHOLD,
  STRONG_MATCH_THRESHOLD,
  compareWithSource,
  normalizeLine,
  suggestQueryLine,
  type ComparedLine,
} from "../features/plagiarism/utils/codeMatch";
import { useBackendData } from "../shared/hook/backend-data-context";
import { useToast } from "../shared/Components/UI/feedback/Toast";

type QueryMatch = NonNullable<InternetQuerySearchResponseDto["matches"]>[number];

const TOP_K_OPTIONS = [3, 5, 10, 15];
const LINE_H = 20; // khớp leading-5

/** Lỗi HTTP 503/429 của backend → câu giải thích dễ hiểu hơn. */
function describeSearchError(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  if (message.includes("503")) {
    return "Tìm kiếm Internet đang tắt trên backend. Bật ppa.internet-search.enabled và cấu hình token provider rồi thử lại.";
  }
  if (message.includes("429")) {
    return "Đã chạm giới hạn truy vấn của nguồn tìm kiếm. Chờ một lát rồi thử lại.";
  }
  if (message.includes("401") || message.includes("403")) {
    return "Backend từ chối truy vấn (HTTP 401/403). Đăng nhập lại hoặc kiểm tra quyền gọi API tìm kiếm.";
  }
  return message || "Không thể tìm kiếm trên Internet.";
}

const matchScore = (match: QueryMatch | null) =>
  match?.similarityScore != null ? Math.round(match.similarityScore) : null;

const matchLabel = (match: QueryMatch, index: number) => {
  const score = matchScore(match);
  const name = match.repositoryName || match.filePath || `Kết quả ${index + 1}`;
  return `${match.provider ?? "Internet"} · ${name}${score != null ? ` · ${score}%` : ""}`;
};

/** Khung mã chỉ đọc, tô dòng có tỉ lệ token trùng nguồn cao. */
function CodePane({
  lines,
  queryLine,
  scrollRef,
  onLineClick,
}: {
  lines: ComparedLine[];
  queryLine: number | null;
  scrollRef?: RefObject<HTMLDivElement | null>;
  onLineClick?: (line: number) => void;
}) {
  return (
    <div ref={scrollRef} className="max-h-[440px] overflow-auto overscroll-contain bg-[#fbfbfa]">
      <div style={{ width: "max-content", minWidth: "100%" }}>
        {lines.map((line, index) => {
          const matched = line.content && line.coverage >= LINE_MATCH_THRESHOLD;
          const strong = line.content && line.coverage >= STRONG_MATCH_THRESHOLD;
          const isQuery = queryLine === index + 1;
          return (
            <button
              key={index}
              type="button"
              onClick={() => onLineClick?.(index + 1)}
              disabled={!onLineClick}
              className={`flex w-full font-mono text-[12.5px] leading-5 ${
                onLineClick ? "cursor-pointer hover:brightness-[0.98]" : "text-left"
              }`}
              style={{
                height: LINE_H,
                background: matched
                  ? strong
                    ? "var(--cmp-a-strong)"
                    : "var(--cmp-a-weak)"
                  : undefined,
                boxShadow: isQuery ? "inset 0 0 0 2px #b45309" : undefined,
              }}
              title={line.content ? `${Math.round(line.coverage * 100)}% token đặc trưng trùng nguồn` : undefined}
            >
              <span
                className="sticky left-0 w-12 shrink-0 select-none border-r border-stone-200/70 bg-[#fbfbfa] px-2 text-right text-stone-500"
                aria-hidden
              >
                {index + 1}
              </span>
              <span className="whitespace-pre px-3 text-left text-stone-900">{line.text || " "}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Trích đoạn nguồn, tô các token đặc trưng cũng xuất hiện trong code sinh viên. */
function SourceExcerpt({
  excerpt,
  sharedTokens,
}: {
  excerpt: string;
  sharedTokens: Set<string>;
}) {
  if (!excerpt.trim()) {
    return (
      <div className="flex h-[220px] flex-col items-center justify-center gap-1 px-6 text-center">
        <FaGlobe className="text-stone-300" size={20} />
        <p className="text-sm font-semibold text-stone-800">Chưa có code Internet</p>
        <p className="max-w-sm text-xs leading-relaxed text-stone-600">
          Tìm một dòng code của sinh viên ở phía trên, rồi chọn một nguồn để hiển thị ở đây.
        </p>
      </div>
    );
  }
  return (
    <div className="max-h-[440px] overflow-auto overscroll-contain bg-[#fbfbfa] px-3 py-3">
      <p className="whitespace-pre-wrap break-words font-mono text-[12.5px] leading-5 text-stone-800">
        {excerpt.split(/([A-Za-z_][A-Za-z0-9_]*)/g).map((part, index) =>
          index % 2 === 1 && sharedTokens.has(part.toLowerCase()) ? (
            <mark
              key={index}
              className="rounded-sm bg-emerald-200/80 px-0.5 text-emerald-950 dark:bg-emerald-500/30 dark:text-emerald-100"
            >
              {part}
            </mark>
          ) : (
            <span key={index}>{part}</span>
          ),
        )}
      </p>
    </div>
  );
}

export default function InternetCheckPage() {
  const toast = useToast();
  const { submissions, getSnippetCode } = useBackendData();

  const [pickedId, setPickedId] = useState("");
  const submissionId = pickedId || submissions[0]?.id || "";
  const submission = submissions.find((item) => item.id === submissionId) ?? null;

  const [code, setCode] = useState("");
  const [codeStatus, setCodeStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");
  /** Truy vấn do người dùng nhập/chọn; null = đang dùng dòng gợi ý tự động. */
  const [manualQuery, setManualQuery] = useState<string | null>(null);
  const [queryLine, setQueryLine] = useState<number | null>(null);
  const [topK, setTopK] = useState(5);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<InternetQuerySearchResponseDto | null>(null);
  const [selected, setSelected] = useState<number | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const localScrollRef = useRef<HTMLDivElement>(null);

  // Nạp code thật của bài nộp đang chọn từ backend.
  useEffect(() => {
    if (!submissionId) {
      setCode("");
      setCodeStatus("idle");
      return;
    }
    let cancelled = false;
    setCodeStatus("loading");
    getSnippetCode(submissionId)
      .then((text) => {
        if (cancelled) return;
        if (text == null) {
          setCode("");
          setCodeStatus("error");
          return;
        }
        setCode(text);
        setCodeStatus("ready");
      })
      .catch(() => {
        if (cancelled) return;
        setCode("");
        setCodeStatus("error");
      });
    return () => {
      cancelled = true;
    };
  }, [submissionId, getSnippetCode]);

  useEffect(() => () => abortRef.current?.abort(), []);

  const detected = useMemo(() => detectLanguage(code), [code]);
  const suggestion = useMemo(() => suggestQueryLine(code), [code]);
  const query = manualQuery ?? suggestion?.text ?? "";
  const activeLine = manualQuery == null ? suggestion?.line ?? null : queryLine;
  const lineCount = code === "" ? 0 : code.split("\n").length;

  const matches = result?.matches ?? [];
  const activeMatch: QueryMatch | null = selected != null ? matches[selected] ?? null : null;

  const comparison = useMemo(
    () => compareWithSource(code, activeMatch?.matchedExcerpt ?? ""),
    [activeMatch, code],
  );

  const firstMatchedLine = comparison.localLines.findIndex(
    (line) => line.content && line.coverage >= LINE_MATCH_THRESHOLD,
  );
  useEffect(() => {
    const element = localScrollRef.current;
    if (!element) return;
    element.scrollTop = firstMatchedLine > 0 ? Math.max(0, firstMatchedLine * LINE_H - LINE_H * 2) : 0;
  }, [activeMatch, firstMatchedLine]);

  const changeSubmission = (id: string) => {
    abortRef.current?.abort();
    abortRef.current = null;
    setPickedId(id);
    setManualQuery(null);
    setQueryLine(null);
    setLoading(false);
    setError(null);
    setResult(null);
    setSelected(null);
  };

  const useCodeLine = (line: number) => {
    const text = normalizeLine(code.split("\n")[line - 1] ?? "");
    if (!text) return;
    setManualQuery(text);
    setQueryLine(line);
  };

  const applySuggestion = () => {
    if (!suggestion) {
      toast.info("Chưa có dòng phù hợp", "Bài nộp này chưa có dòng code đủ đặc trưng để tìm kiếm.");
      return;
    }
    setManualQuery(suggestion.text);
    setQueryLine(suggestion.line);
  };

  const runSearch = async () => {
    const q = query.trim();
    if (!q) {
      setError("Chọn hoặc nhập một dòng code để tìm trên Internet.");
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);
    setError(null);
    setResult(null);
    setSelected(null);

    try {
      const response = await api.searchInternetCodeByQuery(q, {
        language: detected === "unknown" ? undefined : detected,
        topK,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      setResult(response);
      setSelected((response.matches ?? []).length > 0 ? 0 : null);
    } catch (err) {
      if (controller.signal.aborted) return;
      setError(describeSearchError(err));
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setLoading(false);
      }
    }
  };

  const cancelSearch = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setLoading(false);
    setError("Đã huỷ tìm kiếm.");
  };

  const tokenPercent =
    comparison.totalDistinctive > 0
      ? Math.round((comparison.matchedDistinctive / comparison.totalDistinctive) * 100)
      : 0;
  const detectedLanguage = detected === "unknown" ? submission?.language || "—" : languageLabel[detected];

  const header = (
    <div className="flex flex-wrap items-end justify-between gap-4 border-b border-stone-200/80 pb-6">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-stone-600">
          PPA / Kiểm tra Internet
        </p>
        <h1 className="mt-2 flex items-center gap-2 font-serif text-3xl font-semibold tracking-tight text-stone-900 md:text-4xl">
          <FaGlobe className="text-stone-600" /> Kiểm tra mã nguồn trên Internet
        </h1>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-stone-600">
          Chọn một bài nộp trong hệ thống, dùng một dòng code đặc trưng làm truy vấn rồi đối chiếu
          song song với mã công khai trên GitHub, GitLab và Stack Overflow. Kết quả chỉ là dấu hiệu
          tham khảo, cần xác minh trước khi kết luận.
        </p>
      </div>
      <Link
        to="/compare"
        className="inline-flex items-center gap-2 rounded-xl border border-stone-200 bg-white px-4 py-2.5 text-sm font-semibold text-stone-800 shadow-sm transition hover:-translate-y-0.5 hover:border-stone-300 hover:shadow-md"
        style={{ borderRadius: 12 }}
      >
        <FaCodeCompare className="text-stone-500" /> So sánh hai bài nộp
      </Link>
    </div>
  );

  // Chưa có dữ liệu quét → không có code sinh viên để đối chiếu.
  if (submissions.length === 0) {
    return (
      <div className="space-y-8">
        {header}
        <div
          className="rounded-xl border border-dashed border-stone-200 bg-white px-6 py-12 text-center shadow-sm"
          style={{ borderRadius: 12 }}
        >
          <FaFileArrowUp className="mx-auto text-stone-300" size={24} />
          <p className="mt-3 font-serif text-xl font-semibold text-stone-900">
            Chưa có bài nộp trong hệ thống
          </p>
          <p className="mx-auto mt-1 max-w-md text-sm leading-relaxed text-stone-600">
            Nạp và quét bài nộp trước, sau đó quay lại trang này để đối chiếu code của sinh viên với
            mã nguồn công khai trên Internet.
          </p>
          <Link
            to="/upload"
            className="mt-4 inline-flex items-center gap-2 rounded-xl bg-stone-900 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:-translate-y-0.5 hover:bg-stone-800 hover:shadow-md"
          >
            <FaFileArrowUp /> Nạp bài nộp
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      {header}

      {/* Bài nộp + truy vấn */}
      <section
        className="rounded-xl border border-stone-200 bg-white p-5 shadow-sm"
        style={{ borderRadius: 12 }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-stone-900">
            <FaCode className="text-stone-500" /> 1. Bài nộp và truy vấn
          </h2>
          <span className="flex flex-wrap items-center gap-2 text-xs text-stone-600">
            <span className="rounded-full bg-stone-100 px-2 py-0.5 font-semibold text-stone-600">
              {detectedLanguage}
            </span>
            <span>{lineCount} dòng</span>
          </span>
        </div>

        <div className="mt-3 flex flex-col gap-3 md:flex-row md:items-center">
          <select
            value={submissionId}
            onChange={(event) => changeSubmission(event.target.value)}
            className="min-w-0 flex-1 rounded-xl border border-stone-300 bg-white px-3 py-2.5 text-sm text-stone-800 shadow-sm transition focus:border-stone-900 focus:outline-none focus:ring-2 focus:ring-amber-200"
            aria-label="Chọn bài nộp trong hệ thống"
          >
            {submissions.map((item) => (
              <option key={item.id} value={item.id}>
                {item.fileName} — {item.studentName} · {item.similarity}%
              </option>
            ))}
          </select>
          <span className="text-xs text-stone-500 md:max-w-[260px]">
            {submission
              ? `${submission.studentCode || "—"} · Lớp ${submission.className || "—"} · ${submission.label === "plagiarism" ? "Cần xem lại" : submission.label === "suspicious" ? "Nghi ngờ" : "Không có dấu hiệu"}`
              : ""}
          </span>
        </div>

        <div className="mt-3 flex flex-col gap-2 sm:flex-row">
          <input
            type="text"
            value={query}
            onChange={(event) => {
              setManualQuery(event.target.value);
              setQueryLine(null);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") void runSearch();
            }}
            placeholder="Dòng code hoặc từ khóa đặc trưng của bài nộp…"
            className="min-w-0 flex-1 rounded-xl border border-stone-300 bg-white px-3 py-2.5 font-mono text-sm text-stone-800 shadow-sm transition focus:border-stone-900 focus:outline-none focus:ring-2 focus:ring-amber-200"
            aria-label="Truy vấn tìm mã nguồn trên Internet"
          />
          <select
            value={topK}
            onChange={(event) => setTopK(Number(event.target.value))}
            className="rounded-xl border border-stone-300 bg-white px-3 py-2.5 text-sm text-stone-800 shadow-sm transition focus:border-stone-900 focus:outline-none focus:ring-2 focus:ring-amber-200"
            aria-label="Số kết quả tối đa"
          >
            {TOP_K_OPTIONS.map((k) => (
              <option key={k} value={k}>
                Top {k}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => void runSearch()}
            disabled={loading || query.trim() === "" || codeStatus !== "ready"}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-stone-900 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:-translate-y-0.5 hover:bg-stone-800 hover:shadow-md disabled:translate-y-0 disabled:opacity-40"
          >
            <FaMagnifyingGlass />
            {loading ? "Đang tìm…" : "Tìm trên Internet"}
          </button>
          {loading && (
            <button
              type="button"
              onClick={cancelSearch}
              className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm font-semibold text-amber-800 shadow-sm transition hover:bg-amber-100"
            >
              Huỷ
            </button>
          )}
        </div>

        <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-stone-600">
          <button
            type="button"
            onClick={applySuggestion}
            className="inline-flex items-center gap-1.5 rounded-lg border border-stone-200 bg-white px-2 py-1 font-semibold text-stone-700 shadow-sm transition hover:border-stone-300 hover:bg-stone-50"
          >
            <FaWandMagicSparkles /> Gợi ý dòng đặc trưng
          </button>
          {activeLine != null && (
            <span className="rounded-full bg-amber-50 px-2 py-0.5 font-semibold text-amber-800 ring-1 ring-amber-200">
              Dòng {activeLine}
            </span>
          )}
          <span>Bấm vào một dòng trong khung code sinh viên để dùng dòng đó làm truy vấn.</span>
        </div>

        {error && (
          <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
            {error}
          </p>
        )}
        {codeStatus === "error" && (
          <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
            Không tải được nội dung code của bài nộp này từ backend.
          </p>
        )}
      </section>

      {/* Hai khung so sánh */}
      <section
        className="rounded-xl border border-stone-200 bg-white p-5 shadow-sm"
        style={{ borderRadius: 12 }}
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-stone-900">2. So sánh song song</h2>
            <p className="mt-1 text-xs text-stone-600">
              Trái là code sinh viên trong hệ thống; phải là đoạn mã công khai tìm được trên Internet.
            </p>
          </div>
          {activeMatch && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-stone-600">
              <span>
                Khớp truy vấn:{" "}
                <span className="font-semibold text-stone-900">{matchScore(activeMatch) ?? "—"}%</span>
              </span>
              <span>
                Dòng giống:{" "}
                <span className="font-semibold text-stone-900">
                  {comparison.matchedLines}/{comparison.contentLines} ({comparison.percent}%)
                </span>
              </span>
              <span>
                Token trùng: <span className="font-semibold text-stone-900">{tokenPercent}%</span>
              </span>
            </div>
          )}
        </div>

        <div className="mt-4 grid gap-5 lg:grid-cols-2">
          {/* Code sinh viên */}
          <div className="min-w-0 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="flex min-w-0 items-center gap-2 text-xs font-semibold uppercase tracking-[0.14em] text-stone-600">
                <FaCode className="shrink-0 text-stone-400" />
                <span className="truncate">Code sinh viên · {submission?.fileName ?? "—"}</span>
              </h3>
              <span className="text-xs text-stone-500">{lineCount} dòng</span>
            </div>
            <div className="overflow-hidden rounded-xl border border-stone-200" style={{ borderRadius: 12 }}>
              {codeStatus === "loading" ? (
                <div className="flex h-[220px] items-center justify-center bg-[#fbfbfa] text-xs text-stone-500">
                  Đang tải code của bài nộp…
                </div>
              ) : codeStatus === "ready" && code !== "" ? (
                <CodePane
                  lines={comparison.localLines}
                  queryLine={activeLine}
                  scrollRef={localScrollRef}
                  onLineClick={useCodeLine}
                />
              ) : (
                <div className="flex h-[220px] flex-col items-center justify-center gap-1 px-6 text-center">
                  <p className="text-sm font-semibold text-stone-800">Chưa có code</p>
                  <p className="max-w-sm text-xs text-stone-600">
                    Chọn một bài nộp khác hoặc quét lại để lấy nội dung code từ backend.
                  </p>
                </div>
              )}
            </div>
          </div>

          {/* Code Internet */}
          <div className="min-w-0 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="flex min-w-0 items-center gap-2 text-xs font-semibold uppercase tracking-[0.14em] text-stone-600">
                <FaGlobe className="shrink-0 text-stone-400" />
                <span className="truncate">Code trên Internet</span>
              </h3>
              <span className="flex items-center gap-2 text-xs text-stone-500">
                {matches.length > 0 && selected != null && (
                  <select
                    value={selected}
                    onChange={(event) => setSelected(Number(event.target.value))}
                    className="max-w-[220px] rounded-lg border border-stone-200 bg-white px-2 py-1 text-xs text-stone-700 shadow-sm"
                    aria-label="Chọn nguồn để so sánh"
                  >
                    {matches.map((match, index) => (
                      <option key={`${match.sourceUrl ?? index}`} value={index}>
                        {matchLabel(match, index)}
                      </option>
                    ))}
                  </select>
                )}
                {activeMatch?.sourceUrl && (
                  <a
                    href={activeMatch.sourceUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 font-semibold text-stone-700 underline underline-offset-2 hover:text-stone-900"
                  >
                    Mở <FaArrowUpRightFromSquare size={10} />
                  </a>
                )}
              </span>
            </div>
            <div className="overflow-hidden rounded-xl border border-stone-200" style={{ borderRadius: 12 }}>
              {loading ? (
                <div className="flex h-[220px] items-center justify-center gap-2 bg-[#fbfbfa] text-xs text-stone-500">
                  <span className="h-2 w-2 animate-pulse rounded-full bg-amber-500" /> Đang tìm mã công khai…
                </div>
              ) : (
                <SourceExcerpt
                  excerpt={activeMatch?.matchedExcerpt ?? ""}
                  sharedTokens={comparison.sharedTokens}
                />
              )}
            </div>
            {activeMatch && (
              <p className="text-xs text-stone-500">
                {activeMatch.provider ?? "Internet"}
                {activeMatch.repositoryName ? ` · ${activeMatch.repositoryName}` : ""}
                {activeMatch.filePath ? ` · ${activeMatch.filePath}` : ""}
                {activeMatch.matchingAlgorithm ? ` · ${activeMatch.matchingAlgorithm}` : ""}
              </p>
            )}
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border border-stone-200 bg-stone-50 px-4 py-3 text-xs text-stone-600">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 w-5" style={{ background: "var(--cmp-a-weak)", borderRadius: 3 }} /> dòng
            ≥70% token trùng nguồn
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 w-5" style={{ background: "var(--cmp-a-strong)", borderRadius: 3 }} /> dòng
            ≥90%
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 w-5 border-2 border-amber-600" style={{ borderRadius: 3 }} /> dòng truy vấn
          </span>
          <span className="ml-auto">Token tô đậm bên phải = phần dùng chung với code sinh viên.</span>
        </div>
      </section>

      {/* Danh sách nguồn */}
      {result && matches.length > 0 && (
        <section
          className="rounded-xl border border-stone-200 bg-white p-5 shadow-sm"
          style={{ borderRadius: 12 }}
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-stone-900">3. Nguồn tìm thấy</h2>
              <p className="mt-1 text-xs text-stone-600">
                Chọn một nguồn để hiển thị ở khung “Code trên Internet”.
              </p>
            </div>
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-stone-600">
              <span>
                Nguồn:{" "}
                <span className="font-semibold text-stone-800">
                  {(result.providers ?? []).join(", ") || "—"}
                </span>
              </span>
              <span>
                Kết quả thô:{" "}
                <span className="font-semibold text-stone-800">{result.totalResults ?? 0}</span>
              </span>
              <span>
                Khớp: <span className="font-semibold text-stone-800">{matches.length}</span>
              </span>
            </div>
          </div>

          <div className="mt-4 overflow-auto rounded-xl border border-stone-100">
            <table className="w-full min-w-[740px] border-collapse text-xs">
              <thead>
                <tr className="bg-stone-50 text-left text-stone-600">
                  <th className="px-3 py-2">Nguồn</th>
                  <th className="px-3 py-2">Kho / Tệp</th>
                  <th className="px-3 py-2 text-right">Khớp</th>
                  <th className="px-3 py-2">Trích đoạn</th>
                  <th className="px-3 py-2">Liên kết</th>
                  <th className="px-3 py-2 text-right">Chọn</th>
                </tr>
              </thead>
              <tbody>
                {matches.map((match, index) => {
                  const isActive = selected === index;
                  const score = matchScore(match);
                  return (
                    <tr
                      key={`${match.sourceUrl ?? match.repositoryName ?? "match"}-${index}`}
                      className={`border-t border-stone-100 align-top transition-colors ${
                        isActive ? "bg-amber-50" : "hover:bg-stone-50"
                      }`}
                    >
                      <td className="px-3 py-2 font-medium text-stone-800">{match.provider ?? "—"}</td>
                      <td className="px-3 py-2 text-stone-700">
                        <div
                          className="max-w-[180px] truncate font-semibold text-stone-800"
                          title={match.repositoryName ?? ""}
                        >
                          {match.repositoryName || "—"}
                        </div>
                        <div
                          className="max-w-[180px] truncate text-stone-500"
                          title={match.filePath ?? ""}
                        >
                          {match.filePath || match.language || ""}
                        </div>
                      </td>
                      <td className="px-3 py-2 text-right font-semibold text-stone-900">
                        {score != null ? `${score}%` : "—"}
                      </td>
                      <td className="px-3 py-2 text-stone-600">
                        <div className="max-w-[220px] truncate" title={match.matchedExcerpt ?? ""}>
                          {match.matchedExcerpt || "—"}
                        </div>
                      </td>
                      <td className="px-3 py-2">
                        {match.sourceUrl ? (
                          <a
                            href={match.sourceUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 font-semibold text-stone-700 underline underline-offset-2 hover:text-stone-900"
                          >
                            Mở <FaArrowUpRightFromSquare size={10} />
                          </a>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td className="px-3 py-2 text-right">
                        <button
                          type="button"
                          onClick={() => setSelected(index)}
                          aria-pressed={isActive}
                          className={`rounded-lg border px-2.5 py-1 font-semibold shadow-sm transition ${
                            isActive
                              ? "border-stone-900 bg-stone-900 text-white"
                              : "border-stone-200 bg-white text-stone-700 hover:border-stone-400 hover:bg-stone-50"
                          }`}
                        >
                          {isActive ? "Đang xem" : "So sánh"}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {result && matches.length === 0 && (
        <p
          className="rounded-xl border border-dashed border-stone-200 bg-white px-4 py-4 text-sm text-stone-600 shadow-sm"
          style={{ borderRadius: 12 }}
        >
          Không tìm thấy mã công khai đủ gần với truy vấn này. Thử chọn một dòng đặc trưng hơn (tên
          hàm, biến riêng) hoặc tăng số kết quả.
        </p>
      )}

      <details
        className="rounded-xl border border-stone-200 bg-white p-5 shadow-sm"
        style={{ borderRadius: 12 }}
      >
        <summary className="cursor-pointer text-sm font-semibold text-stone-900">
          Cách chấm điểm và giới hạn của kết quả
        </summary>
        <div className="mt-3 space-y-2 text-xs leading-relaxed text-stone-600">
          <p>
            <span className="font-semibold text-stone-800">Khớp truy vấn</span> do backend tính trên
            toàn bộ tệp nguồn (token containment + Jaccard + trùng dòng) so với dòng bạn chọn, nên
            điểm này cho biết nguồn có chứa đoạn tương tự chứ không phải tỉ lệ đạo văn của cả bài.
          </p>
          <p>
            <span className="font-semibold text-stone-800">Dòng giống</span> do trang này tính cục bộ:
            bỏ từ khóa phổ biến (int, for, return…), chỉ giữ token đặc trưng rồi so từng dòng code
            sinh viên với trích đoạn nguồn. Dòng ≥70% được tô xanh, ≥90% tô đậm hơn.
          </p>
          <p>
            Trích đoạn nguồn là 400 ký tự đầu do backend trả về, nên phần khớp có thể nằm ngoài đoạn
            này — hãy mở liên kết nguồn để xác minh đầy đủ.
          </p>
        </div>
      </details>
    </div>
  );
}
