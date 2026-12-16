import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { RefObject } from "react";
import { useSearchParams } from "react-router-dom";
import { FaArrowLeft, FaArrowsLeftRight, FaCheck, FaCodeCompare, FaCopy, FaLink, FaMagnifyingGlass, FaPrint } from "react-icons/fa6";
import {
  api,
  type InternetSearchMatchDto,
  type InternetSearchResponseDto,
} from "../lib/api";
import type { Submission } from "../data/types";
import RouteSkeleton from "../shared/Components/UI/feedback/RouteSkeleton";
import { useBackendData } from "../shared/hook/backend-data-context";
import { useToast } from "../shared/Components/UI/feedback/Toast";
import { usePrefs } from "../shared/hook/prefs-context";

// ---------------------------------------------------------------------------
// Đối chiếu ở mức dòng:
//  - Dòng trống: KHÔNG tính vào tỉ lệ và KHÔNG tô (không có nội dung để đạo văn).
//  - Dòng chỉ có dấu (`{`, `}`, `};`...): chỉ tính khi nằm trong một khối
//    giống liền mạch — khớp theo ngữ cảnh, không tô lẻ tẻ.
//  - Dòng có nội dung: khớp theo token (Dice), không phụ thuộc vị trí dòng.
// ---------------------------------------------------------------------------

const SIM_THRESHOLD = 0.75;
const STRONG_MATCH = 0.9;

const tokenize = (line: string) =>
  line.toLowerCase().split(/[^a-z0-9_]+/g).filter(Boolean);

const normalize = (line: string) => line.trim().replace(/\s+/g, " ");

const isBlank = (line: string) => normalize(line) === "";

interface ScoredLine {
  text: string;
  /** 0..1 — độ giống với dòng được ghép bên kia; 0 = không ghép. */
  score: number;
  /** Dòng trống: không tính vào tỉ lệ, không tô. */
  blank: boolean;
}

/** Dice coefficient trên tập token — ổn định hơn đếm trùng thô. */
function dice(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  a.forEach((t) => {
    if (b.has(t)) inter += 1;
  });
  return (2 * inter) / (a.size + b.size);
}

function scoreLines(aText: string, bText: string) {
  const la = aText.split("\n");
  const lb = bText.split("\n");
  const na = la.map(normalize);
  const nb = lb.map(normalize);
  const ta = na.map((l) => new Set(tokenize(l)));
  const tb = nb.map((l) => new Set(tokenize(l)));

  const scoreA = new Array<number>(la.length).fill(0);
  const scoreB = new Array<number>(lb.length).fill(0);
  const matchOfA = new Map<number, number>(); // dòng A -> dòng B
  const usedB = new Set<number>();

  // --- 1. Ghép các dòng có nội dung ---------------------------------------
  // Chỉ so những cặp có chung ít nhất một token (inverted index) để không
  // phải quét toàn bộ n×m.
  const bIndex = new Map<string, number[]>();
  tb.forEach((set, j) => {
    if (set.size === 0 || nb[j] === "") return;
    set.forEach((t) => {
      const arr = bIndex.get(t);
      if (arr) arr.push(j);
      else bIndex.set(t, [j]);
    });
  });

  const pairs: Array<{ i: number; j: number; s: number }> = [];
  for (let i = 0; i < la.length; i += 1) {
    if (na[i] === "" || ta[i].size === 0) continue;
    const candidates = new Set<number>();
    ta[i].forEach((t) => bIndex.get(t)?.forEach((j) => candidates.add(j)));
    candidates.forEach((j) => {
      if (nb[j] === "" || tb[j].size === 0) return;
      const s = dice(ta[i], tb[j]);
      if (s >= SIM_THRESHOLD) pairs.push({ i, j, s });
    });
  }
  pairs.sort((x, y) => y.s - x.s);

  for (const p of pairs) {
    if (matchOfA.has(p.i) || usedB.has(p.j)) continue;
    matchOfA.set(p.i, p.j);
    usedB.add(p.j);
    scoreA[p.i] = p.s;
    scoreB[p.j] = p.s;
  }

  // --- 2. Lấp các dòng nằm giữa hai mốc đã khớp cùng độ lệch -------------
  // (dấu ngoặc trong một khối copy). Chỉ lấp khi hai bên giống nhau từng
  // ký tự; dòng trống để nguyên vì không có nội dung.
  const fill = (i: number, j: number) => {
    if (scoreA[i] > 0 || scoreB[j] > 0) return;
    if (na[i] === "" || na[i] !== nb[j]) return;
    scoreA[i] = 1;
    scoreB[j] = 1;
    matchOfA.set(i, j);
  };

  const anchors = [...matchOfA.entries()]
    .map(([i, j]) => ({ i, j }))
    .sort((x, y) => x.i - y.i);

  for (let k = 0; k < anchors.length - 1; k += 1) {
    const p = anchors[k];
    const q = anchors[k + 1];
    const span = q.i - p.i;
    // Cùng độ lệch => là một khối liền mạch, không phải ghép ngẫu nhiên.
    if (span > 1 && span === q.j - p.j && span <= 40) {
      for (let t = 1; t < span; t += 1) fill(p.i + t, p.j + t);
    }
  }

  // --- 3. Dấu đóng/mở sát ngay khối giống (cùng độ lệch) -----------------
  let grew = true;
  let guard = 0;
  while (grew && guard < 3) {
    grew = false;
    guard += 1;
    for (const { i: ai, j: bj } of [...matchOfA.entries()].map(([i, j]) => ({ i, j: j }))) {
      for (const d of [1, -1]) {
        const i = ai + d;
        const j = bj + d;
        if (i < 0 || j < 0 || i >= la.length || j >= lb.length) continue;
        if (scoreA[i] > 0 || scoreB[j] > 0) continue;
        if (na[i] === "" || ta[i].size > 0) continue; // chỉ dòng dấu
        if (na[i] !== nb[j]) continue;
        scoreA[i] = 1;
        scoreB[j] = 1;
        matchOfA.set(i, j);
        grew = true;
      }
    }
  }

  const toLines = (lines: string[], scores: number[]): ScoredLine[] =>
    lines.map((text, i) => ({ text, score: scores[i] ?? 0, blank: isBlank(text) }));

  const matchAnchors = [...matchOfA.entries()]
    .map(([i, j]) => ({ i, j }))
    .sort((x, y) => x.i - y.i);

  return { a: toLines(la, scoreA), b: toLines(lb, scoreB), anchors: matchAnchors };
}

/** Tỉ lệ giống — chỉ tính trên dòng có nội dung. */
const similarity = (lines: ScoredLine[]) => {
  const content = lines.filter((l) => !l.blank);
  if (content.length === 0) return 0;
  const matched = content.filter((l) => l.score >= SIM_THRESHOLD).length;
  return Math.round((matched / content.length) * 100);
};

