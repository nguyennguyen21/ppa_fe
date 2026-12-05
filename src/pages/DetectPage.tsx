import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  FaArrowLeft,
  FaArrowTrendDown,
  FaArrowTrendUp,
  FaCheck,
  FaChevronDown,
  FaCircleInfo,
  FaCode,
  FaFileArrowUp,
  FaPen,
  FaRobot,
  FaSliders,
  FaUser,
  FaWandMagicSparkles,
  FaXmark,
} from "react-icons/fa6";
import { InfoTip } from "../shared/Components/UI/feedback/Tooltip";
import { useBackendData } from "../shared/hook/backend-data-context";
import { api, type AiHighlightResponseDto } from "../lib/api";
import { useToast } from "../shared/Components/UI/feedback/Toast";
import { useConfirm } from "../shared/Components/UI/feedback/ConfirmDialog";
import {
  analyzeCode,
  analyzeLine,
  formatMetric,
  languageLabel,
  METRIC_GROUPS,
  type AnalysisResult,
  type Verdict,
} from "../features/plagiarism/utils/aiClassify";

// Tải CodeMirror theo nhu cầu để trang Detect hiện khung trước, editor sau.
const CodeEditor = lazy(() => import("../features/plagiarism/components/CodeEditor"));

const verdictStyle: Record<
  Verdict,
  { label: string; caption: string; icon: typeof FaRobot; text: string; bg: string; ring: string }
> = {
  ai: {
    label: "AI tạo",
    caption: "Dấu hiệu tổng hợp nghiêng về máy",
    icon: FaRobot,
    text: "text-amber-800",
    bg: "bg-amber-50",
    ring: "ring-amber-200",
  },
  human: {
    label: "Người viết",
    caption: "Dấu hiệu tổng hợp nghiêng về người",
    icon: FaUser,
    text: "text-emerald-800",
    bg: "bg-emerald-50",
    ring: "ring-emerald-200",
  },
  unclear: {
    label: "Chưa đủ căn cứ",
    caption: "Hai nhóm dấu hiệu đang cân bằng",
    icon: FaWandMagicSparkles,
    text: "text-stone-700",
    bg: "bg-stone-100",
    ring: "ring-stone-200",
  },
};

const bigProbability = (analysis: AnalysisResult) =>
  Math.round(
    (analysis.verdict === "human"
      ? analysis.humanProbability
      : analysis.verdict === "ai"
        ? analysis.aiProbability
        : 0.5) * 100,
  );

const toneMeta = {
  ai: {
    label: "Nghiêng AI",
    dot: "bg-amber-500",
    row: "bg-amber-50/50 hover:bg-amber-50",
    selected: "bg-amber-100",
    chip: "bg-amber-50 text-amber-800 ring-amber-200",
    text: "text-amber-800",
    code: "border-amber-200 bg-amber-50/40",
  },
  human: {
    label: "Nghiêng người viết",
    dot: "bg-emerald-500",
    row: "bg-emerald-50/40 hover:bg-emerald-50",
    selected: "bg-emerald-100",
    chip: "bg-emerald-50 text-emerald-800 ring-emerald-200",
    text: "text-emerald-800",
    code: "border-emerald-200 bg-emerald-50/40",
  },
  neutral: {
    label: "Trung tính",
    dot: "bg-stone-300",
    row: "hover:bg-stone-100/80",
    selected: "bg-stone-200",
    chip: "bg-stone-100 text-stone-700 ring-stone-200",
    text: "text-stone-700",
    code: "border-stone-200 bg-[#fbfbfa]",
  },
} as const;

