import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { RefObject } from "react";
import { useSearchParams } from "react-router-dom";
import { FaArrowLeft, FaArrowsLeftRight, FaCheck, FaCodeCompare, FaCopy, FaLink, FaMagnifyingGlass, FaPrint } from "react-icons/fa6";
import { api, type InternetSearchResponseDto } from "../lib/api";
import type { Submission } from "../data/types";
import RouteSkeleton from "../shared/Components/UI/feedback/RouteSkeleton";
import { useBackendData } from "../shared/hook/backend-data-context";
import { useToast } from "../shared/Components/UI/feedback/Toast";
import { usePrefs } from "../shared/hook/prefs-context";

// ---------------------------------------------------------------------------
// Äá»‘i chiáº¿u á»Ÿ má»©c dÃ²ng:
//  - DÃ²ng trá»‘ng: KHÃ”NG tÃ­nh vÃ o tá»‰ lá»‡ vÃ  KHÃ”NG tÃ´ (khÃ´ng cÃ³ ná»™i dung Ä‘á»ƒ Ä‘áº¡o vÄƒn).
//  - DÃ²ng chá»‰ cÃ³ dáº¥u (`{`, `}`, `};`...): chá»‰ tÃ­nh khi náº±m trong má»™t khá»‘i
//    giá»‘ng liá»n máº¡ch â€” khá»›p theo ngá»¯ cáº£nh, khÃ´ng tÃ´ láº» táº».
//  - DÃ²ng cÃ³ ná»™i dung: khá»›p theo token (Dice), khÃ´ng phá»¥ thuá»™c vá»‹ trÃ­ dÃ²ng.
// ---------------------------------------------------------------------------

const SIM_THRESHOLD = 0.75;
const STRONG_MATCH = 0.9;

const tokenize = (line: string) =>
  line.toLowerCase().split(/[^a-z0-9_]+/g).filter(Boolean);

const normalize = (line: string) => line.trim().replace(/\s+/g, " ");

const isBlank = (line: string) => normalize(line) === "";

interface ScoredLine {
  text: string;
  /** 0..1 â€” Ä‘á»™ giá»‘ng vá»›i dÃ²ng Ä‘Æ°á»£c ghÃ©p bÃªn kia; 0 = khÃ´ng ghÃ©p. */
  score: number;
  /** DÃ²ng trá»‘ng: khÃ´ng tÃ­nh vÃ o tá»‰ lá»‡, khÃ´ng tÃ´. */
  blank: boolean;
}

/** Dice coefficient trÃªn táº­p token â€” á»•n Ä‘á»‹nh hÆ¡n Ä‘áº¿m trÃ¹ng thÃ´. */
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
  const matchOfA = new Map<number, number>(); // dÃ²ng A -> dÃ²ng B
  const usedB = new Set<number>();

  // --- 1. GhÃ©p cÃ¡c dÃ²ng cÃ³ ná»™i dung ---------------------------------------
  // Chá»‰ so nhá»¯ng cáº·p cÃ³ chung Ã­t nháº¥t má»™t token (inverted index) Ä‘á»ƒ khÃ´ng
  // pháº£i quÃ©t toÃ n bá»™ nÃ—m.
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

  // --- 2. Láº¥p cÃ¡c dÃ²ng náº±m giá»¯a hai má»‘c Ä‘Ã£ khá»›p cÃ¹ng Ä‘á»™ lá»‡ch -------------
  // (dáº¥u ngoáº·c trong má»™t khá»‘i copy). Chá»‰ láº¥p khi hai bÃªn giá»‘ng nhau tá»«ng
  // kÃ½ tá»±; dÃ²ng trá»‘ng Ä‘á»ƒ nguyÃªn vÃ¬ khÃ´ng cÃ³ ná»™i dung.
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
    // CÃ¹ng Ä‘á»™ lá»‡ch => lÃ  má»™t khá»‘i liá»n máº¡ch, khÃ´ng pháº£i ghÃ©p ngáº«u nhiÃªn.
    if (span > 1 && span === q.j - p.j && span <= 40) {
      for (let t = 1; t < span; t += 1) fill(p.i + t, p.j + t);
    }
  }

  // --- 3. Dáº¥u Ä‘Ã³ng/má»Ÿ sÃ¡t ngay khá»‘i giá»‘ng (cÃ¹ng Ä‘á»™ lá»‡ch) -----------------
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
        if (na[i] === "" || ta[i].size > 0) continue; // chá»‰ dÃ²ng dáº¥u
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

