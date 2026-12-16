import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { FaCheck, FaCodeCompare, FaMagnifyingGlass, FaSliders, FaXmark } from "react-icons/fa6";
import type { PairRelation, Submission } from "../data/types";
import { useBackendData } from "../shared/hook/backend-data-context";
import PaginationControl from "../shared/Components/UI/Pagination/PaginationControl";
import ItemsPerPageSelector from "../shared/Components/UI/Selector/ItemsPerPageSelector";
import { EmptyState, ErrorState } from "../shared/Components/UI/feedback/StatePanel";
import { useToast } from "../shared/Components/UI/feedback/Toast";
import { usePrefs } from "../shared/hook/prefs-context";
import ExportButtons from "../features/plagiarism/components/ExportButtons";
import { exportExcel, exportPdf, nowLabel, safeFileName } from "../features/plagiarism/utils/export";

type SortKey = "similarity" | "fileName" | "uploadedAt";
type LabelFilter = "all" | Submission["label"];

/** Số cặp tương đồng mỗi trang — tránh dựng hàng chục nghìn dòng DOM cùng lúc. */
const PAIR_PAGE_SIZE = 25;

const labelStyle: Record<Submission["label"], { text: string; bg: string; bar: string }> = {
  plagiarism: { text: "text-red-700", bg: "bg-red-50 ring-red-200", bar: "bg-red-600" },
  suspicious: { text: "text-amber-800", bg: "bg-amber-50 ring-amber-200", bar: "bg-amber-500" },
  innocent: { text: "text-stone-700", bg: "bg-stone-100 ring-stone-200", bar: "bg-stone-500" },
};

const labelName = (label: Submission["label"]) =>
  label === "plagiarism" ? "Cần xem lại" : label === "suspicious" ? "Nghi ngờ" : "Không có dấu hiệu";

/** Nhãn mức của một cặp, ưu tiên severity backend và quy về cùng thang với bài nộp. */
const pairLabel = (p: PairRelation): Submission["label"] => {
  const severity = p.severity?.toUpperCase();
  if (severity === "CRITICAL" || severity === "HIGH") return "plagiarism";
  if (severity === "MEDIUM") return "suspicious";
  if (severity === "LOW" || severity === "NONE") return "innocent";
  if (p.similarity >= 75) return "plagiarism";
  if (p.similarity >= 60) return "suspicious";
  return "innocent";
};

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function Highlight({ text, query }: { text: string; query: string }) {
  const needle = query.trim();
  if (!needle) return <>{text}</>;
  const parts = text.split(new RegExp(`(${escapeRegex(needle)})`, "gi"));
  return (
    <>
      {parts.map((part, index) =>
        part.toLowerCase() === needle.toLowerCase() ? (
          <mark key={index} className="rounded-sm bg-amber-200 px-0.5 text-stone-900">
            {part}
          </mark>
        ) : (
          <span key={index}>{part}</span>
        ),
      )}
    </>
  );
}