export default function DetectPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const mauParam = searchParams.get("mau");

  const { getSnippetCode } = useBackendData();
  const [beHighlight, setBeHighlight] = useState<AiHighlightResponseDto | null>(null);
  const beId = mauParam && mauParam.startsWith("be:") ? mauParam.slice(3) : null;

  const [code, setCode] = useState("");
  const [editing, setEditing] = useState(true);
  const [selectedLine, setSelectedLine] = useState<number | null>(null);
  const [lecturerNote, setLecturerNote] = useState(() => {
    try {
      return localStorage.getItem("ppa.detect.lecturerNote.v1") ?? "";
    } catch {
      return "";
    }
  });
  const [openGroups, setOpenGroups] = useState<Set<string>>(
    () => new Set(METRIC_GROUPS.slice(0, 2).map((group) => group.id)),
  );
  const fileRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const toast = useToast();
  const confirm = useConfirm();

  // Nạp code THẬT từ backend cho mẫu từ kho kết quả AI của BE (id dạng be:<codeId>).
  useEffect(() => {
    if (!beId) return;
    let alive = true;
    void getSnippetCode(beId)
      .then((text) => {
        if (!alive || text == null) return;
        setCode(text);
        setSelectedLine(null);
        setEditing(false);
      })
      .catch(() => {
        // Backend không trả được nội dung — giữ nguyên editor để người dùng dán tay.
      });
    // Giữ nguyên kết quả đã lưu của snippet thay vì phân tích lại bằng ad-hoc.
    void api
      .highlightSnippet(beId, 0.5)
      .then((highlight) => {
        if (alive && highlight) setBeHighlight(highlight);
      })
      .catch(() => {
        // Bỏ qua lỗi mạng — vẫn dùng phân tích cục bộ/ad-hoc.
      });
    return () => {
      alive = false;
    };
  }, [beId, getSnippetCode]);

  const localAnalysis = useMemo(() => analyzeCode(code), [code]);
  const analysis = useMemo<AnalysisResult>(() => {
    const base = localAnalysis;
    if (!beHighlight) return base;
    const confidence = beHighlight.overallConfidence ?? base.confidence;
    const hasBackendProbability =
      typeof beHighlight.aiProbability === "number" && Number.isFinite(beHighlight.aiProbability);
    // Chi dung xac suat AI truc tiep tu backend. Khong suy ra tu confidence
    // (confidence khong dong nghia voi xac suat AI), tranh hien thi sai.
    const prediction = (beHighlight.overallPrediction ?? "").toLowerCase();
    const verdict: Verdict = hasBackendProbability
      ? prediction === "ai"
        ? "ai"
        : prediction === "human"
          ? "human"
          : "unclear"
      : base.verdict;
    const aiProbability = hasBackendProbability ? (beHighlight.aiProbability as number) : base.aiProbability;
    const humanProbability = 1 - aiProbability;
    const notes = [...base.notes];
    if (hasBackendProbability) {
      notes.push(`Backend: ${beHighlight.overallPrediction ?? "unknown"} (${Math.round((beHighlight.overallConfidence ?? 0) * 100)}%) · heuristic ${beHighlight.heuristicScore ?? 0} · ${beHighlight.suspiciousLineCount ?? 0}/${beHighlight.totalLines ?? 0} dòng nghiêng`);
    } else {
      notes.push("Backend chưa trả về xác suất AI — hiển thị phân tích cục bộ. Chưa đủ dữ liệu để xác định.");
    }
    const merged: AnalysisResult = {
      ...base,
      verdict,
      confidence: hasBackendProbability ? confidence : base.confidence,
      aiProbability,
      humanProbability,
      notes,
    };
    return merged;
  }, [localAnalysis, beHighlight]);

  // Phân tích AI trực tiếp từ backend (POST /api/v1/ai/highlight) — debounce khi user sửa code.
  useEffect(() => {
    if (code.trim() === "") {
      setBeHighlight(null);
      return;
    }
    // Bài mở từ kho đã có kết quả lưu trên backend: không gọi ad-hoc đè lên.
    if (beId && !editing) return;
    const timer = window.setTimeout(() => {
      void api
        .highlightAdHoc(code, analysis.language, 0.5)
        .then((response) => {
          setBeHighlight(response);
        })
        .catch(() => {
          // Bỏ qua lỗi mạng — vẫn dùng phân tích cục bộ.
        });
    }, 700);
    return () => window.clearTimeout(timer);
  }, [analysis.language, beId, code, editing]);

  const maxWeight = Math.max(0.1, ...analysis.signals.map((s) => Math.abs(s.weight)));

  // Xác suất AI chỉ lấy trực tiếp từ backend; không suy ra từ confidence.
  const modelProbability =
    typeof beHighlight?.aiProbability === "number" && Number.isFinite(beHighlight.aiProbability)
      ? beHighlight.aiProbability
      : null;
  const modelVersion = beHighlight?.modelVersion ?? null;
  const modelSource = beHighlight ? "Mô hình backend" : "Heuristic cục bộ";

  // Không có xác suất từ mô hình → hiển thị trạng thái "chưa đủ căn cứ",
  // tránh việc heuristic cục bộ bị đọc như kết luận của mô hình.
  const displayVerdict: Verdict = modelProbability == null ? "unclear" : analysis.verdict;
  const style = verdictStyle[displayVerdict];
  const VerdictIcon = style.icon;

  const saveLecturerNote = (value: string) => {
    setLecturerNote(value);
    try {
      localStorage.setItem("ppa.detect.lecturerNote.v1", value);
    } catch {
      // Bỏ qua nếu localStorage bị chặn.
    }
  };

  const lines = useMemo(() => {
    if (code.trim() === "") return [];
    return code.replace(/\r\n?/g, "\n").split("\n");
  }, [code]);

  const insights = useMemo(() => {
    const beScores = new Map<number, number>();
    if (beHighlight?.suspiciousLines) {
      for (const line of beHighlight.suspiciousLines) {
        beScores.set(line.lineNumber, line.score);
      }
    }
    return lines.map((line, index) => {
      const insight = analyzeLine(line, analysis.language, index + 1);
      const beScore = beScores.get(insight.line);
      if (beScore != null && beScore >= 0.5 && insight.tone !== "ai") {
        return { ...insight, tone: "ai" as const };
      }
      return insight;
    });
  }, [lines, analysis.language, beHighlight]);

  const aiLineCount = insights.filter((item) => item.tone === "ai").length;
  const humanLineCount = insights.filter((item) => item.tone === "human").length;
  const lineTones = useMemo(() => insights.map((item) => item.tone), [insights]);
  const currentInsight =
    selectedLine !== null ? insights[selectedLine - 1] ?? null : null;

  const loadFile = async (file?: File) => {
    if (!file) return;
    const text = await file.text();
    setCode(text);
    setSelectedLine(null);
    setEditing(false);
    setSearchParams({ mau: "custom" }, { replace: true });
  };

  const selectLine = (line: number) => {
    const isFirstSelection = selectedLine === null;
    setSelectedLine(line);
    if (isFirstSelection) {
      window.setTimeout(() => {
        panelRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      }, 60);
    }
  };

  const toggleGroup = (id: string) => {
    setOpenGroups((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const clearCode = async () => {
    const ok = await confirm({
      title: "Xoá nội dung mã nguồn?",
      description: "Đoạn code hiện tại sẽ bị xoá khỏi trình phân tích. Thao tác này không thể hoàn tác.",
      confirmLabel: "Xoá nội dung",
      tone: "danger",
    });
    if (!ok) return;
    setCode("");
    setSelectedLine(null);
    setEditing(true);
    setSearchParams({ mau: "custom" }, { replace: true });
    toast.info("Đã xoá nội dung", "Bạn có thể dán code mới hoặc nạp một tệp khác.");
  };

  const codeHeader = (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-200 px-4 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <FaCode className="text-stone-500" />
        <span className="text-xs font-semibold uppercase tracking-[0.14em] text-stone-500">
          Mã nguồn
        </span>
        <span className="rounded-full bg-stone-100 px-2 py-0.5 text-xs font-semibold text-stone-600">
          {languageLabel[analysis.language]}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-1">
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          className="inline-flex items-center gap-1.5 rounded px-2 py-1 text-xs font-semibold text-stone-600 hover:bg-stone-100 hover:text-stone-900"
        >
          <FaFileArrowUp /> Nạp file
        </button>
        <input
          ref={fileRef}
          type="file"
          accept=".c,.h,.cpp,.cc,.cxx,.hpp,.py,.java,.js,.jsx,.ts,.tsx,.cs,.go,.rs,.txt"
          className="hidden"
          onChange={(event) => {
            void loadFile(event.target.files?.[0]);
            event.target.value = "";
          }}
        />
      </div>
    </div>
  );

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="border-b border-stone-200/80 pb-6">
        <div className="flex items-center justify-between gap-3">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-stone-500">
            PPA / Phân loại
          </p>
        <div className="flex items-center gap-2">
          <Link
            to="/ai-detect/cum"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-600 transition-colors hover:text-stone-900"
          >
            Mô hình cụm
          </Link>
          <Link
            to="/ai-detect/kho-mau"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-600 transition-colors hover:text-stone-900"
          >
            <FaArrowLeft className="text-xs" /> Kho kết quả
          </Link>
        </div>
        </div>
        <h1 className="mt-2 flex items-center gap-2.5 font-serif text-3xl font-semibold tracking-tight text-stone-900">
          <FaRobot className="text-stone-500" /> Phân biệt code AI và người viết
        </h1>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-stone-600">
          Trích xuất 34 chỉ số tĩnh rồi so sánh với xu hướng code do AI sinh và code viết tay.
          Nhấn vào một dòng trong khung mã để xem dòng đó nghiêng về phía nào và vì sao.
        </p>
      </div>

      {/* Code + verdict */}
      <div className="grid gap-5 min-[1150px]:grid-cols-[minmax(0,1fr)_360px]">
        <section
          className="flex min-w-0 flex-col overflow-hidden rounded-xl border border-stone-200 bg-white shadow-sm"
          style={{ borderRadius: 12 }}
        >
          {codeHeader}

          {editing ? (
            <div className="h-[460px] min-h-0 overflow-hidden">
              <Suspense
                fallback={
                  <div className="flex h-full items-center justify-center bg-[#fbfbfa] text-xs text-stone-500">
                    Đang tải trình soạn thảo…
                  </div>
                }
              >
                <CodeEditor
                  value={code}
                  onChange={(next) => {
                    setCode(next);
                    setSelectedLine(null);
                  }}
                  language={analysis.language}
                  lineTones={lineTones}
                  onLineClick={selectLine}
                  autoFocus
                  ariaLabel="Mã nguồn cần phân loại"
                />
              </Suspense>
            </div>
          ) : lines.length > 0 ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-100 px-4 py-2">
                <p className="inline-flex items-center gap-1.5 text-xs text-stone-600">
                  <FaCircleInfo className="text-stone-500" />
                  Nhấn vào một dòng để xem giải thích
                </p>
                <div className="flex items-center gap-3 text-xs font-medium text-stone-600">
                  <span className="inline-flex items-center gap-1.5">
                    <span className={`h-1.5 w-1.5 rounded-full ${toneMeta.ai.dot}`} /> AI
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className={`h-1.5 w-1.5 rounded-full ${toneMeta.human.dot}`} /> Người
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className={`h-1.5 w-1.5 rounded-full ${toneMeta.neutral.dot}`} /> Trung tính
                  </span>
                </div>
              </div>
              <div className="max-h-[460px] min-h-0 overflow-auto bg-[#fbfbfa] py-1">
                {insights.map((insight, index) => {
                  const tone = toneMeta[insight.tone];
                  const isSelected = selectedLine === insight.line;
                  return (
                    <button
                      key={insight.line}
                      type="button"
                      onClick={() => selectLine(insight.line)}
                      aria-pressed={isSelected}
                      title={insight.summary}
                      className={`flex w-max min-w-full items-stretch text-left font-mono text-[12.5px] leading-[21px] transition-colors ${
                        isSelected ? tone.selected : tone.row
                      }`}
                    >
                      <span
                        className={`sticky left-0 z-10 flex w-[74px] shrink-0 select-none items-center justify-end gap-2 border-r border-stone-200 px-2 py-[1px] text-xs text-stone-500 ${
                          isSelected ? "bg-stone-200" : "bg-stone-50/95"
                        }`}
                      >
                        <span
                          className={`h-1.5 w-1.5 shrink-0 rounded-full ${tone.dot} ${
                            insight.tone === "neutral" ? "opacity-40" : ""
                          }`}
                        />
                        {insight.line}
                      </span>
                      <span
                        className={`whitespace-pre px-3 py-[1px] ${
                          insight.tone === "neutral" ? "text-stone-800" : "text-stone-900"
                        }`}
                      >
                        {lines[index] || " "}
                      </span>
                    </button>
                  );
                })}
              </div>
            </>
          ) : (
            <div className="flex h-[300px] flex-col items-center justify-center gap-2 px-6 text-center">
              <FaCircleInfo className="text-stone-300" size={22} />
              <p className="font-serif text-lg font-semibold text-stone-900">Chưa có mã nguồn</p>
              <p className="max-w-sm text-xs leading-relaxed text-stone-600">
                Nạp một tệp từ máy hoặc dán mã nguồn vào trình soạn thảo để bắt đầu phân tích.
              </p>
              <div className="mt-2 flex flex-wrap justify-center gap-2">
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  className="rounded-xl border border-stone-200 bg-white px-3 py-1.5 text-xs font-semibold text-stone-700 shadow-sm transition  hover:border-stone-300 hover:bg-stone-50"
                >
                  Nạp file
                </button>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-stone-200 px-4 py-3">
            <p className="text-xs text-stone-600">
              <span className="font-semibold text-stone-700">{analysis.codeLineCount}</span> dòng mã
              <span className="mx-1.5 text-stone-300">·</span>
              <span className="font-semibold text-stone-700">{analysis.functionCount}</span> hàm
              <span className="mx-1.5 text-stone-300">·</span>
              <span className="font-semibold text-stone-700">{code.length.toLocaleString("vi-VN")}</span>{" "}
              ký tự
              {insights.length > 0 && (
                <>
                  <span className="mx-1.5 text-stone-300">·</span>
                  <span className="font-semibold text-amber-700">{aiLineCount}</span> dòng nghiêng AI
                  <span className="mx-1.5 text-stone-300">·</span>
                  <span className="font-semibold text-emerald-700">{humanLineCount}</span> dòng nghiêng
                  người
                </>
              )}
            </p>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setEditing((value) => !value)}
                data-guide="detect-edit"
                aria-pressed={editing}
                className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-semibold shadow-sm transition ${
                  editing
                    ? "border-stone-900 bg-stone-900 text-white hover:bg-stone-800"
                    : "border-stone-300 bg-white text-stone-600 hover:bg-stone-50"
                }`}
              >
                {editing ? <FaCheck /> : <FaPen />}
                {editing ? "Xong" : "Sửa mã"}
              </button>
              {code.length > 0 && (
                <button
                  type="button"
                  onClick={() => void clearCode()}
                  data-guide="detect-clear"
                  className="inline-flex items-center gap-1.5 rounded-xl border border-stone-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-stone-600 shadow-sm transition  hover:border-stone-300 hover:bg-stone-50"
                >
                  <FaXmark /> Xóa nội dung
                </button>
              )}
            </div>
          </div>
        </section>

        {/* Verdict */}
        <aside
          className="flex min-w-0 flex-col rounded-xl border border-stone-200 bg-white p-6 shadow-sm"
          style={{ borderRadius: 12 }}
        >
          <div className="flex items-center justify-between gap-3">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-stone-500">
              Kết quả phân loại
            </p>
            <span className="flex items-center gap-1.5 text-xs text-stone-500">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-600" /> trực tiếp
            </span>
          </div>

          <div className="mt-4 flex items-center gap-3">
            <span
              className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full ring-1 ${style.bg} ${style.text} ${style.ring}`}
            >
              <VerdictIcon size={20} />
            </span>
            <div className="min-w-0">
              <p className={`font-serif text-2xl font-semibold ${style.text}`}>{style.label}</p>
              <p className="text-xs text-stone-600">
                {modelProbability == null
                  ? "Chưa đủ dữ liệu từ mô hình để kết luận"
                  : style.caption}
              </p>
            </div>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-1.5 text-[11px] text-stone-500">
            <span className="rounded-full bg-stone-100 px-2 py-0.5 font-semibold text-stone-600">
              {modelSource}
            </span>
            {modelVersion && (
              <span className="rounded-full bg-stone-100 px-2 py-0.5 font-mono text-stone-600">
                v{modelVersion}
              </span>
            )}
          </div>

          {modelProbability == null ? (
            <div className="mt-5 rounded-xl border border-amber-200 bg-amber-50 px-3 py-3 text-xs leading-relaxed text-amber-800">
              <p className="font-semibold">Chưa đủ dữ liệu để phân loại AI/Người</p>
              <p className="mt-1">
                Mô hình chưa trả về xác suất AI cho bài này. Các tín hiệu bên dưới là heuristic cục bộ,
                chỉ nên dùng để tham khảo — không đủ căn cứ để kết luận.
              </p>
            </div>
          ) : (
            <>
              <div className="mt-5 flex items-end justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wide text-stone-500">
                    Xác suất ước lượng
                  </p>
                  <p className="font-serif text-3xl font-semibold tracking-tight text-stone-900">
                    {bigProbability(analysis)}
                    <span className="text-lg">%</span>
                  </p>
                  <p className="mt-1 text-xs text-stone-600">
                    {analysis.verdict === "human" ? "khả năng do người viết" : analysis.verdict === "ai" ? "khả năng do AI tạo" : "chưa đủ căn cứ để phân loại"}
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-xs font-semibold uppercase tracking-wide text-stone-500">
                    Độ chắc chắn
                  </p>
                  <p className="text-sm font-semibold text-stone-800">
                    {Math.round(analysis.confidence * 100)}%
                  </p>
                </div>
              </div>

              <div className="mt-5">
                <div className="relative flex h-2.5 overflow-hidden rounded-full bg-stone-100">
                  <div
                    className="bg-emerald-500/80"
                    style={{ width: `${analysis.humanProbability * 100}%` }}
                  />
                  <div
                    className="bg-amber-500/90"
                    style={{ width: `${analysis.aiProbability * 100}%` }}
                  />
                  <span
                    className="absolute top-1/2 h-4 w-0.5 -translate-y-1/2 bg-stone-900"
                    style={{ left: `calc(${analysis.aiProbability * 100}% - 1px)` }}
                  />
                </div>
                <div className="mt-2 flex justify-between text-xs font-semibold">
                  <span className="text-emerald-700">
                    Người viết {Math.round(analysis.humanProbability * 100)}%
                  </span>
                  <span className="text-amber-700">AI {Math.round(analysis.aiProbability * 100)}%</span>
                </div>
              </div>
            </>
          )}
          <p className="mt-3 text-xs leading-relaxed text-stone-500">
            Con số này là ước lượng thống kê, không phải kết luận cuối cùng. Cần đọc kèm tín hiệu và bối cảnh bài làm.
          </p>

          <div className="mt-5 border-t border-stone-100 pt-4">
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-stone-500">
              Tín hiệu nổi bật
              {modelProbability == null && (
                <span className="ml-1 font-normal normal-case tracking-normal text-stone-400">
                  (heuristic cục bộ)
                </span>
              )}
            </p>
            {analysis.signals.length > 0 ? (
              <ul className="mt-3 space-y-3">
                {analysis.signals.slice(0, 5).map((signal) => (
                  <li key={signal.key} className="flex gap-2.5">
                    <span
                      className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${
                        signal.weight > 0
                          ? "bg-amber-50 text-amber-700"
                          : "bg-emerald-50 text-emerald-700"
                      }`}
                    >
                      {signal.weight > 0 ? (
                        <FaArrowTrendUp size={10} />
                      ) : (
                        <FaArrowTrendDown size={10} />
                      )}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-[12.5px] font-medium leading-snug text-stone-800">
                        {signal.label}
                      </p>
                      <p className="mt-0.5 text-xs leading-snug text-stone-600">
                        {signal.detail}
                      </p>
                    </div>
                    <span
                      className={`shrink-0 font-mono text-xs font-semibold ${
                        signal.weight > 0 ? "text-amber-700" : "text-emerald-700"
                      }`}
                    >
                      {signal.weight > 0 ? "+" : ""}
                      {signal.weight.toFixed(2)}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-3 text-xs leading-relaxed text-stone-600">
                Chưa trích xuất được tín hiệu nào từ đoạn mã hiện tại.
              </p>
            )}
          </div>

          {analysis.notes.length > 0 && (
            <div className="mt-4 rounded-xl border border-stone-200 bg-stone-50 px-3 py-2 text-xs leading-relaxed text-stone-600 shadow-sm">
              <p className="mb-1 font-semibold uppercase tracking-wide text-stone-500">
                Ghi chú từ mô hình
              </p>
              {analysis.notes.map((note) => (
                <p key={note}>{note}</p>
              ))}
            </div>
          )}

          <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5">
            <label
              htmlFor="lecturer-note"
              className="block text-xs font-semibold uppercase tracking-wide text-amber-800"
            >
              Ghi chú giảng viên
            </label>
            <textarea
              id="lecturer-note"
              value={lecturerNote}
              onChange={(event) => saveLecturerNote(event.target.value)}
              rows={3}
              placeholder="Nhận định của bạn, không phải kết quả của mô hình…"
              className="mt-1.5 w-full resize-y rounded-lg border border-amber-200 bg-white px-2.5 py-2 text-xs leading-relaxed text-stone-800 focus:border-amber-400 focus:outline-none focus:ring-2 focus:ring-amber-200"
            />
            <p className="mt-1 text-[11px] text-amber-700">
              Lưu trên trình duyệt của bạn. Nội dung này tách biệt với đầu ra của mô hình.
            </p>
          </div>

          <p className="mt-auto pt-5 text-xs leading-relaxed text-stone-500">
            Điểm số là ước lượng thống kê từ các chỉ số, không đủ để kết luận thay giảng viên.
            Nên đọc kèm tín hiệu và bối cảnh bài làm.
          </p>
        </aside>
      </div>

      {/* Line explanation */}
      <section
        ref={panelRef}
        className="scroll-mt-20 overflow-hidden rounded-xl border border-stone-200 bg-white shadow-sm"
        style={{ borderRadius: 12 }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-200 px-5 py-3.5">
          <div className="flex flex-wrap items-center gap-2">
            <FaCode className="text-stone-500" />
            <h2 className="font-serif text-lg font-semibold text-stone-900">
              Giải thích dòng đang chọn
            </h2>
            {currentInsight && (
              <>
                <span className="font-mono text-xs text-stone-500">
                  Dòng {currentInsight.line}
                </span>
                <span className="text-stone-300">/</span>
                <span className="text-xs text-stone-600">{currentInsight.type}</span>
              </>
            )}
          </div>
          {currentInsight ? (
            <span
              className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ${toneMeta[currentInsight.tone].chip}`}
            >
              {toneMeta[currentInsight.tone].label}
            </span>
          ) : (
            <span className="text-xs text-stone-500">
              Chọn một dòng trong khung mã để bắt đầu
            </span>
          )}
        </div>

        {currentInsight ? (
          <div className="space-y-4 p-5">
            <pre
              className={`overflow-auto rounded-xl border px-3 py-2 font-mono text-[12px] leading-[20px] text-stone-800 shadow-sm ${toneMeta[currentInsight.tone].code}`}
            >
              {lines[currentInsight.line - 1] || " "}
            </pre>

            <p className="text-sm leading-relaxed text-stone-700">{currentInsight.summary}</p>

            {currentInsight.signals.length > 0 ? (
              <div className="grid gap-2 md:grid-cols-2">
                {currentInsight.signals.map((signal, index) => (
                  <div
                    key={`${signal.label}-${index}`}
                    className="flex items-start gap-2.5 rounded-xl border border-stone-100 bg-stone-50/60 px-3 py-2 shadow-sm transition "
                  >
                    <span
                      className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${
                        signal.weight > 0
                          ? "bg-amber-50 text-amber-700"
                          : "bg-emerald-50 text-emerald-700"
                      }`}
                    >
                      {signal.weight > 0 ? (
                        <FaArrowTrendUp size={10} />
                      ) : (
                        <FaArrowTrendDown size={10} />
                      )}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-[12px] font-medium leading-snug text-stone-800">
                        {signal.label}
                      </p>
                      <p className="mt-0.5 text-xs leading-snug text-stone-600">
                        {signal.detail}
                      </p>
                    </div>
                    <span
                      className={`shrink-0 font-mono text-xs font-semibold ${
                        signal.weight > 0 ? "text-amber-700" : "text-emerald-700"
                      }`}
                    >
                      {signal.weight > 0 ? "+" : ""}
                      {signal.weight.toFixed(2)}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs leading-relaxed text-stone-600">
                Dòng này không có tín hiệu đủ mạnh để nghiêng hẳn về một phía. Những dòng như vậy
                thường là khai báo, dấu ngoặc hoặc câu lệnh trung tính.
              </p>
            )}
          </div>
        ) : (
          <div className="flex flex-col items-center justify-center gap-1.5 px-6 py-10 text-center">
            <FaCircleInfo className="text-stone-300" size={20} />
            <p className="text-sm font-medium text-stone-700">
              Nhấn vào một dòng trong khung mã
            </p>
            <p className="max-w-md text-xs leading-relaxed text-stone-600">
              Hệ thống sẽ giải thích dòng đó nghiêng về AI hay người viết, kèm các tín hiệu cụ thể
              như chú thích, khai báo kiểu, cách đặt tên hay định dạng.
            </p>
          </div>
        )}
      </section>

      {/* Metrics */}
      <section>
        <div className="flex flex-wrap items-end justify-between gap-3 border-b border-stone-200 pb-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-stone-500">
              Hồ sơ chỉ số
            </p>
            <h2 className="mt-1.5 font-serif text-2xl font-semibold tracking-tight text-stone-900">
              34 chỉ số được trích xuất
            </h2>
          </div>
          <p className="text-xs text-stone-600">Tính trực tiếp từ mã nguồn · cập nhật khi bạn sửa</p>
        </div>

        <div className="mt-4 grid items-start gap-4 md:grid-cols-2 xl:grid-cols-3">
          {METRIC_GROUPS.map((group) => {
            const open = openGroups.has(group.id);
            return (
              <section
                key={group.id}
                className="rounded-xl border border-stone-200 bg-white p-5 shadow-sm transition  hover:shadow-md"
                style={{ borderRadius: 12 }}
              >
                <button
                  type="button"
                  onClick={() => toggleGroup(group.id)}
                  aria-expanded={open}
                  data-guide="detect-metrics"
                  className="flex w-full items-center justify-between gap-2 border-b border-stone-100 pb-2.5 text-left"
                >
                  <span className="min-w-0">
                    <span className="block text-[13px] font-semibold text-stone-900">{group.title}</span>
                    <span className="mt-0.5 block text-xs text-stone-600">{group.subtitle}</span>
                  </span>
                  <span className="flex shrink-0 items-center gap-2 text-xs uppercase tracking-wide text-stone-500">
                    {group.items.length} chỉ số
                    <FaChevronDown
                      size={10}
                      className={`transition-transform ${open ? "rotate-180" : ""}`}
                      aria-hidden="true"
                    />
                  </span>
                </button>
                {open && (
                  <dl className="mt-1 divide-y divide-stone-100">
                    {group.items.map((item) => (
                      <div key={item.key} className="flex items-start justify-between gap-3 py-2">
                        <dt className="min-w-0">
                          <span className="flex items-center gap-1.5 text-[12px] font-medium leading-snug text-stone-800">
                            {item.label}
                            <InfoTip label={`Giải thích ${item.label}`}>{item.desc}</InfoTip>
                          </span>
                        </dt>
                        <dd className="shrink-0 pt-0.5 font-mono text-[13px] font-semibold text-stone-900">
                          {formatMetric(analysis.metrics[item.key] ?? 0, item.format)}
                        </dd>
                      </div>
                    ))}
                  </dl>
                )}
              </section>
            );
          })}
        </div>
      </section>

      {/* Scoring */}
      <section className="rounded-xl border border-stone-200 bg-white p-6 shadow-sm" style={{ borderRadius: 12 }}>
        <div className="flex flex-wrap items-end justify-between gap-3 border-b border-stone-100 pb-4">
          <div>
            <h2 className="flex items-center gap-2 font-serif text-xl font-semibold text-stone-900">
              <FaSliders className="text-stone-500" /> Cách hệ thống chấm điểm
            </h2>
            <p className="mt-1 max-w-2xl text-sm leading-relaxed text-stone-600">
              Mỗi chỉ số được quy thành một tín hiệu có trọng số. Điểm dương nghiêng về AI, điểm âm
              nghiêng về người viết; tổng điểm đi qua hàm logistic để ra xác suất.
            </p>
          </div>
          <div className="flex items-center gap-4 text-xs font-semibold">
            <span className="flex items-center gap-1.5 text-emerald-700">
              <span className="h-2 w-2 rounded-full bg-emerald-600" /> Người viết
            </span>
            <span className="flex items-center gap-1.5 text-amber-700">
              <span className="h-2 w-2 rounded-full bg-amber-500" /> AI
            </span>
          </div>
        </div>

        {analysis.signals.length > 0 ? (
          <div className="mt-4 grid gap-x-8 gap-y-3 lg:grid-cols-2">
            {analysis.signals.map((signal) => (
              <div key={signal.key} className="flex items-center gap-3">
                <div className="min-w-0 flex-1">
                  <p className="text-[12px] font-medium leading-snug text-stone-800">
                    {signal.label}
                  </p>
                  <p className="mt-0.5 text-xs leading-snug text-stone-600">{signal.detail}</p>
                </div>
                <div className="relative hidden h-2 w-28 shrink-0 bg-stone-100 sm:block">
                  <span className="absolute left-1/2 top-0 h-full w-px bg-stone-300" />
                  <span
                    className={`absolute top-0 h-full ${
                      signal.weight > 0 ? "left-1/2 bg-amber-500" : "right-1/2 bg-emerald-600"
                    }`}
                    style={{ width: `${(Math.abs(signal.weight) / maxWeight) * 50}%` }}
                  />
                </div>
                <span
                  className={`w-11 shrink-0 text-right font-mono text-xs font-semibold ${
                    signal.weight > 0 ? "text-amber-700" : "text-emerald-700"
                  }`}
                >
                  {signal.weight > 0 ? "+" : ""}
                  {signal.weight.toFixed(2)}
                </span>
              </div>
            ))}
          </div>
        ) : (
          <p className="mt-4 text-sm text-stone-600">Chưa có tín hiệu để hiển thị.</p>
        )}

        <div className="mt-5 flex flex-wrap items-center gap-x-6 gap-y-2 border-t border-stone-100 pt-4 text-xs text-stone-600">
          <span>
            <span className="font-semibold text-stone-700">AI ≥ 65%</span>
          </span>
          <span>
            <span className="font-semibold text-stone-700">Người viết ≤ 35%</span>
          </span>
          <span>35–65%: chưa đủ căn cứ</span>
          <span className="ml-auto font-mono">
            Điểm thô: {analysis.rawScore > 0 ? "+" : ""}
            {analysis.rawScore.toFixed(2)}
          </span>
        </div>
      </section>

      <p className="text-xs leading-relaxed text-stone-500">
        Mức phân loại của từng dòng dựa trên tín hiệu cục bộ của chính dòng đó (chú thích, khai báo
        kiểu, độ dài định danh, định dạng), không phải kết luận chắc chắn. Dấu chấm vàng ở lề là
        tín hiệu AI, dấu chấm xanh là tín hiệu người viết, chấm xám là trung tính.
      </p>
    </div>
  );
}