/** Số dòng thực sự giống (không tính dòng trống). */
const matchedCount = (lines: ScoredLine[]) =>
  lines.filter((l) => !l.blank && l.score >= SIM_THRESHOLD).length;

/** Trạng thái kết thúc của job tìm code trên Internet (PENDING → RUNNING → COMPLETED | FAILED). */
const isTerminalSearchStatus = (status: string | null | undefined) =>
  status === "COMPLETED" || status === "FAILED";

const SEARCH_POLL_INTERVAL_MS = 1500;
const SEARCH_TIMEOUT_MS = 180_000;

/** Chờ có thể huỷ giữa chừng — dùng chung cho polling job tìm code trên Internet. */
function waitFor(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException("Aborted", "AbortError"));
      return;
    }
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(new DOMException("Aborted", "AbortError"));
    };
    const timer = window.setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

function shadeSide(score: number, side: "A" | "B", blank: boolean) {
  if (blank || score < SIM_THRESHOLD) return "transparent";
  if (side === "A") return score >= STRONG_MATCH ? "var(--cmp-a-strong)" : "var(--cmp-a-weak)";
  return score >= STRONG_MATCH ? "var(--cmp-b-strong)" : "var(--cmp-b-weak)";
}

const LINE_H = 20; // khớp leading-5
const PAD_Y = 12; // khớp py-3
const VIEW_H = 300; // chiều cao tối đa; ngắn hơn thì khung co theo code
// Tệp rất dài: chỉ dựng DOM cho vùng đang nhìn thấy (cộng đoạn đệm) để không
// tạo hàng chục nghìn phần tử cho cột số dòng và lớp tô sáng.
const WINDOW_THRESHOLD = 600;
const OVERSCAN = 80;