export default function ResultsPage() {
  const navigate = useNavigate();
  const toast = useToast();
  // Nguồn dữ liệu THẬT từ backend (UI giữ nguyên 100%).
  const {
    status,
    error,
    reload,
    assignmentId,
    assignmentName,
    lastScanAt,
    submissions: submissions,
    pairs: pairRelations,
  } = useBackendData();
  const lastScanLabel =
    lastScanAt && !Number.isNaN(Date.parse(lastScanAt))
      ? new Date(lastScanAt).toLocaleString("vi-VN", { dateStyle: "short", timeStyle: "short" })
      : null;
  const { density } = usePrefs();
  const rowPad = density === "compact" ? "p-3" : "p-4";
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(10);
  const [query, setQuery] = useState("");
  const [label, setLabel] = useState<LabelFilter>("all");
  const [sort, setSort] = useState<SortKey>("similarity");
  const [selected, setSelected] = useState<string[]>([]);
  const [classFilter, setClassFilter] = useState("all");
  const [minPair, setMinPair] = useState(60);
  const [pairPage, setPairPage] = useState(1);

  const stats = useMemo(
    () => ({
      total: submissions.length,
      plag: submissions.filter((s) => s.label === "plagiarism").length,
      suspicious: submissions.filter((s) => s.label === "suspicious").length,
      innocent: submissions.filter((s) => s.label === "innocent").length,
      avg: submissions.length > 0
        ? Math.round(submissions.reduce((a, s) => a + s.similarity, 0) / submissions.length)
        : 0,
    }),
    [submissions],
  );

  const filtered = useMemo(() => {
    const q = query.toLowerCase();
    return submissions
      .filter((s) => label === "all" || s.label === label)
      .filter((s) => !q || s.fileName.toLowerCase().includes(q) || s.studentName.toLowerCase().includes(q) || s.studentCode.toLowerCase().includes(q))
      .sort((a, b) =>
        sort === "similarity"
          ? b.similarity - a.similarity
          : sort === "fileName"
            ? a.fileName.localeCompare(b.fileName)
            : b.uploadedAt.localeCompare(a.uploadedAt),
      );
  }, [query, label, sort, submissions]);

  const classOptions = useMemo(
    () =>
      [...new Set(submissions.map((s) => s.className).filter((c) => c.trim() !== ""))].sort(),
    [submissions],
  );

  const classFiltered = useMemo(
    () =>
      classFilter === "all"
        ? filtered
        : filtered.filter((s) => s.className === classFilter),
    [filtered, classFilter],
  );

  const classById = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of submissions) map.set(s.id, s.className);
    return map;
  }, [submissions]);

  const filteredPairs = useMemo(
    () =>
      pairRelations
        .filter((p) => p.similarity >= minPair)
        .filter((p) => label === "all" || pairLabel(p) === label)
        .filter(
          (p) =>
            classFilter === "all" ||
            classById.get(p.aId) === classFilter ||
            classById.get(p.bId) === classFilter,
        )
        .filter(
          (p) =>
            !query.trim() ||
            p.aName.toLowerCase().includes(query.toLowerCase()) ||
            p.bName.toLowerCase().includes(query.toLowerCase()) ||
            p.aStudent.toLowerCase().includes(query.toLowerCase()) ||
            p.bStudent.toLowerCase().includes(query.toLowerCase()),
        )
        .sort((a, b) => b.similarity - a.similarity),
    [pairRelations, minPair, label, classFilter, classById, query],
  );

  const pairTotalPages = Math.max(1, Math.ceil(filteredPairs.length / PAIR_PAGE_SIZE));
  const safePairPage = Math.min(pairPage, pairTotalPages);
  const pagedPairs = filteredPairs.slice(
    (safePairPage - 1) * PAIR_PAGE_SIZE,
    safePairPage * PAIR_PAGE_SIZE,
  );

  const handleExcel = async () => {
    await exportExcel(safeFileName("ppa-ket-qua-dao-van", "xlsx"), [
      {
        name: "Bai nop",
        columns: [
          { header: "STT", key: "stt", width: 6 },
          { header: "Tệp", key: "file", width: 18 },
          { header: "Sinh viên", key: "student", width: 24 },
          { header: "Mã SV", key: "studentCode", width: 14 },
          { header: "Lớp", key: "className", width: 10 },
          { header: "Ngôn ngữ", key: "language", width: 11 },
          { header: "Mức", key: "label", width: 18 },
          { header: "Tương đồng (%)", key: "similarity", width: 15 },
        ],
        rows: classFiltered.map((s, i) => ({
          stt: i + 1,
          file: s.fileName,
          student: s.studentName,
          studentCode: s.studentCode,
          className: s.className,
          language: s.language,
          label: labelName(s.label),
          similarity: s.similarity,
        })),
      },
      {
        name: "Cap tuong dong",
        columns: [
          { header: "STT", key: "stt", width: 6 },
          { header: "Bài A", key: "aName", width: 18 },
          { header: "Bài B", key: "bName", width: 18 },
          { header: "Mức", key: "label", width: 16 },
          { header: "Tổng (%)", key: "similarity", width: 10 },
          { header: "Winnowing (%)", key: "winnowing", width: 13 },
          { header: "TF-IDF (%)", key: "tfidf", width: 11 },
          { header: "Cấu trúc (%)", key: "structural", width: 11 },
          { header: "AST-CC (%)", key: "ast", width: 11 },
          { header: "Đoạn trùng", key: "segments", width: 10 },
        ],
        rows: filteredPairs.map((p, i) => ({
          stt: i + 1,
          aName: p.aName,
          bName: p.bName,
          label: labelName(pairLabel(p)),
          similarity: p.similarity,
          winnowing: p.winnowing ?? "",
          tfidf: p.tfidf ?? "",
          structural: p.structural ?? "",
          ast: p.ast ?? "",
          segments: p.matchingSegments ?? "",
        })),
      },
    ]);
    toast.success("Đã xuất Excel", "File .xlsx gồm danh sách bài nộp và cặp tương đồng đang lọc.");
  };

  const handlePdf = () => {
    const ok = exportPdf({
      fileName: safeFileName("ppa-ket-qua-dao-van", "pdf"),
      title: "Báo cáo kết quả đạo văn",
      subtitle: "Danh sách bài nộp và các cặp mã nguồn tương đồng.",
      meta: [
        { label: "Phạm vi", value: `${classFiltered.length} bài nộp` },
        { label: "Ngưỡng cặp", value: `≥ ${minPair}%` },
        { label: "Xuất lúc", value: nowLabel() },
      ],
      summary: [
        { label: "Tổng bài", value: `${stats.total}` },
        { label: "Cần xem lại", value: `${stats.plag}`, tone: "danger" },
        { label: "Nghi ngờ", value: `${stats.suspicious}`, tone: "warn" },
        { label: "Cặp tương đồng", value: `${filteredPairs.length}` },
      ],
      tables: [
        {
          title: "Bài nộp",
          columns: ["STT", "Tệp", "Sinh viên", "Lớp", "Mức", "Tương đồng"],
          align: ["right", "left", "left", "left", "left", "right"],
          rows: classFiltered.map((s, i) => [
            String(i + 1),
            s.fileName,
            s.studentName,
            s.className,
            labelName(s.label),
            `${s.similarity}%`,
          ]),
        },
        {
          title: "Cặp tương đồng",
          columns: ["STT", "Bài A", "Bài B", "Mức", "Tổng", "Winnowing", "TF-IDF", "Cấu trúc", "AST-CC"],
          align: ["right", "left", "left", "left", "right", "right", "right", "right", "right"],
          rows: filteredPairs.map((p, i) => [
            String(i + 1),
            p.aName,
            p.bName,
            labelName(pairLabel(p)),
            `${p.similarity}%`,
            p.winnowing != null ? `${p.winnowing}%` : "—",
            p.tfidf != null ? `${p.tfidf}%` : "—",
            p.structural != null ? `${p.structural}%` : "—",
            p.ast != null ? `${p.ast}%` : "—",
          ]),
        },
      ],
      footerNote: "PPA — Báo cáo kết quả đạo văn",
    });
    if (!ok) {
      toast.error("Không mở được bản in", "Hãy cho phép popup của trang rồi thử lại.");
    }
  };

  const totalPages = Math.max(1, Math.ceil(classFiltered.length / perPage));
  const safePage = Math.min(page, totalPages);
  const paged = classFiltered.slice((safePage - 1) * perPage, safePage * perPage);

  const chips: Array<{ id: LabelFilter; label: string; count: number }> = [
    { id: "all", label: "Tất cả", count: stats.total },
    { id: "plagiarism", label: "Cần xem lại", count: stats.plag },
    { id: "suspicious", label: "Nghi ngờ", count: stats.suspicious },
    { id: "innocent", label: "Không có dấu hiệu", count: stats.innocent },
  ];

  const toggleSelect = (id: string) => {
    if (selected.includes(id)) {
      setSelected(selected.filter((value) => value !== id));
      return;
    }
    if (selected.length >= 2) {
      toast.info("Chỉ chọn được 2 bài", "Bỏ chọn một bài trước khi chọn bài khác để so sánh.");
      return;
    }
    setSelected([...selected, id]);
  };

  const compareSelected = () => {
    if (selected.length !== 2) {
      toast.error("Chưa đủ 2 bài", "Hãy chọn đúng 2 bài nộp để mở trang so sánh.");
      return;
    }
    const first = submissions.find((s) => s.id === selected[0]);
    const second = submissions.find((s) => s.id === selected[1]);
    if (!first || !second) return;
    navigate(`/compare?a=${encodeURIComponent(first.id)}&b=${encodeURIComponent(second.id)}`);
  };

  return (
    <div className="space-y-8">
      <div className="border-b border-stone-200/80 pb-6">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-stone-600">PPA / Kết quả</p>
        <h1 className="mt-2 font-serif text-3xl font-semibold tracking-tight text-stone-900 md:text-4xl">Kết quả quét đạo văn</h1>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-stone-600">
          Danh sách bài nộp sau khi chuẩn hóa và so sánh. Chọn 2 bài bất kỳ để mở trang đối chiếu song song.
        </p>
        <p className="mt-2 text-xs text-stone-500">
          Đợt quét:{" "}
          <span className="font-medium text-stone-700">
            {assignmentName ?? assignmentId ?? "chưa chọn"}
          </span>
          {lastScanLabel ? ` · cập nhật ${lastScanLabel}` : ""}
        </p>
      </div>

      {status === "error" && (
        <ErrorState
          title="Không tải được kết quả từ backend"
          description={`Các số liệu bên dưới chỉ là giá trị mặc định, không phải kết quả quét.${error ? ` Chi tiết: ${error.slice(0, 240)}` : ""}`}
          onRetry={reload}
        />
      )}

      {status === "empty" && (
        <EmptyState
          title="Chưa có đợt quét nào"
          description="Backend đã kết nối nhưng chưa có kết quả. Nạp bài nộp để bắt đầu đợt quét đầu tiên."
          action={
            <Link
              to="/upload"
              className="inline-flex items-center gap-2 rounded-xl bg-stone-900 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-stone-800"
            >
              Nạp bài nộp
            </Link>
          }
        />
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 text-sm font-medium text-stone-700">
            Lớp
            <select
              value={classFilter}
              onChange={(e) => { setClassFilter(e.target.value); setPage(1); }}
              className="rounded-xl border border-stone-200 bg-white px-3 py-2 text-sm font-medium text-stone-700 shadow-sm transition focus:border-stone-900 focus:outline-none focus:ring-2 focus:ring-amber-200"
              style={{ borderRadius: 12 }}
            >
              <option value="all">Tất cả lớp</option>
              {classOptions.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </label>
        </div>
        <div data-guide="results-export">
          <ExportButtons onExcel={() => void handleExcel()} onPdf={handlePdf} disabled={classFiltered.length === 0} />
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        {[
          { k: "Tổng bài nộp", v: `${stats.total} bài` },
          { k: "Cần xem lại", v: `${stats.plag} bài` },
          { k: "Tương đồng trung bình", v: `${stats.avg}%` },
        ].map((s) => (
          <div key={s.k} className="rounded-xl border border-stone-200 bg-white p-5 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md" style={{ borderRadius: 12 }}>
            <p className="text-xs font-medium uppercase tracking-wide text-stone-500">{s.k}</p>
            <p className="mt-1 font-serif text-2xl font-semibold text-stone-900">{s.v}</p>
          </div>
        ))}
      </div>

      {/* Sticky toolbar: luôn giữ bộ lọc trong tầm mắt khi cuộn danh sách dài. */}
      <div
        className="sticky top-16 z-20 space-y-4 rounded-xl border border-stone-200 bg-[#f6f7f5]/95 p-5 shadow-sm backdrop-blur dark:bg-[#111110]/95"
        style={{ borderRadius: 12 }}
      >
        <div className="flex flex-wrap items-center gap-2" data-guide="results-filter">
          {chips.map((chip) => {
            const active = label === chip.id;
            return (
              <button
                key={chip.id}
                type="button"
                onClick={() => {
                  setLabel(chip.id);
                  setPage(1);
                }}
                aria-pressed={active}
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors ${
                  active
                    ? "border-stone-900 bg-stone-900 text-white"
                    : "border-stone-200 bg-white text-stone-700 hover:border-stone-300 hover:text-stone-900"
                }`}
              >
                {chip.label}
                <span className={`rounded-full px-1.5 py-0.5 text-xs ${active ? "bg-white/15" : "bg-stone-100 text-stone-600"}`}>
                  {chip.count}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="relative min-w-[220px] flex-1">
            <FaMagnifyingGlass className="absolute left-3 top-1/2 -translate-y-1/2 text-xs text-stone-600" />
            <input
              value={query}
              aria-label="Tìm kiếm bài nộp"
              onChange={(e) => {
                setQuery(e.target.value);
                setPage(1);
              }}
              placeholder="Tìm theo tên file, sinh viên, mã SV..."
              className="w-full rounded-xl border border-stone-200 bg-white py-2.5 pl-9 pr-3 text-sm text-stone-800 shadow-sm transition focus:border-stone-900 focus:outline-none focus:ring-2 focus:ring-amber-200"
              style={{ borderRadius: 12 }}
            />
          </div>
          <label className="flex items-center gap-2 text-sm font-medium text-stone-700">
            <FaSliders className="text-stone-600" />
            <select
              value={sort}
              onChange={(e) => setSort(e.target.value as SortKey)}
              aria-label="Sắp xếp danh sách bài nộp"
              className="rounded-xl border border-stone-200 bg-white px-3 py-2.5 text-sm font-medium text-stone-700 shadow-sm transition focus:border-stone-900 focus:outline-none focus:ring-2 focus:ring-amber-200"
              style={{ borderRadius: 12 }}
            >
              <option value="similarity">Tương đồng cao nhất</option>
              <option value="fileName">Tên file A–Z</option>
              <option value="uploadedAt">Mới nhất</option>
            </select>
          </label>
          <ItemsPerPageSelector value={perPage} onChange={(v) => { setPerPage(v); setPage(1); }} options={[5, 10, 25]} />

          {selected.length > 0 && (
            <div className="ml-auto flex flex-wrap items-center gap-2 border-l border-stone-200 pl-3" role="status">
              <span className="text-xs font-medium text-stone-600">
                {selected.length === 2 ? "Đã đủ 2 bài — bấm So sánh để mở." : `Đã chọn ${selected.length}/2 — chọn thêm ${2 - selected.length} bài nữa.`}
              </span>
              <button
                type="button"
                onClick={compareSelected}
                disabled={selected.length !== 2}
                data-guide="results-compare"
                className="inline-flex items-center gap-1.5 rounded-xl bg-stone-900 px-3 py-2 text-xs font-semibold text-white shadow-sm transition hover:-translate-y-0.5 hover:bg-stone-800 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <FaCodeCompare /> So sánh
              </button>
              <button
                type="button"
                onClick={() => setSelected([])}
                aria-label="Bỏ chọn tất cả"
                className="rounded-xl p-1.5 text-stone-600 transition hover:bg-stone-100 hover:text-stone-900"
              >
                <FaXmark size={12} />
              </button>
            </div>
          )}
        </div>
      </div>

      <div className="space-y-3">
        {paged.map((s) => {
          const st = labelStyle[s.label];
          const isSelected = selected.includes(s.id);
          const pickOrder = selected.indexOf(s.id); // 0 = bài A, 1 = bài B
          const isLocked = !isSelected && selected.length >= 2; // đã đủ 2 bài → khung tắt/mờ
          return (
            <div
              key={s.id}
              role="checkbox"
              aria-checked={isSelected}
              aria-disabled={isLocked}
              aria-label={`Chọn ${s.fileName} để so sánh`}
              tabIndex={isLocked ? -1 : 0}
              data-guide="results-select"
              title={isSelected ? "Bỏ chọn bài này" : isLocked ? "Đã đủ 2 bài, bỏ chọn một bài trước" : "Chọn để so sánh"}
              onClick={(event) => {
                // Bấm vào bất cứ đâu trong khung (trừ nút/link) đều bật/tắt chọn.
                if ((event.target as HTMLElement).closest("a, button")) return;
                toggleSelect(s.id);
              }}
              onKeyDown={(event) => {
                if (event.key === " " || event.key === "Enter") {
                  event.preventDefault();
                  if (!isLocked) toggleSelect(s.id);
                }
              }}
              className={`relative flex flex-wrap cursor-pointer items-center gap-4 rounded-xl border shadow-sm transition-all duration-150 hover:-translate-y-0.5 hover:shadow-md ${rowPad} ${
                isSelected
                  ? "border-amber-500 bg-amber-50 shadow-[0_2px_12px_rgba(245,158,11,0.18)] ring-2 ring-amber-400/70 dark:border-amber-400 dark:bg-amber-950/40 dark:ring-amber-500/60"
                  : isLocked
                    ? "border-stone-200 bg-white opacity-50 hover:border-stone-300 hover:opacity-70"
                    : selected.length > 0
                      ? "border-stone-200 bg-white opacity-75 hover:border-stone-300 hover:opacity-100"
                      : "border-stone-200 bg-white hover:border-stone-300 hover:shadow-[0_2px_10px_rgba(0,0,0,0.06)]"
              }`}
              style={{ borderRadius: 12 }}
              aria-current={isSelected ? "true" : undefined}
            >
              {/* Vạch trái báo trạng thái */}
              <span
                aria-hidden="true"
                className={`absolute left-0 top-3 bottom-3 w-1 rounded-full transition-colors ${
                  isSelected ? "bg-amber-500" : "bg-transparent"
                }`}
              />
              {/* Checkbox hiển thị — chọn bài bằng cách bấm vào khung (và phím Space/Enter khi focus). */}
              <span
                aria-hidden="true"
                className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition-colors ${
                  isSelected
                    ? "border-amber-600 bg-amber-600 text-white"
                    : "border-stone-300 bg-white text-transparent"
                }`}
              >
                <FaCheck size={11} />
              </span>
              {isSelected && (
                <span className="shrink-0 rounded-full bg-amber-500 px-2 py-0.5 text-xs font-bold text-white shadow-sm">
                  {pickOrder === 0 ? "Bài A" : pickOrder === 1 ? "Bài B" : "Đã chọn"}
                </span>
              )}
              <div className="min-w-0 flex-1">
                <p className="truncate font-semibold text-stone-900">
                  <Highlight text={s.fileName} query={query} />
                </p>
                <p className="mt-0.5 truncate text-xs text-stone-600">
                  <Highlight text={s.studentName} query={query} /> · <Highlight text={s.studentCode} query={query} /> · Lớp {s.className} · {s.language} · {s.size} · {s.uploadedAt}
                </p>
              </div>
              <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ${st.bg} ${st.text}`}>
                {labelName(s.label)}
              </span>
              <div className="w-44">
                <div className="mb-1.5 flex justify-between text-xs font-medium text-stone-600">
                  <span>Tương đồng</span>
                  <span className="text-stone-800">{s.similarity}%</span>
                </div>
                <div className="h-1.5 overflow-hidden bg-stone-100" style={{ borderRadius: 999 }}>
                  <div className={`h-full ${st.bar}`} style={{ width: `${s.similarity}%` }} />
                </div>
              </div>
              <Link
                to={`/compare?file=${encodeURIComponent(s.id)}`}
                className="inline-flex items-center gap-1.5 rounded-xl border border-stone-200 bg-white px-3 py-1.5 text-xs font-semibold text-stone-700 shadow-sm transition hover:-translate-y-0.5 hover:border-stone-300 hover:bg-stone-50"
              >
                <FaCodeCompare /> So sánh
              </Link>
            </div>
          );
        })}
        {paged.length === 0 && (
          status === "error" ? (
            <p className="rounded-xl border border-stone-200 bg-white p-6 text-center text-sm text-stone-600">
              Không có dữ liệu để hiển thị — không phải đợt quét sạch.
            </p>
          ) : status === "empty" ? (
            <EmptyState
              title="Chưa có đợt quét nào"
              description="Nạp bài nộp để bắt đầu đợt quét đầu tiên."
              action={
                <Link
                  to="/upload"
                  className="rounded-xl bg-stone-900 px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-stone-800"
                >
                  Nạp bài nộp
                </Link>
              }
            />
          ) : (
            <EmptyState
              icon={<FaMagnifyingGlass size={16} />}
              title="Không tìm thấy bài nộp nào"
              description="Thử xoá bộ lọc trạng thái hoặc tìm với từ khoá khác."
              action={
                <button
                  type="button"
                  onClick={() => {
                    setQuery("");
                    setLabel("all");
                    setPage(1);
                  }}
                  className="rounded-xl border border-stone-200 bg-white px-3 py-1.5 text-xs font-semibold text-stone-700 shadow-sm transition hover:-translate-y-0.5 hover:border-stone-300 hover:bg-stone-50"
                >
                  Xoá bộ lọc
                </button>
              }
            />
          )
        )}
      </div>

      <section className="space-y-3 rounded-xl border border-stone-200 bg-white p-5 shadow-sm" style={{ borderRadius: 12 }} aria-labelledby="pair-title">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 id="pair-title" className="text-lg font-semibold text-stone-900">Cặp mã nguồn tương đồng</h2>
            <p className="mt-1 text-xs text-stone-600">
              Điểm tổng hợp kèm từng phương pháp. Nhấn “So sánh” để mở bằng chứng song song.
            </p>
          </div>
          <label className="flex items-center gap-2 text-xs font-medium text-stone-700">
            Ngưỡng tương đồng
            <select
              value={minPair}
              onChange={(e) => setMinPair(Number(e.target.value))}
              className="rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-xs font-medium text-stone-700 shadow-sm focus:border-stone-900 focus:outline-none"
            >
              {[0, 60, 75, 80, 90].map((v) => (
                <option key={v} value={v}>≥ {v}%</option>
              ))}
            </select>
          </label>
        </div>

        {filteredPairs.length === 0 ? (
          <p className="rounded-lg border border-dashed border-stone-200 bg-stone-50 px-4 py-6 text-center text-sm text-stone-600">
            Không có cặp nào đạt ngưỡng {minPair}%. Hãy hạ ngưỡng hoặc xoá bộ lọc tìm kiếm.
          </p>
        ) : (
          <div className="max-h-[520px] overflow-auto rounded-xl border border-stone-100">
            <table className="w-full min-w-[820px] border-collapse text-xs">
              <thead>
                <tr className="sticky top-0 z-10 bg-stone-50 text-left text-stone-600 shadow-[0_1px_0_0_#e7e5e4]">
                  <th className="px-3 py-2">Bài A</th>
                  <th className="px-3 py-2">Bài B</th>
                  <th className="px-3 py-2">Mức</th>
                  <th className="px-3 py-2 text-right">Tổng</th>
                  <th className="px-3 py-2 text-right">Winnowing</th>
                  <th className="px-3 py-2 text-right">TF-IDF</th>
                  <th className="px-3 py-2 text-right">Cấu trúc</th>
                  <th className="px-3 py-2 text-right">AST-CC</th>
                  <th className="px-3 py-2 text-right">Đoạn trùng</th>
                  <th className="px-3 py-2">
                    <span className="sr-only">Hành động</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {pagedPairs.map((p) => (
                  <tr key={p.id} className="border-t border-stone-100 align-top">
                    <td className="px-3 py-2">
                      <span className="block max-w-[200px] truncate font-semibold text-stone-800">{p.aName}</span>
                      <span className="block max-w-[200px] truncate text-stone-500">{p.aStudent || "—"}</span>
                    </td>
                    <td className="px-3 py-2">
                      <span className="block max-w-[200px] truncate font-semibold text-stone-800">{p.bName}</span>
                      <span className="block max-w-[200px] truncate text-stone-500">{p.bStudent || "—"}</span>
                    </td>
                    <td className="px-3 py-2">
                      <span
                        className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ${labelStyle[pairLabel(p)].bg} ${labelStyle[pairLabel(p)].text}`}
                      >
                        {labelName(pairLabel(p))}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-right font-bold text-stone-900">{p.similarity}%</td>
                    <td className="px-3 py-2 text-right text-stone-700">{p.winnowing != null ? `${p.winnowing}%` : "—"}</td>
                    <td className="px-3 py-2 text-right text-stone-700">{p.tfidf != null ? `${p.tfidf}%` : "—"}</td>
                    <td className="px-3 py-2 text-right text-stone-700">{p.structural != null ? `${p.structural}%` : "—"}</td>
                    <td className="px-3 py-2 text-right text-stone-700">{p.ast != null ? `${p.ast}%` : "—"}</td>
                    <td className="px-3 py-2 text-right text-stone-700">{p.matchingSegments ?? "—"}</td>
                    <td className="px-3 py-2 text-right">
                      <Link
                        to={`/compare?a=${encodeURIComponent(p.aId)}&b=${encodeURIComponent(p.bId)}`}
                        className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-stone-700 shadow-sm transition hover:border-stone-300 hover:bg-stone-50"
                      >
                        <FaCodeCompare /> So sánh
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {filteredPairs.length > PAIR_PAGE_SIZE && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-stone-600">
              Hiển thị {pagedPairs.length} / {filteredPairs.length} cặp
            </p>
            <PaginationControl
              currentPage={safePairPage}
              totalPages={pairTotalPages}
              onPageChange={setPairPage}
              prevLabel="Trước"
              nextLabel="Sau"
              ofPagesLabel="trên {total} trang"
              size="sm"
            />
          </div>
        )}
      </section>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-stone-600">Hiển thị {paged.length} / {classFiltered.length} bài nộp</p>
        <PaginationControl currentPage={safePage} totalPages={totalPages} onPageChange={setPage} prevLabel="Trước" nextLabel="Sau" ofPagesLabel="trên {total} trang" />
      </div>
    </div>
  );
}