/** Tá»‰ lá»‡ giá»‘ng â€” chá»‰ tÃ­nh trÃªn dÃ²ng cÃ³ ná»™i dung. */
const similarity = (lines: ScoredLine[]) => {
  const content = lines.filter((l) => !l.blank);
  if (content.length === 0) return 0;
  const matched = content.filter((l) => l.score >= SIM_THRESHOLD).length;
  return Math.round((matched / content.length) * 100);
};

/** Sá»‘ dÃ²ng thá»±c sá»± giá»‘ng (khÃ´ng tÃ­nh dÃ²ng trá»‘ng). */
const matchedCount = (lines: ScoredLine[]) =>
  lines.filter((l) => !l.blank && l.score >= SIM_THRESHOLD).length;

function shadeSide(score: number, side: "A" | "B", blank: boolean) {
  if (blank || score < SIM_THRESHOLD) return "transparent";
  if (side === "A") return score >= STRONG_MATCH ? "var(--cmp-a-strong)" : "var(--cmp-a-weak)";
  return score >= STRONG_MATCH ? "var(--cmp-b-strong)" : "var(--cmp-b-weak)";
}

const LINE_H = 20; // khá»›p leading-5
const PAD_Y = 12; // khá»›p py-3
const VIEW_H = 300; // chiá»u cao tá»‘i Ä‘a; ngáº¯n hÆ¡n thÃ¬ khung co theo code
// Tá»‡p ráº¥t dÃ i: chá»‰ dá»±ng DOM cho vÃ¹ng Ä‘ang nhÃ¬n tháº¥y (cá»™ng Ä‘oáº¡n Ä‘á»‡m) Ä‘á»ƒ khÃ´ng
// táº¡o hÃ ng chá»¥c nghÃ¬n pháº§n tá»­ cho cá»™t sá»‘ dÃ²ng vÃ  lá»›p tÃ´ sÃ¡ng.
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
}: {
  code: string;
  onChange: (v: string) => void;
  scoredLines: ScoredLine[];
  side: "A" | "B";
  colorBlind: boolean;
  scrollRef?: RefObject<HTMLDivElement | null>;
  onScroll?: () => void;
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

  // Äá»•i bÃ i/Ä‘á»•i tá»‡p cÃ³ thá»ƒ lÃ m vÃ¹ng cuá»™n nháº£y vá» Ä‘áº§u â€” Ä‘á»“ng bá»™ láº¡i cá»­a sá»• dÃ²ng.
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
          {side} Â· {scoredLines.length} dÃ²ng
        </span>
        <span className="flex flex-wrap items-center gap-2 text-xs text-stone-500">
          <span
            className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-semibold"
            style={{
              background: side === "A" ? "var(--cmp-a-badge)" : "var(--cmp-b-badge)",
              color: side === "A" ? "var(--cmp-a-text)" : "var(--cmp-b-text)",
            }}
          >
            {sameCount} dÃ²ng giá»‘ng
          </span>
          <span>{blankCount} dÃ²ng trá»‘ng Â· khÃ´ng tÃ­nh</span>
        </span>
      </div>

      {/*
        Má»™t vÃ¹ng cuá»™n duy nháº¥t chá»©a sá»‘ dÃ²ng + code + lá»›p highlight.
        Nhá» váº­y mÃ u ná»n luÃ´n bÃ¡m Ä‘Ãºng dÃ²ng khi cuá»™n, vÃ  khÃ´ng lá»‡ch padding.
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
          {/* Cá»™t sá»‘ dÃ²ng â€” dÃ­nh bÃªn trÃ¡i khi cuá»™n ngang */}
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
            {/* Lá»›p highlight Náº°M DÆ¯á»šI chá»¯ code */}
            <div className="pointer-events-none absolute inset-0 z-0" aria-hidden>
              <div style={{ paddingTop: PAD_Y + offsetY, paddingBottom: PAD_Y }}>
                {visibleLines.map((l, index) => {
                  const bg = shadeSide(l.score, side, l.blank);
                  const matched = !l.blank && l.score >= SIM_THRESHOLD;
                  const strong = l.score >= STRONG_MATCH;
                  return (
                    <div
                      key={firstLine + index}
                      className={matched && colorBlind ? "cmp-match-line" : undefined}
                      style={{
                        height: LINE_H,
                        background: bg,
                        // Cháº¿ Ä‘á»™ mÃ¹ mÃ u: khÃ´ng phá»¥ thuá»™c mÃ u â†’ thÃªm viá»n trÃ¡i + nÃ©t Ä‘á»©t/nÃ©t liá»n.
                        borderLeft: matched && colorBlind ? `4px solid ${side === "A" ? "var(--cmp-a-text)" : "var(--cmp-b-text)"}` : "4px solid transparent",
                        borderBottom: matched && colorBlind ? (strong ? "2px solid currentColor" : "2px dotted currentColor") : "2px solid transparent",
                        color: side === "A" ? "var(--cmp-a-text)" : "var(--cmp-b-text)",
                        boxSizing: "border-box",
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
              aria-label={`Chá»‰nh sá»­a code ${side}`}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

/** BÃ i ná»™p trá»‘ng â€” chá»‰ dÃ¹ng lÃ m placeholder khi chÆ°a cÃ³ dá»¯ liá»‡u tháº­t nÃ o á»Ÿ UI chá»n bÃ i. */
const emptySubmission: Submission = {
  id: "",
  fileName: "â€”",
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
  // Nguá»“n dá»¯ liá»‡u THáº¬T tá»« backend (UI giá»¯ nguyÃªn 100%).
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
  const [webSearchLoading, setWebSearchLoading] = useState(false);
  const [webSearchError, setWebSearchError] = useState<string | null>(null);
  const [webSearchTarget, setWebSearchTarget] = useState<"A" | "B">("A");
  const [matchIndex, setMatchIndex] = useState(-1);
  const scrollARef = useRef<HTMLDivElement>(null);
  const scrollBRef = useRef<HTMLDivElement>(null);
  const syncingScroll = useRef(false);

  // CÃ¡ch chá»n bÃ i: chá»n 1 trong 2 option
  const [pickMode, setPickMode] = useState<"pair" | "manual">("pair");
  const [selPair, setSelPair] = useState(pairRelations[0]?.id ?? "");

  const scored = useMemo(() => scoreLines(codeA, codeB), [codeA, codeB]);
  const localPctA = similarity(scored.a);
  const localPctB = similarity(scored.b);
  // Äiá»ƒm tá»•ng há»£p lÃ  dá»¯ liá»‡u THáº¬T cá»§a backend cho Ä‘Ãºng cáº·p bÃ i Ä‘ang má»Ÿ.
  // Chá»‰ khi backend khÃ´ng cÃ³ cáº·p nÃ y (ngÆ°á»i dÃ¹ng tá»± chá»n 2 bÃ i báº¥t ká»³) má»›i
  // dÃ¹ng Ä‘iá»ƒm Æ°á»›c lÆ°á»£ng cá»¥c bá»™ Ä‘á»ƒ khÃ´ng lÃ m trá»‘ng giao diá»‡n.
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

  // CÃ¡c Ä‘oáº¡n trÃ¹ng liÃªn tiáº¿p (gá»™p cÃ¡c dÃ²ng khá»›p sÃ¡t nhau thÃ nh má»™t Ä‘oáº¡n).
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
    // Cháº·n Ä‘á»“ng bá»™ cuá»™n trong lÃºc nháº£y Ä‘á»ƒ hai bÃªn giá»¯ Ä‘Ãºng dÃ²ng tÆ°Æ¡ng á»©ng cá»§a Ä‘oáº¡n.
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
    // Láº¥y code THáº¬T cá»§a hai bÃ i tá»« backend (highlight endpoint tÃ¡i táº¡o tá»«ng dÃ²ng).
    setCodeA("");
    setCodeB("");
    try {
      const [textX, textY] = await Promise.all([getSnippetCode(x.id), getSnippetCode(y.id)]);
      if (textX == null && textY == null) {
        toast.error(
          "KhÃ´ng táº£i Ä‘Æ°á»£c ná»™i dung code",
          "Backend khÃ´ng tráº£ vá» ná»™i dung cá»§a cáº£ hai bÃ i â€” hÃ£y kiá»ƒm tra dá»¯ liá»‡u Ä‘Ã£ Ä‘Æ°á»£c quÃ©t.",
        );
        return;
      }
      if (textX == null) {
        toast.error("KhÃ´ng táº£i Ä‘Æ°á»£c bÃ i A", `KhÃ´ng tÃ¬m tháº¥y ná»™i dung cá»§a ${x.fileName} trÃªn backend.`);
      }
      if (textY == null) {
        toast.error("KhÃ´ng táº£i Ä‘Æ°á»£c bÃ i B", `KhÃ´ng tÃ¬m tháº¥y ná»™i dung cá»§a ${y.fileName} trÃªn backend.`);
      }
      if (textX != null) setCodeA(textX);
      if (textY != null) setCodeB(textY);
    } catch {
      toast.error("Lá»—i khi táº£i code", "KhÃ´ng nháº­n Ä‘Æ°á»£c ná»™i dung code tá»« backend.");
    }
  }, [getSnippetCode, toast]);

  // VÃ o tháº³ng mÃ n so sÃ¡nh khi URL cÃ³ ?a=&b= (hoáº·c ?file=) â€” dá»¯ liá»‡u backend
  // cÃ³ thá»ƒ vá» sau khi trang Ä‘Ã£ mount, nÃªn chá» danh sÃ¡ch sáºµn sÃ ng rá»“i má»›i má»Ÿ.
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

  const runInternetSearch = async () => {
    const target = webSearchTarget === "A" ? a : b;
    if (!target) return;
    const snippetId = Number(target.id);
    if (!Number.isFinite(snippetId) || snippetId <= 0) {
      setWebSearchError("Bài này chưa có mã snippet hợp lệ để tìm trên Internet.");
      setWebSearch(null);
      return;
    }
    setWebSearchLoading(true);
    setWebSearchError(null);
    try {
      const result = await api.searchInternetCode(snippetId);
      setWebSearch(result);
      if (result.status === "FAILED" && result.errorMessage) {
        setWebSearchError(result.errorMessage);
      }
    } catch (err) {
      setWebSearch(null);
      setWebSearchError(err instanceof Error ? err.message : "Không thể tìm kiếm trên Internet.");
    } finally {
      setWebSearchLoading(false);
    }
  };

  const copy = async (side: "A" | "B") => {
    await navigator.clipboard.writeText(side === "A" ? codeA : codeB).catch(() => {});
    setCopied(side);
    toast.success(`ÄÃ£ sao chÃ©p code bÃ i ${side}`);
    window.setTimeout(() => setCopied(null), 1500);
  };

  const labelText = (label: Submission["label"]) =>
    label === "plagiarism" ? "Cáº§n xem láº¡i" : label === "suspicious" ? "Nghi ngá»" : "KhÃ´ng cÃ³ dáº¥u hiá»‡u";

  // ChÆ°a chá»n Ä‘á»§ hai bÃ i (hoáº·c chÆ°a cÃ³ dá»¯ liá»‡u tháº­t) â†’ khÃ´ng render mÃ n so sÃ¡nh.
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
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-stone-500">PPA / So sÃ¡nh</p>
          <h1 className="mt-2 flex items-center gap-2 font-serif text-3xl font-semibold tracking-tight text-stone-900 md:text-4xl">
            <FaCodeCompare className="text-stone-600" /> Chá»n hai bÃ i Ä‘á»ƒ Ä‘á»‘i chiáº¿u
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-stone-600">
            Chá»n má»™t trong hai cÃ¡ch bÃªn dÆ°á»›i, rá»“i má»Ÿ trang so sÃ¡nh song song.
          </p>
        </div>

        {/* 2 option â€” chá»n 1 trong 2 */}
        <div className="grid gap-3 sm:grid-cols-2" role="group" aria-label="CÃ¡ch chá»n hai bÃ i">
          <button {...modeCard("pair")}>
            <span className="flex items-center gap-2 text-sm font-semibold">
              <FaLink className={pickMode === "pair" ? "text-stone-200" : "text-stone-500"} />
              Cáº·p cÃ³ Ä‘iá»ƒm tÆ°Æ¡ng Ä‘á»“ng cao
            </span>
            <span className={`mt-1 block text-xs ${pickMode === "pair" ? "text-stone-200" : "text-stone-600"}`}>
              Chá»n tá»« danh sÃ¡ch cáº·p há»‡ thá»‘ng Ä‘Ã£ phÃ¡t hiá»‡n.
            </span>
          </button>
          <button {...modeCard("manual")}>
            <span className="flex items-center gap-2 text-sm font-semibold">
              <FaArrowsLeftRight className={pickMode === "manual" ? "text-stone-200" : "text-stone-500"} />
              Tá»± chá»n hai bÃ i
            </span>
            <span className={`mt-1 block text-xs ${pickMode === "manual" ? "text-stone-200" : "text-stone-600"}`}>
              Báº¥m chá»n Ã´ bÃ i A vÃ  bÃ i B trong danh sÃ¡ch.
            </span>
          </button>
        </div>

        {pickMode === "pair" ? (
          <section className="rounded-xl border border-stone-200 bg-white p-5 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md" style={{ borderRadius: 12 }}>
            <label htmlFor="pair-select" className="mb-2 block text-sm font-semibold text-stone-900">
              Cáº·p bÃ i tÆ°Æ¡ng Ä‘á»“ng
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
                    {left.fileName} â†” {right.fileName} Â· {left.studentName} vs {right.studentName} Â· {p.similarity}%
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={!selectedPair}
                onClick={() => selectedPair && void open(selectedPair.left, selectedPair.right)}
                className="inline-flex items-center gap-2 rounded-xl bg-stone-900 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:-translate-y-0.5 hover:bg-stone-800 hover:shadow-md disabled:opacity-40"
              >
                <FaCodeCompare /> Xem hai bÃ i nÃ y
              </button>
            </div>
            <p className="mt-2 text-xs text-stone-600">
              {selectedPair
                ? `${selectedPair.p.similarity}% tÆ°Æ¡ng Ä‘á»“ng Â· ${labelText(selectedPair.left.label)}`
                : "ChÆ°a cÃ³ cáº·p nÃ o Ä‘Æ°á»£c phÃ¡t hiá»‡n."}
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
                    <h2 className="text-sm font-semibold text-stone-900">BÃ i {side}</h2>
                    <span className="truncate text-xs text-stone-600">
                      {selected.fileName} Â· {selected.similarity}%
                    </span>
                  </div>

                  {/* Danh sÃ¡ch bÃ i ná»™p â€” má»—i bÃ i lÃ  má»™t Ã´ báº¥m chá»n */}
                  <div
                    className="max-h-72 space-y-1.5 overflow-y-auto pr-1"
                    role="listbox"
                    aria-label={`Chá»n bÃ i ${side}`}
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
                              {s.fileName} â€” {s.studentName}
                            </span>
                            <span
                              className={`mt-0.5 block truncate text-xs ${
                                active ? "text-stone-200" : "text-stone-600"
                              }`}
                            >
                              {s.studentCode} Â· Lá»›p {s.className} Â· {labelText(s.label)}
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
                <span className="mx-1 text-stone-500">â†”</span>
                <span className="font-medium text-stone-900">{bSel.fileName}</span>
              </p>
              <button
                type="button"
                onClick={() => void open(aSel, bSel)}
                className="inline-flex items-center gap-2 rounded-xl bg-stone-900 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:-translate-y-0.5 hover:bg-stone-800 hover:shadow-md"
              >
                <FaCodeCompare /> Xem hai bÃ i nÃ y
              </button>
            </div>
          </section>
        )}
      </div>
    );
  }

  // MÃ n so sÃ¡nh luÃ´n cáº§n Ä‘á»§ hai bÃ i.
  if (!a || !b) {
    return <RouteSkeleton />;
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-stone-200/80 pb-6">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-stone-500">PPA / So sÃ¡nh</p>
          <h1 className="mt-2 flex items-center gap-2 font-serif text-3xl font-semibold tracking-tight text-stone-900 md:text-4xl">
            <FaCodeCompare className="text-stone-600" /> So sÃ¡nh hai Ä‘oáº¡n code
          </h1>
        </div>
        <div className="flex max-w-full flex-wrap items-center gap-3 rounded-xl border border-stone-200 bg-white px-4 py-3 shadow-sm sm:px-5" style={{ borderRadius: 12 }}>
          <div className="text-right">
            <p className="text-xs font-semibold uppercase tracking-wide text-stone-500">TÆ°Æ¡ng Ä‘á»“ng</p>
            <p className="font-serif text-3xl font-semibold text-red-700">{currentPct}%</p>
          </div>
          <div className="h-10 w-px bg-stone-200" />
          <div className="text-sm text-stone-600">
            <p>
              <span className="font-semibold text-stone-900">A {pctA}%</span> Â·{" "}
              <span className="font-semibold text-stone-900">B {pctB}%</span>
            </p>
            <p className="text-xs text-stone-500">CÃ ng xanh Ä‘áº­m cÃ ng giá»‘ng</p>
          </div>
          <button
            onClick={swap}
            className="ml-2 inline-flex items-center gap-1.5 rounded-xl border border-stone-300 bg-white px-3 py-2 text-xs font-semibold text-stone-700 shadow-sm transition hover:-translate-y-0.5 hover:border-stone-400 hover:bg-stone-50 hover:shadow-md"
          >
            <FaArrowsLeftRight /> Äáº£o
          </button>
          <button
            onClick={() => setView("picker")}
            className="inline-flex items-center gap-1.5 rounded-xl border border-transparent px-3 py-2 text-xs font-semibold text-stone-600 transition hover:bg-stone-50 hover:text-stone-900"
          >
            <FaArrowLeft /> Äá»•i bÃ i
          </button>
          <button
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-transparent px-3 py-2 text-xs font-semibold text-stone-600 transition hover:bg-stone-50 hover:text-stone-900"
            title="In trang so sÃ¡nh nÃ y"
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
            MÃ¹ mÃ u
          </label>
        </div>
      </div>

      {/* Tabs cho mobile: trÃ¡nh 2 cá»™t bá»‹ Ã©p */}
      <div className="flex gap-1 rounded-xl border border-stone-200 bg-white p-1 shadow-sm lg:hidden" role="tablist" aria-label="Chá»n khung code hiá»ƒn thá»‹">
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
            {tab === "both" ? "Cáº£ hai" : `BÃ i ${tab}`}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-stone-200 bg-white px-4 py-3 text-xs shadow-sm" style={{ borderRadius: 12 }}>
        <span className="font-semibold text-stone-700">Äoáº¡n trÃ¹ng</span>
        <span className="text-stone-600">{segments.length > 0 ? `${Math.max(0, matchIndex) + 1}/${segments.length}` : "0"}</span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => goToMatch(-1)}
            disabled={segments.length === 0}
            className="rounded-lg border border-stone-200 bg-white px-2.5 py-1 font-semibold text-stone-700 transition hover:border-stone-300 hover:bg-stone-50 disabled:opacity-40"
            aria-label="Äoáº¡n trÃ¹ng trÆ°á»›c"
          >
            â† TrÆ°á»›c
          </button>
          <button
            type="button"
            onClick={() => goToMatch(1)}
            disabled={segments.length === 0}
            className="rounded-lg border border-stone-200 bg-white px-2.5 py-1 font-semibold text-stone-700 transition hover:border-stone-300 hover:bg-stone-50 disabled:opacity-40"
            aria-label="Äoáº¡n trÃ¹ng tiáº¿p theo"
          >
            Sau â†’
          </button>
        </div>
        <span className="ml-auto text-stone-500">
          Cuá»™n hai bÃªn Ä‘Æ°á»£c Ä‘á»“ng bá»™. Nháº¥n TrÆ°á»›c/Sau Ä‘á»ƒ nháº£y tá»›i tá»«ng Ä‘oáº¡n trÃ¹ng.
        </span>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <section className={`min-w-0 space-y-3 ${mobileTab === "B" ? "hidden lg:block" : ""}`}>
          <div className="flex items-center justify-between">
            <h2 className="truncate text-sm font-semibold text-stone-900">A Â· {a.fileName} â€” {a.studentName} Â· {pctA}%</h2>
            <button onClick={() => copy("A")} className="inline-flex items-center gap-1 text-xs font-medium text-stone-600 hover:text-stone-900">
              {copied === "A" ? <FaCheck className="text-emerald-600" /> : <FaCopy />} {copied === "A" ? "ÄÃ£ sao chÃ©p" : "Sao chÃ©p"}
            </button>
          </div>
          <CodeEditor code={codeA} onChange={setCodeA} scoredLines={scored.a} side="A" colorBlind={colorBlind} scrollRef={scrollARef} onScroll={() => syncScroll("A")} />
        </section>

        <section className={`min-w-0 space-y-3 ${mobileTab === "A" ? "hidden lg:block" : ""}`}>
          <div className="flex items-center justify-between">
            <h2 className="truncate text-sm font-semibold text-stone-900">B Â· {b.fileName} â€” {b.studentName} Â· {pctB}%</h2>
            <button onClick={() => copy("B")} className="inline-flex items-center gap-1 text-xs font-medium text-stone-600 hover:text-stone-900">
              {copied === "B" ? <FaCheck className="text-emerald-600" /> : <FaCopy />} {copied === "B" ? "ÄÃ£ sao chÃ©p" : "Sao chÃ©p"}
            </button>
          </div>
          <CodeEditor code={codeB} onChange={setCodeB} scoredLines={scored.b} side="B" colorBlind={colorBlind} scrollRef={scrollBRef} onScroll={() => syncScroll("B")} />
        </section>
      </div>

      <div className="flex flex-wrap items-center gap-4 rounded-xl border border-stone-200 bg-white p-5 text-xs text-stone-600 shadow-sm" style={{ borderRadius: 12 }}>
        <span className="flex items-center gap-1.5">
          <span className="h-3 w-5" style={{ background: "var(--cmp-a-strong)", borderRadius: 3 }} /> A Â· giá»‘ng â‰¥90%
          {colorBlind && <span className="font-semibold">â–¬ nÃ©t liá»n</span>}
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-3 w-5" style={{ background: "var(--cmp-a-weak)", borderRadius: 3 }} /> A Â· giá»‘ng â‰¥75%
          {colorBlind && <span className="font-semibold">â”ˆ nÃ©t Ä‘á»©t</span>}
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-3 w-5" style={{ background: "var(--cmp-b-strong)", borderRadius: 3 }} /> B Â· giá»‘ng â‰¥90%
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-3 w-5" style={{ background: "var(--cmp-b-weak)", borderRadius: 3 }} /> B Â· giá»‘ng â‰¥75%
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-3 w-5 border border-stone-200 bg-white" style={{ borderRadius: 3 }} /> KhÃ¡c nhau â€” khÃ´ng tÃ´
        </span>
        <span className="ml-auto text-stone-500">
          {colorBlind
            ? "Báº­t mÃ¹ mÃ u: phÃ¢n Ä‘oáº¡n báº±ng viá»n trÃ¡i + nÃ©t liá»n/Ä‘á»©t, khÃ´ng chá»‰ phá»¥ thuá»™c mÃ u."
            : "Chá»‰ dÃ²ng trÃ¹ng tá»« 75% token trá»Ÿ lÃªn; dÃ²ng trá»‘ng khÃ´ng tÃ­nh vÃ  khÃ´ng tÃ´."}
        </span>
      </div>

      {/* Báº£ng diff dáº¡ng chá»¯ cho screen reader / ngÆ°á»i dÃ¹ng khÃ´ng tháº¥y mÃ u */}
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
            <button
              type="button"
              onClick={() => void runInternetSearch()}
              disabled={webSearchLoading || !a || !b}
              className="inline-flex items-center gap-2 rounded-xl bg-stone-900 px-3 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-stone-800 disabled:opacity-50"
            >
              <FaMagnifyingGlass /> {webSearchLoading ? "Đang tìm..." : "Tìm trên Internet"}
            </button>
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
                      <tr key={m.matchId ?? i} className="border-t border-stone-100 align-top">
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
                            <a href={m.sourceUrl} target="_blank" rel="noreferrer" className="font-semibold text-stone-700 underline underline-offset-2 hover:text-stone-900">Mở</a>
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
        <summary className="cursor-pointer text-sm font-semibold text-stone-900">PhÆ°Æ¡ng phÃ¡p phÃ¡t hiá»‡n Ä‘oáº¡n trÃ¹ng</summary>
        <div className="mt-3 space-y-2 text-xs leading-relaxed text-stone-600">
          <p>
            Má»—i dÃ²ng Ä‘Æ°á»£c chuáº©n hÃ³a vÃ  tÃ¡ch thÃ nh token. Äá»™ giá»‘ng cá»§a cáº·p dÃ²ng tÃ­nh báº±ng há»‡ sá»‘ Dice
            (2 Ã— sá»‘ token chung / tá»•ng token hai dÃ²ng) vÃ  chá»‰ tÃ­nh trÃªn dÃ²ng cÃ³ ná»™i dung, bá» qua dÃ²ng trá»‘ng.
          </p>
          <p>
            CÃ¡c dÃ²ng cÃ³ Ä‘á»™ giá»‘ng â‰¥ 75% Ä‘Æ°á»£c ghÃ©p thÃ nh cáº·p tÆ°Æ¡ng á»©ng; cÃ¡c Ä‘oáº¡n liá»n máº¡ch Ä‘Æ°á»£c ná»‘i tiáº¿p
            khi vá»‹ trÃ­ dÃ²ng hai bÃªn giá»¯ nguyÃªn khoáº£ng lá»‡ch. Äiá»ƒm â‰¥ 90% hiá»ƒn thá»‹ Ä‘áº­m hÆ¡n (giá»‘ng máº¡nh).
          </p>
          <p>
            Äiá»ƒm pháº§n trÄƒm má»—i bÃ i lÃ  tá»‰ lá»‡ dÃ²ng cÃ³ ná»™i dung Ä‘Æ°á»£c ghÃ©p khá»›p. ÄÃ¢y lÃ  chá»‰ bÃ¡o há»— trá»£ giáº£ng viÃªn,
            khÃ´ng thay tháº¿ Ä‘Ã¡nh giÃ¡ thá»§ cÃ´ng dá»±a trÃªn báº±ng chá»©ng.
          </p>
        </div>
      </details>

      <details className="rounded-xl border border-stone-200 bg-white p-5 shadow-sm" style={{ borderRadius: 12 }}>
        <summary className="cursor-pointer text-sm font-semibold text-stone-900">Xem dáº¡ng báº£ng (cho trÃ¬nh Ä‘á»c mÃ n hÃ¬nh)</summary>
        <table className="mt-3 w-full border-collapse text-xs">
          <caption className="pb-2 text-left text-stone-600">CÃ¡c Ä‘oáº¡n giá»‘ng nhau theo dÃ²ng (chá»‰ tÃ­nh dÃ²ng â‰¥75%).</caption>
          <thead>
            <tr className="text-left text-stone-500">
              <th className="border border-stone-200 px-2 py-1">BÃªn A</th>
              <th className="border border-stone-200 px-2 py-1">Äiá»ƒm</th>
              <th className="border border-stone-200 px-2 py-1">BÃªn B</th>
              <th className="border border-stone-200 px-2 py-1">Äiá»ƒm</th>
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
                  <td className="border border-stone-200 px-2 py-1 font-mono">{l.text.slice(0, 60) || "â€”"}</td>
                  <td className="border border-stone-200 px-2 py-1">{mA ? `${Math.round(l.score * 100)}%` : "â€”"}</td>
                  <td className="border border-stone-200 px-2 py-1 font-mono">{r.text.slice(0, 60) || "â€”"}</td>
                  <td className="border border-stone-200 px-2 py-1">{mB ? `${Math.round(r.score * 100)}%` : "â€”"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </details>
    </div>
  );
}