function CodeEditor({
  code,
  onChange,
  scoredLines,
  side,
  colorBlind,
  scrollRef,
  onScroll,
  focusRange,
}: {
  code: string;
  onChange: (v: string) => void;
  scoredLines: ScoredLine[];
  side: "A" | "B";
  colorBlind: boolean;
  scrollRef?: RefObject<HTMLDivElement | null>;
  onScroll?: () => void;
  /** Vùng dòng (1-based) cần khoanh khi người dùng mở một kết quả tìm trên Internet. */
  focusRange?: { start: number; end: number } | null;
}) {
  const contentH = scoredLines.length * LINE_H + PAD_Y * 2;
  const longest = scoredLines.reduce((m, l) => Math.max(m, l.text.length), 0);
  const sameCount = matchedCount(scoredLines);
  const blankCount = scoredLines.filter((l) => l.blank).length;

  const [scrollTop, setScrollTop] = useState(0);
  const windowed = scoredLines.length > WINDOW_THRESHOLD;
  const firstLine = windowed
    ? Math.max(0, Math.floor((scrollTop - PAD_Y) / LINE_H) - OVERSCAN)
    : 0;
  const lastLine = windowed
    ? Math.min(scoredLines.length, Math.ceil((scrollTop + VIEW_H) / LINE_H) + OVERSCAN)
    : scoredLines.length;
  const visibleLines = windowed ? scoredLines.slice(firstLine, lastLine) : scoredLines;
  const offsetY = firstLine * LINE_H;

  // Đổi bài/đổi tệp có thể làm vùng cuộn nhảy về đầu — đồng bộ lại cửa sổ dòng.
  useEffect(() => {
    const element = scrollRef?.current;
    if (element) setScrollTop(element.scrollTop);
  }, [scoredLines, scrollRef]);

  const handleScroll = () => {
    const element = scrollRef?.current;
    if (element && windowed) setScrollTop(element.scrollTop);
    onScroll?.();
  };

  return (
    <div className="overflow-hidden rounded-xl border border-stone-200 bg-white shadow-sm" style={{ borderRadius: 12 }}>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-100 bg-stone-50 px-3 py-2">
        <span className="text-xs font-semibold uppercase tracking-wide text-stone-600">
          {side} · {scoredLines.length} dòng
        </span>
        <span className="flex flex-wrap items-center gap-2 text-xs text-stone-500">
          <span
            className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-semibold"
            style={{
              background: side === "A" ? "var(--cmp-a-badge)" : "var(--cmp-b-badge)",
              color: side === "A" ? "var(--cmp-a-text)" : "var(--cmp-b-text)",
            }}
          >
            {sameCount} dòng giống
          </span>
          <span>{blankCount} dòng trống · không tính</span>
        </span>
      </div>

      {/*
        Một vùng cuộn duy nhất chứa số dòng + code + lớp highlight.
        Nhờ vậy màu nền luôn bám đúng dòng khi cuộn, và không lệch padding.
      */}
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="relative overscroll-contain bg-white"
        style={{ height: Math.min(VIEW_H, contentH), overflow: "auto" }}
      >
        <div
          className="flex"
          style={{ minWidth: "100%", width: `${Math.max(longest + 4, 40)}ch` }}
        >
          {/* Cột số dòng — dính bên trái khi cuộn ngang */}
          <div
            className="sticky left-0 z-20 shrink-0 select-none border-r border-stone-100 bg-white px-2 text-right font-mono text-[13px] leading-5 text-stone-500"
            style={{ height: contentH, paddingTop: PAD_Y, paddingBottom: PAD_Y }}
            aria-hidden
          >
            <div style={{ marginTop: offsetY }}>
              {visibleLines.map((_, index) => (
                <div key={firstLine + index} style={{ height: LINE_H }}>
                  {firstLine + index + 1}
                </div>
              ))}
            </div>
          </div>

          <div className="relative min-w-0 flex-1" style={{ height: contentH }}>
            {/* Lớp highlight NẰM DƯỚI chữ code */}
            <div className="pointer-events-none absolute inset-0 z-0" aria-hidden>
              <div style={{ paddingTop: PAD_Y + offsetY, paddingBottom: PAD_Y }}>
                {visibleLines.map((l, index) => {
                  const bg = shadeSide(l.score, side, l.blank);
                  const matched = !l.blank && l.score >= SIM_THRESHOLD;
                  const strong = l.score >= STRONG_MATCH;
                  const lineNo = firstLine + index + 1;
                  const focused =
                    Boolean(focusRange) &&
                    lineNo >= (focusRange?.start ?? 0) &&
                    lineNo <= (focusRange?.end ?? 0);
                  return (
                    <div
                      key={firstLine + index}
                      className={matched && colorBlind ? "cmp-match-line" : undefined}
                      style={{
                        height: LINE_H,
                        background: bg,
                        // Chế độ mù màu: không phụ thuộc màu → thêm viền trái + nét đứt/nét liền.
                        borderLeft: matched && colorBlind ? `4px solid ${side === "A" ? "var(--cmp-a-text)" : "var(--cmp-b-text)"}` : "4px solid transparent",
                        borderBottom: matched && colorBlind ? (strong ? "2px solid currentColor" : "2px dotted currentColor") : "2px solid transparent",
                        color: side === "A" ? "var(--cmp-a-text)" : "var(--cmp-b-text)",
                        boxSizing: "border-box",
                        boxShadow: focused ? "inset 0 0 0 2px #b45309" : undefined,
                      }}
                    />
                  );
                })}
              </div>
            </div>

            <textarea
              value={code}
              onChange={(e) => onChange(e.target.value)}
              spellCheck={false}
              wrap="off"
              className="relative z-10 block w-full resize-none bg-transparent font-mono text-[13px] leading-5 text-stone-900 caret-stone-900 focus:outline-none"
              style={{
                height: contentH,
                padding: `${PAD_Y}px 12px`,
                overflow: "hidden",
                whiteSpace: "pre",
              }}
              aria-label={`Chỉnh sửa code ${side}`}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

/** Bài nộp trống — chỉ dùng làm placeholder khi chưa có dữ liệu thật nào ở UI chọn bài. */
const emptySubmission: Submission = {
  id: "",
  fileName: "—",
  studentCode: "",
  studentName: "",
  className: "",
  language: "",
  label: "innocent",
  similarity: 0,
  size: "",
  uploadedAt: "",
  status: "done",
};

export default function ComparePage() {
  const [searchParams] = useSearchParams();
  const toast = useToast();
  // Nguồn dữ liệu THẬT từ backend (UI giữ nguyên 100%).
  const { submissions: submissions, pairs: pairRelations, getSnippetCode } = useBackendData();
  const { colorBlind, setColorBlind } = usePrefs();
  const [mobileTab, setMobileTab] = useState<"A" | "B" | "both">("both");
  const list = useMemo(
    () => [...submissions].sort((x, y) => y.similarity - x.similarity),
    [submissions],
  );
  const initial = useMemo(() => {
    const find = (value: string | null) => {
      if (!value) return undefined;
      const normalized = value.toLowerCase();
      return list.find(
        (item) => item.id === value || item.fileName.toLowerCase() === normalized,
      );
    };
    const aParam = find(searchParams.get("a")) ?? find(searchParams.get("file"));
    const bParam = find(searchParams.get("b"));
    const a0 = aParam ?? list.at(0);
    let b0 = bParam;
    if (!b0) {
      const partner = pairRelations.find((pair) => pair.aId === a0?.id || pair.bId === a0?.id);
      const partnerId = partner ? (partner.aId === a0?.id ? partner.bId : partner.aId) : null;
      b0 = partnerId ? list.find((item) => item.id === partnerId) : undefined;
    }
    if (!b0 || b0.id === a0?.id) b0 = list.find((item) => item.id !== a0?.id) ?? list.at(1);
    const fromUrl = Boolean(aParam && (bParam || searchParams.get("file")));
    return {
      a: a0 ?? null,
      b: b0 ?? null,
      view: fromUrl ? ("compare" as const) : ("picker" as const),
    };
  }, [searchParams, list, pairRelations]);

  const [view, setView] = useState<"picker" | "compare">(initial.view);
  const [a, setA] = useState<Submission | null>(initial.a);
  const [b, setB] = useState<Submission | null>(initial.b);
  const [codeA, setCodeA] = useState("");
  const [codeB, setCodeB] = useState("");
  const [copied, setCopied] = useState<"A" | "B" | null>(null);
  const [webSearch, setWebSearch] = useState<InternetSearchResponseDto | null>(null);
  const [webSearchLoading, setWebSearchLoading] = useState<"search" | "history" | null>(null);
  const [webSearchError, setWebSearchError] = useState<string | null>(null);
  const [webSearchTarget, setWebSearchTarget] = useState<"A" | "B">("A");
  const [webQuery, setWebQuery] = useState("");
  const [webQueryTopK, setWebQueryTopK] = useState(5);
  const [webSearchFocus, setWebSearchFocus] = useState<{
    side: "A" | "B";
    start: number;
    end: number;
  } | null>(null);
  const webSearchAbortRef = useRef<AbortController | null>(null);
  const [matchIndex, setMatchIndex] = useState(-1);
  const scrollARef = useRef<HTMLDivElement>(null);
  const scrollBRef = useRef<HTMLDivElement>(null);
  const syncingScroll = useRef(false);

  // Cách chọn bài: chọn 1 trong 2 option
  const [pickMode, setPickMode] = useState<"pair" | "manual">("pair");
  const [selPair, setSelPair] = useState(pairRelations[0]?.id ?? "");

  const scored = useMemo(() => scoreLines(codeA, codeB), [codeA, codeB]);
  const localPctA = similarity(scored.a);
  const localPctB = similarity(scored.b);
  // Điểm tổng hợp là dữ liệu THẬT của backend cho đúng cặp bài đang mở.
  // Chỉ khi backend không có cặp này (người dùng tự chọn 2 bài bất kỳ) mới
  // dùng điểm ước lượng cục bộ để không làm trống giao diện.
  const backendPair = useMemo(() => {
    if (!a || !b) return undefined;
    return pairRelations.find(
      (pair) =>
        (pair.aId === a.id && pair.bId === b.id) || (pair.aId === b.id && pair.bId === a.id),
    );
  }, [pairRelations, a, b]);
  const backendPct = backendPair ? Math.round(backendPair.similarity) : null;
  const pctA = backendPct ?? localPctA;
  const pctB = backendPct ?? localPctB;
  const currentPct = backendPct ?? Math.round((localPctA + localPctB) / 2);

  // Các đoạn trùng liên tiếp (gộp các dòng khớp sát nhau thành một đoạn).
  const segments = useMemo(() => {
    const anchors = scored.anchors;
    const groups: Array<{ i: number; j: number }> = [];
    for (let k = 0; k < anchors.length; k += 1) {
      const cur = anchors[k]!;
      const prev = anchors[k - 1];
      if (k === 0 || cur.i - prev!.i > 2 || cur.j - prev!.j > 2) {
        groups.push(cur);
      }
    }
    return groups;
  }, [scored.anchors]);

  const goToMatch = (direction: -1 | 1) => {
    if (segments.length === 0) return;
    const next =
      matchIndex < 0
        ? direction === 1
          ? 0
          : segments.length - 1
        : (matchIndex + direction + segments.length) % segments.length;
    setMatchIndex(next);
    const seg = segments[next]!;
    // Chặn đồng bộ cuộn trong lúc nhảy để hai bên giữ đúng dòng tương ứng của đoạn.
    syncingScroll.current = true;
    if (scrollARef.current) scrollARef.current.scrollTop = Math.max(0, seg.i * LINE_H - LINE_H);
    if (scrollBRef.current) scrollBRef.current.scrollTop = Math.max(0, seg.j * LINE_H - LINE_H);
    requestAnimationFrame(() => {
      syncingScroll.current = false;
    });
  };

  const syncScroll = (source: "A" | "B") => {
    if (syncingScroll.current) return;
    const from = source === "A" ? scrollARef.current : scrollBRef.current;
    const to = source === "A" ? scrollBRef.current : scrollARef.current;
    if (!from || !to) return;
    const fromMax = from.scrollHeight - from.clientHeight;
    const toMax = to.scrollHeight - to.clientHeight;
    if (fromMax <= 0 || toMax <= 0) return;
    syncingScroll.current = true;
    to.scrollTop = (from.scrollTop / fromMax) * toMax;
    requestAnimationFrame(() => {
      syncingScroll.current = false;
    });
  };

  const open = useCallback(async (x: Submission, y: Submission) => {
    setA(x);
    setB(y);
    setView("compare");
    // Lấy code THẬT của hai bài từ backend (highlight endpoint tái tạo từng dòng).
    setCodeA("");
    setCodeB("");
    try {
      const [textX, textY] = await Promise.all([getSnippetCode(x.id), getSnippetCode(y.id)]);
      if (textX == null && textY == null) {
        toast.error(
          "Không tải được nội dung code",
          "Backend không trả về nội dung của cả hai bài — hãy kiểm tra dữ liệu đã được quét.",
        );
        return;
      }
      if (textX == null) {
        toast.error("Không tải được bài A", `Không tìm thấy nội dung của ${x.fileName} trên backend.`);
      }
      if (textY == null) {
        toast.error("Không tải được bài B", `Không tìm thấy nội dung của ${y.fileName} trên backend.`);
      }
      if (textX != null) setCodeA(textX);
      if (textY != null) setCodeB(textY);
    } catch {
      toast.error("Lỗi khi tải code", "Không nhận được nội dung code từ backend.");
    }
  }, [getSnippetCode, toast]);

  // Vào thẳng màn so sánh khi URL có ?a=&b= (hoặc ?file=) — dữ liệu backend
  // có thể về sau khi trang đã mount, nên chờ danh sách sẵn sàng rồi mới mở.
  const openedInitialRef = useRef<string | null>(null);
  useEffect(() => {
    if (initial.view !== "compare" || !initial.a || !initial.b) return;
    const key = `${initial.a.id}-${initial.b.id}`;
    if (openedInitialRef.current === key) return;
    openedInitialRef.current = key;
    void open(initial.a, initial.b);
  }, [initial, open]);

  const swap = () => {
    if (!a || !b) return;
    const t = a;
    setA(b);
    setB(t);
    setCodeA(codeB);
    setCodeB(codeA);
  };

  const cancelWebSearch = useCallback(() => {
    webSearchAbortRef.current?.abort();
    webSearchAbortRef.current = null;
    setWebSearchLoading(null);
  }, []);

  // Đổi bài hoặc đổi phía tìm kiếm → kết quả cũ không còn đúng, xoá để tránh hiểu nhầm.
  useEffect(() => {
    cancelWebSearch();
    setWebSearch(null);
    setWebSearchError(null);
    setWebSearchFocus(null);
  }, [a?.id, b?.id, webSearchTarget, cancelWebSearch]);

  const resolveSearchSnippetId = (): number | null => {
    const target = webSearchTarget === "A" ? a : b;
    if (!target) {
      setWebSearchError("Chưa chọn bài để tìm trên Internet.");
      setWebSearch(null);
      return null;
    }
    const snippetId = Number(target.id);
    if (!Number.isFinite(snippetId) || snippetId <= 0) {
      setWebSearchError("Bài này chưa có mã snippet hợp lệ để tìm trên Internet.");
      setWebSearch(null);
      return null;
    }
    return snippetId;
  };

  // Mỗi lần chạy/tải lịch sử đều huỷ request trước để kết quả cũ không ghi đè kết quả mới.
  const beginWebSearch = () => {
    cancelWebSearch();
    const controller = new AbortController();
    webSearchAbortRef.current = controller;
    setWebSearchError(null);
    setWebSearchFocus(null);
    return controller;
  };

  const finishWebSearch = (controller: AbortController) => {
    if (webSearchAbortRef.current === controller) {
      webSearchAbortRef.current = null;
      setWebSearchLoading(null);
    }
  };

  const cancelInternetSearch = () => {
    cancelWebSearch();
    setWebSearchError("Đã huỷ tìm kiếm.");
  };

  const runInternetSearch = async () => {
    const snippetId = resolveSearchSnippetId();
    if (snippetId == null) return;

    const controller = beginWebSearch();
    setWebSearch(null);
    setWebSearchLoading("search");
    try {
      let result = await api.searchInternetCode(snippetId, controller.signal, webQueryTopK);
      // POST của backend chạy đồng bộ, nhưng vẫn polling nếu job chưa kết thúc.
      const deadline = Date.now() + SEARCH_TIMEOUT_MS;
      let pending = !isTerminalSearchStatus(result.status) && result.jobId != null;
      while (pending && Date.now() < deadline) {
        await waitFor(SEARCH_POLL_INTERVAL_MS, controller.signal);
        result = await api.getInternetSearchJob(result.jobId as number, controller.signal);
        pending = !isTerminalSearchStatus(result.status) && result.jobId != null;
      }
      setWebSearch(result);
      if (result.status === "FAILED" && result.errorMessage) {
        setWebSearchError(result.errorMessage);
      } else if (pending) {
        setWebSearchError("Tìm kiếm chưa hoàn tất sau 3 phút. Kết quả hiển thị có thể chưa đầy đủ.");
      }
    } catch (err) {
      if (controller.signal.aborted) return;
      setWebSearch(null);
      setWebSearchError(err instanceof Error ? err.message : "Không thể tìm kiếm trên Internet.");
    } finally {
      finishWebSearch(controller);
    }
  };

  const runQuerySearch = async () => {
    const q = webQuery.trim();
    if (!q) {
      setWebSearchError("Nhập từ khóa hoặc một dòng code để tìm trên Internet.");
      return;
    }

    const controller = beginWebSearch();
    setWebSearch(null);
    setWebSearchLoading("search");
    try {
      const result = await api.searchInternetCodeByQuery(q, {
        language: (webSearchTarget === "A" ? a : b)?.language,
        topK: webQueryTopK,
        signal: controller.signal,
      });
      // Endpoint query không tạo job/DB; map sang dạng response hiển thị sẵn có.
      setWebSearch({
        jobId: null,
        snippetId: null,
        status: "COMPLETED",
        providers: result.providers,
        totalQueries: result.totalQueries,
        totalResults: result.totalResults,
        errorMessage: null,
        startedAt: null,
        completedAt: null,
        matches: (result.matches ?? []).map((m) => ({ matchId: null, ...m })),
      });
    } catch (err) {
      if (controller.signal.aborted) return;
      setWebSearch(null);
      setWebSearchError(err instanceof Error ? err.message : "Không thể tìm kiếm trên Internet.");
    } finally {
      finishWebSearch(controller);
    }
  };

  const loadLatestInternetSearch = async () => {
    const snippetId = resolveSearchSnippetId();
    if (snippetId == null) return;

    const controller = beginWebSearch();
    setWebSearch(null);
    setWebSearchLoading("history");
    try {
      const jobs = await api.getInternetSearchJobsBySnippet(snippetId, controller.signal);
      const latest = [...jobs].sort((x, y) => (y.jobId ?? 0) - (x.jobId ?? 0))[0];
      if (!latest) {
        setWebSearchError("Bài này chưa có lần tìm nào trên Internet.");
        return;
      }
      setWebSearch(latest);
      if (latest.status === "FAILED") {
        setWebSearchError(latest.errorMessage ?? "Lần tìm gần nhất bị lỗi.");
      }
    } catch (err) {
      if (controller.signal.aborted) return;
      setWebSearch(null);
      setWebSearchError(err instanceof Error ? err.message : "Không tải được lần tìm gần nhất.");
    } finally {
      finishWebSearch(controller);
    }
  };

  const focusInternetMatch = (match: InternetSearchMatchDto) => {
    // Kết quả tìm theo từ khóa không gắn với job/snippet nên không có vị trí dòng để khoanh.
    if (match.matchId == null) return;
    const start = match.localStartLine;
    if (start == null || start < 1) return;
    setWebSearchFocus({ side: webSearchTarget, start, end: match.localEndLine ?? start });
    setMobileTab(webSearchTarget);
    const ref = webSearchTarget === "A" ? scrollARef : scrollBRef;
    if (!ref.current) return;
    syncingScroll.current = true;
    ref.current.scrollTop = Math.max(0, (start - 1) * LINE_H - LINE_H);
    requestAnimationFrame(() => {
      syncingScroll.current = false;
    });
  };

  const copy = async (side: "A" | "B") => {
    await navigator.clipboard.writeText(side === "A" ? codeA : codeB).catch(() => {});
    setCopied(side);
    toast.success(`Đã sao chép code bài ${side}`);
    window.setTimeout(() => setCopied(null), 1500);
  };

  const labelText = (label: Submission["label"]) =>
    label === "plagiarism" ? "Cần xem lại" : label === "suspicious" ? "Nghi ngờ" : "Không có dấu hiệu";

  // Chưa chọn đủ hai bài (hoặc chưa có dữ liệu thật) → không render màn so sánh.
  if (view === "compare" && (!a || !b)) {
    return <RouteSkeleton />;
  }

  if (view === "picker") {
    const byId = new Map(submissions.map((s) => [s.id, s]));
    const aSel = a ?? list.at(0) ?? emptySubmission;
    const bSel = b ?? list.find((item) => item.id !== aSel.id) ?? list.at(1) ?? emptySubmission;
    const pairOptions = pairRelations
      .slice(0, 8)
      .map((p) => ({ p, left: byId.get(p.aId), right: byId.get(p.bId) }))
      .filter(
        (x): x is { p: (typeof pairRelations)[number]; left: Submission; right: Submission } =>
          Boolean(x.left && x.right),
      );

    const selectedPair = pairOptions.find((x) => x.p.id === selPair) ?? pairOptions[0];

    const modeCard = (mode: "pair" | "manual") => {
      const active = pickMode === mode;
      return {
        type: "button" as const,
        onClick: () => setPickMode(mode),
        "aria-pressed": active,
        className: `rounded-xl border px-4 py-3 text-left shadow-sm transition-all hover:-translate-y-0.5 hover:shadow-md ${
          active
            ? "border-stone-900 bg-stone-900 text-white"
            : "border-stone-200 bg-white text-stone-800 hover:border-stone-400 hover:bg-stone-50"
        }`,
        style: { borderRadius: 12 },
      };
    };

    return (
      <div className="space-y-8">
        <div className="border-b border-stone-200/80 pb-6">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-stone-600">PPA / So sánh</p>
          <h1 className="mt-2 flex items-center gap-2 font-serif text-3xl font-semibold tracking-tight text-stone-900 md:text-4xl">
            <FaCodeCompare className="text-stone-600" /> Chọn hai bài để đối chiếu
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-stone-600">
            Chọn một trong hai cách bên dưới, rồi mở trang so sánh song song.
          </p>
        </div>

        {/* 2 option — chọn 1 trong 2 */}
        <div className="grid gap-3 sm:grid-cols-2" role="group" aria-label="Cách chọn hai bài">
          <button {...modeCard("pair")}>
            <span className="flex items-center gap-2 text-sm font-semibold">
              <FaLink className={pickMode === "pair" ? "text-stone-200" : "text-stone-500"} />
              Cặp có điểm tương đồng cao
            </span>
            <span className={`mt-1 block text-xs ${pickMode === "pair" ? "text-stone-200" : "text-stone-600"}`}>
              Chọn từ danh sách cặp hệ thống đã phát hiện.
            </span>
          </button>
          <button {...modeCard("manual")}>
            <span className="flex items-center gap-2 text-sm font-semibold">
              <FaArrowsLeftRight className={pickMode === "manual" ? "text-stone-200" : "text-stone-500"} />
              Tự chọn hai bài
            </span>
            <span className={`mt-1 block text-xs ${pickMode === "manual" ? "text-stone-200" : "text-stone-600"}`}>
              Bấm chọn ô bài A và bài B trong danh sách.
            </span>
          </button>
        </div>

        {pickMode === "pair" ? (
          <section className="rounded-xl border border-stone-200 bg-white p-5 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md" style={{ borderRadius: 12 }}>
            <label htmlFor="pair-select" className="mb-2 block text-sm font-semibold text-stone-900">
              Cặp bài tương đồng
            </label>
            <div className="flex flex-wrap items-center gap-3">
              <select
                id="pair-select"
                value={selectedPair?.p.id ?? ""}
                onChange={(e) => setSelPair(e.target.value)}
                className="min-w-0 flex-1 rounded-xl border border-stone-300 bg-white px-3 py-2.5 text-sm text-stone-800 shadow-sm transition focus:border-stone-900 focus:outline-none focus:ring-2 focus:ring-amber-200"
              >
                {pairOptions.map(({ p, left, right }) => (
                  <option key={p.id} value={p.id}>
                    {left.fileName} ↔ {right.fileName} · {left.studentName} vs {right.studentName} · {p.similarity}%
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={!selectedPair}
                onClick={() => selectedPair && void open(selectedPair.left, selectedPair.right)}
                className="inline-flex items-center gap-2 rounded-xl bg-stone-900 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:-translate-y-0.5 hover:bg-stone-800 hover:shadow-md disabled:opacity-40"
              >
                <FaCodeCompare /> Xem hai bài này
              </button>
            </div>
            <p className="mt-2 text-xs text-stone-600">
              {selectedPair
                ? `${selectedPair.p.similarity}% tương đồng · ${labelText(selectedPair.left.label)}`
                : "Chưa có cặp nào được phát hiện."}
            </p>
          </section>
        ) : (
          <section className="rounded-xl border border-stone-200 bg-white p-5 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md" style={{ borderRadius: 12 }}>
            <div className="grid gap-4 sm:grid-cols-2">
              {([
                ["A", aSel, setA, bSel] as const,
                ["B", bSel, setB, aSel] as const,
              ]).map(([side, selected, setter, other]) => (
                <div key={side} className="min-w-0">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <h2 className="text-sm font-semibold text-stone-900">Bài {side}</h2>
                    <span className="truncate text-xs text-stone-600">
                      {selected.fileName} · {selected.similarity}%
                    </span>
                  </div>

                  {/* Danh sách bài nộp — mỗi bài là một ô bấm chọn */}
                  <div
                    className="max-h-72 space-y-1.5 overflow-y-auto pr-1"
                    role="listbox"
                    aria-label={`Chọn bài ${side}`}
                  >
                    {list.map((s) => {
                      const disabled = s.id === other.id;
                      const active = s.id === selected.id;
                      return (
                        <button
                          key={s.id}
                          type="button"
                          role="option"
                          aria-selected={active}
                          disabled={disabled}
                          onClick={() => setter(s)}
                          className={`flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-left shadow-sm transition-all hover:-translate-y-0.5 hover:shadow-md ${
                            active
                              ? "border-stone-900 bg-stone-900 text-white"
                              : "border-stone-200 bg-white text-stone-700 hover:border-stone-400 hover:bg-stone-50"
                          } ${disabled ? "cursor-not-allowed opacity-35" : ""}`}
                          style={{ borderRadius: 12 }}
                        >
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-medium">
                              {s.fileName} — {s.studentName}
                            </span>
                            <span
                              className={`mt-0.5 block truncate text-xs ${
                                active ? "text-stone-200" : "text-stone-600"
                              }`}
                            >
                              {s.studentCode} · Lớp {s.className} · {labelText(s.label)}
                            </span>
                          </span>
                          <span
                            className={`shrink-0 text-sm font-semibold ${
                              active ? "text-white" : s.similarity >= 80 ? "text-red-700" : "text-stone-600"
                            }`}
                          >
                            {s.similarity}%
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-stone-100 pt-4">
              <p className="text-xs text-stone-600">
                <span className="font-medium text-stone-900">{aSel.fileName}</span>
                <span className="mx-1 text-stone-500">↔</span>
                <span className="font-medium text-stone-900">{bSel.fileName}</span>
              </p>
              <button
                type="button"
                onClick={() => void open(aSel, bSel)}
                className="inline-flex items-center gap-2 rounded-xl bg-stone-900 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:-translate-y-0.5 hover:bg-stone-800 hover:shadow-md"
              >
                <FaCodeCompare /> Xem hai bài này
              </button>
            </div>
          </section>
        )}
      </div>
    );
  }

  // Màn so sánh luôn cần đủ hai bài.
  if (!a || !b) {
    return <RouteSkeleton />;
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-stone-200/80 pb-6">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-stone-600">PPA / So sánh</p>
          <h1 className="mt-2 flex items-center gap-2 font-serif text-3xl font-semibold tracking-tight text-stone-900 md:text-4xl">
            <FaCodeCompare className="text-stone-600" /> So sánh hai đoạn code
          </h1>
        </div>
        <div className="flex max-w-full flex-wrap items-center gap-3 rounded-xl border border-stone-200 bg-white px-4 py-3 shadow-sm sm:px-5" style={{ borderRadius: 12 }}>
          <div className="text-right">
            <p className="text-xs font-semibold uppercase tracking-wide text-stone-500">Tương đồng</p>
            <p className="font-serif text-3xl font-semibold text-red-700">{currentPct}%</p>
          </div>
          <div className="h-10 w-px bg-stone-200" />
          <div className="text-sm text-stone-600">
            <p>
              <span className="font-semibold text-stone-900">A {pctA}%</span> ·{" "}
              <span className="font-semibold text-stone-900">B {pctB}%</span>
            </p>
            <p className="text-xs text-stone-500">Càng xanh đậm càng giống</p>
          </div>
          <button
            onClick={swap}
            className="ml-2 inline-flex items-center gap-1.5 rounded-xl border border-stone-300 bg-white px-3 py-2 text-xs font-semibold text-stone-700 shadow-sm transition hover:-translate-y-0.5 hover:border-stone-400 hover:bg-stone-50 hover:shadow-md"
          >
            <FaArrowsLeftRight /> Đảo
          </button>
          <button
            onClick={() => setView("picker")}
            className="inline-flex items-center gap-1.5 rounded-xl border border-transparent px-3 py-2 text-xs font-semibold text-stone-600 transition hover:bg-stone-50 hover:text-stone-900"
          >
            <FaArrowLeft /> Đổi bài
          </button>
          <button
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-transparent px-3 py-2 text-xs font-semibold text-stone-600 transition hover:bg-stone-50 hover:text-stone-900"
            title="In trang so sánh này"
          >
            <FaPrint /> In
          </button>
          <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-stone-700">
            <input
              type="checkbox"
              checked={colorBlind}
              onChange={(e) => setColorBlind(e.target.checked)}
              className="h-4 w-4 accent-stone-900"
            />
            Mù màu
          </label>
        </div>
      </div>

      {/* Tabs cho mobile: tránh 2 cột bị ép */}
      <div className="flex gap-1 rounded-xl border border-stone-200 bg-white p-1 shadow-sm lg:hidden" role="tablist" aria-label="Chọn khung code hiển thị">
        {(["A", "B", "both"] as const).map((tab) => (
          <button
            key={tab}
            role="tab"
            aria-selected={mobileTab === tab}
            onClick={() => setMobileTab(tab)}
            className={`flex-1 rounded-xl px-3 py-2 text-xs font-semibold transition ${
              mobileTab === tab ? "bg-stone-900 text-white shadow-sm" : "text-stone-700 hover:bg-stone-100"
            }`}
          >
            {tab === "both" ? "Cả hai" : `Bài ${tab}`}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-stone-200 bg-white px-4 py-3 text-xs shadow-sm" style={{ borderRadius: 12 }}>
        <span className="font-semibold text-stone-700">Đoạn trùng</span>
        <span className="text-stone-600">{segments.length > 0 ? `${Math.max(0, matchIndex) + 1}/${segments.length}` : "0"}</span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => goToMatch(-1)}
            disabled={segments.length === 0}
            className="rounded-lg border border-stone-200 bg-white px-2.5 py-1 font-semibold text-stone-700 transition hover:border-stone-300 hover:bg-stone-50 disabled:opacity-40"
            aria-label="Đoạn trùng trước"
          >
            ← Trước
          </button>
          <button
            type="button"
            onClick={() => goToMatch(1)}
            disabled={segments.length === 0}
            className="rounded-lg border border-stone-200 bg-white px-2.5 py-1 font-semibold text-stone-700 transition hover:border-stone-300 hover:bg-stone-50 disabled:opacity-40"
            aria-label="Đoạn trùng tiếp theo"
          >
            Sau →
          </button>
        </div>
        <span className="ml-auto text-stone-500">
          Cuộn hai bên được đồng bộ. Nhấn Trước/Sau để nhảy tới từng đoạn trùng.
        </span>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <section className={`min-w-0 space-y-3 ${mobileTab === "B" ? "hidden lg:block" : ""}`}>
          <div className="flex items-center justify-between">
            <h2 className="truncate text-sm font-semibold text-stone-900">A · {a.fileName} — {a.studentName} · {pctA}%</h2>
            <button onClick={() => copy("A")} className="inline-flex items-center gap-1 text-xs font-medium text-stone-600 hover:text-stone-900">
              {copied === "A" ? <FaCheck className="text-emerald-600" /> : <FaCopy />} {copied === "A" ? "Đã sao chép" : "Sao chép"}
            </button>
          </div>
          <CodeEditor code={codeA} onChange={setCodeA} scoredLines={scored.a} side="A" colorBlind={colorBlind} scrollRef={scrollARef} onScroll={() => syncScroll("A")} focusRange={webSearchFocus?.side === "A" ? webSearchFocus : null} />
        </section>

        <section className={`min-w-0 space-y-3 ${mobileTab === "A" ? "hidden lg:block" : ""}`}>
          <div className="flex items-center justify-between">
            <h2 className="truncate text-sm font-semibold text-stone-900">B · {b.fileName} — {b.studentName} · {pctB}%</h2>
            <button onClick={() => copy("B")} className="inline-flex items-center gap-1 text-xs font-medium text-stone-600 hover:text-stone-900">
              {copied === "B" ? <FaCheck className="text-emerald-600" /> : <FaCopy />} {copied === "B" ? "Đã sao chép" : "Sao chép"}
            </button>
          </div>
          <CodeEditor code={codeB} onChange={setCodeB} scoredLines={scored.b} side="B" colorBlind={colorBlind} scrollRef={scrollBRef} onScroll={() => syncScroll("B")} focusRange={webSearchFocus?.side === "B" ? webSearchFocus : null} />
        </section>
      </div>

      <div className="flex flex-wrap items-center gap-4 rounded-xl border border-stone-200 bg-white p-5 text-xs text-stone-600 shadow-sm" style={{ borderRadius: 12 }}>
        <span className="flex items-center gap-1.5">
          <span className="h-3 w-5" style={{ background: "var(--cmp-a-strong)", borderRadius: 3 }} /> A · giống ≥90%
          {colorBlind && <span className="font-semibold">▬ nét liền</span>}
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-3 w-5" style={{ background: "var(--cmp-a-weak)", borderRadius: 3 }} /> A · giống ≥75%
          {colorBlind && <span className="font-semibold">┈ nét đứt</span>}
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-3 w-5" style={{ background: "var(--cmp-b-strong)", borderRadius: 3 }} /> B · giống ≥90%
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-3 w-5" style={{ background: "var(--cmp-b-weak)", borderRadius: 3 }} /> B · giống ≥75%
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-3 w-5 border border-stone-200 bg-white" style={{ borderRadius: 3 }} /> Khác nhau — không tô
        </span>
        <span className="ml-auto text-stone-500">
          {colorBlind
            ? "Bật mù màu: phân đoạn bằng viền trái + nét liền/đứt, không chỉ phụ thuộc màu."
            : "Chỉ dòng trùng từ 75% token trở lên; dòng trống không tính và không tô."}
        </span>
      </div>

      {/* Bảng diff dạng chữ cho screen reader / người dùng không thấy màu */}
      <section className="rounded-xl border border-stone-200 bg-white p-5 shadow-sm" style={{ borderRadius: 12 }}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-stone-900">Tìm kiếm mã nguồn trên Internet</h2>
            <p className="mt-1 text-xs text-stone-600">
              Tạo truy vấn từ mã đã chọn, tìm trên nguồn công khai, tải nội dung và so khớp với bài hiện tại. Chỉ dùng làm dấu hiệu tham khảo.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={webSearchTarget}
              onChange={(e) => setWebSearchTarget(e.target.value as "A" | "B")}
              className="rounded-lg border border-stone-200 bg-white px-2.5 py-2 text-xs font-medium text-stone-700 shadow-sm"
              aria-label="Chọn bài để tìm trên Internet"
            >
              <option value="A">Bài A: {a?.fileName ?? ""}</option>
              <option value="B">Bài B: {b?.fileName ?? ""}</option>
            </select>
            <input
              type="text"
              value={webQuery}
              onChange={(e) => setWebQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void runQuerySearch();
              }}
              placeholder="Từ khóa hoặc một dòng code…"
              className="w-56 rounded-lg border border-stone-200 bg-white px-2.5 py-2 text-xs text-stone-800 shadow-sm placeholder:text-stone-400"
              aria-label="Từ khóa tìm mã nguồn trên Internet"
            />
            <select
              value={webQueryTopK}
              onChange={(e) => setWebQueryTopK(Number(e.target.value))}
              className="rounded-lg border border-stone-200 bg-white px-2.5 py-2 text-xs font-medium text-stone-700 shadow-sm"
              aria-label="Số kết quả tối đa (top-k)"
            >
              {[3, 5, 10, 15].map((k) => (
                <option key={k} value={k}>Top {k}</option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => void runQuerySearch()}
              disabled={Boolean(webSearchLoading) || !webQuery.trim()}
              className="inline-flex items-center gap-2 rounded-xl border border-stone-300 bg-white px-3 py-2 text-xs font-semibold text-stone-800 shadow-sm transition hover:bg-stone-50 disabled:opacity-50"
            >
              <FaMagnifyingGlass /> Tìm theo từ khóa
            </button>
            <button
              type="button"
              onClick={() => void runInternetSearch()}
              disabled={Boolean(webSearchLoading) || !a || !b}
              className="inline-flex items-center gap-2 rounded-xl bg-stone-900 px-3 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-stone-800 disabled:opacity-50"
            >
              <FaMagnifyingGlass /> {webSearchLoading ? "Đang tìm..." : "Tìm từ bài đang chọn"}
            </button>
            <button
              type="button"
              onClick={() => void loadLatestInternetSearch()}
              disabled={webSearchLoading === "search" || !a || !b}
              className="rounded-xl border border-stone-200 bg-white px-3 py-2 text-xs font-semibold text-stone-700 shadow-sm transition hover:bg-stone-50 disabled:opacity-50"
            >
              Lần tìm gần nhất
            </button>
            {webSearchLoading === "search" && (
              <button
                type="button"
                onClick={cancelInternetSearch}
                className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800 shadow-sm transition hover:bg-amber-100"
              >
                Huỷ
              </button>
            )}
          </div>
        </div>

        {webSearchError && (
          <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
            {webSearchError}
          </p>
        )}

        {webSearch && (
          <div className="mt-4 space-y-3">
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-stone-600">
              <span>Trạng thái: <span className="font-semibold text-stone-800">{webSearch.status ?? "—"}</span></span>
              <span>Nguồn: <span className="font-semibold text-stone-800">{(webSearch.providers ?? []).join(", ") || "—"}</span></span>
              <span>Truy vấn: <span className="font-semibold text-stone-800">{webSearch.totalQueries ?? 0}</span></span>
              <span>Kết quả thô: <span className="font-semibold text-stone-800">{webSearch.totalResults ?? 0}</span></span>
              <span>Khớp: <span className="font-semibold text-stone-800">{(webSearch.matches ?? []).length}</span></span>
            </div>

            {(webSearch.matches ?? []).length === 0 ? (
              <p className="rounded-lg border border-dashed border-stone-200 bg-stone-50 px-4 py-4 text-sm text-stone-600">
                Không tìm thấy mã nguồn công khai đủ giống. Nếu chưa bật, hãy cấu hình <code>ppa.internet-search.enabled=true</code> và token provider.
              </p>
            ) : (
              <div className="overflow-auto rounded-xl border border-stone-100">
                <table className="w-full min-w-[860px] border-collapse text-xs">
                  <thead>
                    <tr className="bg-stone-50 text-left text-stone-600">
                      <th className="px-3 py-2">Nguồn</th>
                      <th className="px-3 py-2">Kho / File</th>
                      <th className="px-3 py-2 text-right">Giống</th>
                      <th className="px-3 py-2">Thuật toán</th>
                      <th className="px-3 py-2">Trích đoạn</th>
                      <th className="px-3 py-2">Liên kết</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(webSearch.matches ?? []).map((m, i) => (
                      <tr
                        key={m.matchId ?? i}
                        className="cursor-pointer border-t border-stone-100 align-top hover:bg-stone-50"
                        title="Bấm để khoanh vùng dòng khớp trong bài đang chọn"
                        onClick={() => focusInternetMatch(m)}
                      >
                        <td className="px-3 py-2 font-medium text-stone-800">{m.provider ?? "—"}</td>
                        <td className="px-3 py-2 text-stone-700">
                          <div className="max-w-[260px] truncate font-semibold text-stone-800" title={m.repositoryName ?? ""}>{m.repositoryName || "—"}</div>
                          <div className="max-w-[260px] truncate text-stone-500" title={m.filePath ?? ""}>{m.filePath || m.language || ""}</div>
                        </td>
                        <td className="px-3 py-2 text-right font-semibold text-stone-900">{m.similarityScore != null ? `${m.similarityScore}%` : "—"}</td>
                        <td className="px-3 py-2 text-stone-600">{m.matchingAlgorithm ?? "—"}</td>
                        <td className="px-3 py-2 text-stone-600">
                          <div className="max-w-[320px] truncate" title={m.matchedExcerpt ?? ""}>{m.matchedExcerpt || "—"}</div>
                        </td>
                        <td className="px-3 py-2">
                          {m.sourceUrl ? (
                            <a
                              href={m.sourceUrl}
                              target="_blank"
                              rel="noreferrer"
                              onClick={(e) => e.stopPropagation()}
                              className="font-semibold text-stone-700 underline underline-offset-2 hover:text-stone-900"
                            >
                              Mở
                            </a>
                          ) : "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </section>

      <details className="rounded-xl border border-stone-200 bg-white p-5 shadow-sm" style={{ borderRadius: 12 }}>
        <summary className="cursor-pointer text-sm font-semibold text-stone-900">Phương pháp phát hiện đoạn trùng</summary>
        <div className="mt-3 space-y-2 text-xs leading-relaxed text-stone-600">
          <p>
            Mỗi dòng được chuẩn hóa và tách thành token. Độ giống của cặp dòng tính bằng hệ số Dice
            (2 × số token chung / tổng token hai dòng) và chỉ tính trên dòng có nội dung, bỏ qua dòng trống.
          </p>
          <p>
            Các dòng có độ giống ≥ 75% được ghép thành cặp tương ứng; các đoạn liền mạch được nối tiếp
            khi vị trí dòng hai bên giữ nguyên khoảng lệch. Điểm ≥ 90% hiển thị đậm hơn (giống mạnh).
          </p>
          <p>
            Điểm phần trăm mỗi bài là tỉ lệ dòng có nội dung được ghép khớp. Đây là chỉ báo hỗ trợ giảng viên,
            không thay thế đánh giá thủ công dựa trên bằng chứng.
          </p>
        </div>
      </details>

      <details className="rounded-xl border border-stone-200 bg-white p-5 shadow-sm" style={{ borderRadius: 12 }}>
        <summary className="cursor-pointer text-sm font-semibold text-stone-900">Xem dạng bảng (cho trình đọc màn hình)</summary>
        <table className="mt-3 w-full border-collapse text-xs">
          <caption className="pb-2 text-left text-stone-600">Các đoạn giống nhau theo dòng (chỉ tính dòng ≥75%).</caption>
          <thead>
            <tr className="text-left text-stone-500">
              <th className="border border-stone-200 px-2 py-1">Bên A</th>
              <th className="border border-stone-200 px-2 py-1">Điểm</th>
              <th className="border border-stone-200 px-2 py-1">Bên B</th>
              <th className="border border-stone-200 px-2 py-1">Điểm</th>
            </tr>
          </thead>
          <tbody>
            {scored.a.map((l, i) => {
              const r = scored.b[Math.min(i, scored.b.length - 1)];
              if (!r) return null;
              const mA = !l.blank && l.score >= SIM_THRESHOLD;
              const mB = !r.blank && r.score >= SIM_THRESHOLD;
              if (!mA && !mB) return null;
              return (
                <tr key={i} className="align-top">
                  <td className="border border-stone-200 px-2 py-1 font-mono">{l.text.slice(0, 60) || "—"}</td>
                  <td className="border border-stone-200 px-2 py-1">{mA ? `${Math.round(l.score * 100)}%` : "—"}</td>
                  <td className="border border-stone-200 px-2 py-1 font-mono">{r.text.slice(0, 60) || "—"}</td>
                  <td className="border border-stone-200 px-2 py-1">{mB ? `${Math.round(r.score * 100)}%` : "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </details>
    </div>
  );
}

