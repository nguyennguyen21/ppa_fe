import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  FaCircleNodes,
  FaDiagramProject,
  FaMagnifyingGlassChart,
  FaShareNodes,
} from "react-icons/fa6";
import type { LibrarySample, SampleKind } from "../data/aiSampleTypes";
import { useBackendData } from "../shared/hook/backend-data-context";
import { EmptyState } from "../shared/Components/UI/feedback/StatePanel";
import {
  buildClusterModel,
  convexHullFor,
  kindColor,
} from "../features/plagiarism/utils/cluster";
import type {
  ClusterModel,
  ClusterSample,
} from "../features/plagiarism/utils/cluster";
import { analyzeCode } from "../features/plagiarism/utils/aiClassify";

const clusterColors = ["#d97706", "#0284c7", "#7c3aed", "#0d9488"];

/** Mô hình rỗng — chỉ dùng khi backend chưa có đủ dữ liệu để phân cụm. */
const EMPTY_MODEL: ClusterModel = {
  k: 0,
  points: [],
  groups: [],
  explained: [0, 0],
  loadings: { pc1: [], pc2: [] },
  silhouette: 0,
  edges: [],
  inertia: 0,
};
const kindLabels: Record<SampleKind, string> = {
  ai: "AI tạo",
  human: "Người viết",
  mixed: "Hỗn hợp",
};
const kindChipClass: Record<SampleKind, string> = {
  ai: "bg-amber-50 text-amber-800 ring-amber-200",
  human: "bg-emerald-50 text-emerald-800 ring-emerald-200",
  mixed: "bg-stone-100 text-stone-700 ring-stone-200",
};

const verdictLabel = (sample: LibrarySample) => {
  const probability = sample.aiProbability;
  if (typeof probability !== "number" || !Number.isFinite(probability)) {
    return "Chưa đủ dữ liệu";
  }
  if (sample.kind === "ai") return `${Math.round(probability * 100)}% AI`;
  if (sample.kind === "human") return `${Math.round((1 - probability) * 100)}% người viết`;
  return `${Math.round(probability * 100)}% AI · chưa rõ`;
};

const verdictClass = (kind: SampleKind) => {
  if (kind === "ai") return "text-amber-700";
  if (kind === "human") return "text-emerald-700";
  return "text-stone-600";
};

export default function AiClusterPage() {
  const [k, setK] = useState(3);
  const [colorMode, setColorMode] = useState<"cluster" | "label">("cluster");
  const [showHulls, setShowHulls] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [activeCluster, setActiveCluster] = useState<number | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  const { aiResults, getSnippetCode } = useBackendData();
  const [beCodes, setBeCodes] = useState<Record<string, string>>({});
  const beSamples = useMemo<LibrarySample[]>(
    () =>
      aiResults.map((result) => ({
        id: `be:${result.codeId}`,
        kind: (result.prediction === "ai" ? "ai" : result.prediction === "human" ? "human" : "mixed") as SampleKind,
        fileName: result.fileName,
        title: result.fileName,
        description: `BE · ${Math.round((result.confidence ?? 0) * 100)}%`,
        author: "",
        className: "",
        uploadedAt: "",
        code: "",
        aiProbability: result.aiProbability,
      })),
    [aiResults],
  );
  const source = beSamples;

  useEffect(() => {
    let cancelled = false;
    const ids = aiResults.map((result) => `be:${result.codeId}`);
    const pending = ids.filter((id) => !beCodes[id]);
    if (pending.length === 0) return;
    void (async () => {
      for (const id of pending) {
        const codeId = Number(id.slice(3));
        const text = await getSnippetCode(codeId);
        if (!cancelled && text != null) setBeCodes((current) => ({ ...current, [id]: text }));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [aiResults, beCodes, getSnippetCode]);

  const effectiveSamples = useMemo<LibrarySample[]>(
    () =>
      source.map((s) => ({
        ...s,
        code: s.id.startsWith("be:") ? (beCodes[s.id] ?? "") : s.code,
      })),
    [source, beCodes],
  );

  const kindCounts = useMemo(
    () =>
      effectiveSamples.reduce(
        (acc, sample) => {
          acc[sample.kind] += 1;
          return acc;
        },
        { ai: 0, human: 0, mixed: 0 } as Record<SampleKind, number>,
      ),
    [effectiveSamples],
  );

  const model = useMemo(
    () => (effectiveSamples.length >= 2 ? buildClusterModel(k, effectiveSamples) : EMPTY_MODEL),
    [k, effectiveSamples],
  );

  const selectedPoint = useMemo(
    () => model.points.find((point) => point.sample.id === selectedId) ?? null,
    [model.points, selectedId],
  );

  const selectedAnalysis = useMemo(
    () => (selectedPoint ? analyzeCode(selectedPoint.sample.code) : null),
    [selectedPoint],
  );

  if (effectiveSamples.length < 2) {
    return (
      <div className="space-y-8">
        <div className="border-b border-stone-200/80 pb-6">
          <div className="flex items-center justify-between gap-3">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-stone-500">
              PPA / Mô hình cụm
            </p>
          </div>
          <h1 className="mt-2 flex items-center gap-3 font-serif text-3xl font-semibold tracking-tight text-stone-900 md:text-4xl">
            <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-amber-500 text-white shadow-sm">
              <FaCircleNodes size={22} />
            </span>
            Bản đồ cụm AI và người viết
          </h1>
          <p className="mt-3 max-w-3xl text-sm leading-relaxed text-stone-600">
            Mỗi bài được biểu diễn bằng 10 chỉ số tĩnh, chuẩn hoá và chiếu xuống mặt phẳng bằng PCA.
            k-means ghép các bài gần nhau thành cụm; mạng láng giềng gần nhất cho thấy bài nào kéo
            bài nào đi theo.
          </p>
        </div>
        <EmptyState
          icon={<FaCircleNodes size={17} />}
          title="Chưa đủ dữ liệu để phân cụm"
          description="Cần ít nhất 2 bài đã phân tích từ backend. Hãy tải mã nguồn lên để hệ thống phân tích AI/người viết trước."
          action={
            <Link
              to="/ai-detect/analyze"
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition hover:-translate-y-0.5 hover:bg-amber-700"
            >
              Phân tích mã nguồn
            </Link>
          }
        />
      </div>
    );
  }

  const W = 820;
  const H = 500;
  const P = 46;
  const mapX = (value: number) => P + value * (W - 2 * P);
  const mapY = (value: number) => H - P - value * (H - 2 * P);

  const scatterHulls = model.groups.map((group) => {
    const pts = group.members.map((point) => ({ x: mapX(point.x), y: mapY(point.y) }));
    return { group, pts, hull: convexHullFor(pts) };
  });

  const graphW = 900;
  const graphH = 360;
  const graphP = 42;
  const gMapX = (value: number) => graphP + value * (graphW - 2 * graphP);
  const gMapY = (value: number) => graphH - graphP - value * (graphH - 2 * graphP);

  const pointColor = (point: ClusterSample) =>
    colorMode === "cluster" ? clusterColors[point.cluster] : kindColor(point.sample.kind as SampleKind);

  const toggleCluster = (id: number) => {
    setActiveCluster((current) => (current === id ? null : id));
  };

  const selectPoint = (point: ClusterSample) => {
    setSelectedId(point.sample.id);
    setActiveCluster(point.cluster);
  };

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="border-b border-stone-200/80 pb-6">
        <div className="flex items-center justify-between gap-3">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-stone-500">
            PPA / Mô hình cụm
          </p>
        </div>
        <h1 className="mt-2 flex items-center gap-3 font-serif text-3xl font-semibold tracking-tight text-stone-900 md:text-4xl">
          <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-amber-500 text-white shadow-sm">
            <FaCircleNodes size={22} />
          </span>
          Bản đồ cụm AI và người viết
        </h1>
        <p className="mt-3 max-w-3xl text-sm leading-relaxed text-stone-600">
          {effectiveSamples.length} bài được biểu diễn bằng 10 chỉ số tĩnh, sau đó được chuẩn
          hoá và chiếu xuống mặt phẳng bằng PCA. k-means ghép các bài gần nhau thành các cụm; mạng
          láng giềng gần nhất cho thấy bài nào kéo bài nào đi theo.
        </p>
      </div>

      {/* Stats */}
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-xl border border-stone-200 bg-white px-4 py-4 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-stone-500">
            Bài được phân tích
          </p>
          <p className="mt-1 font-serif text-3xl font-semibold text-stone-900">
            {effectiveSamples.length}
          </p>
          <p className="mt-0.5 text-xs text-stone-600">
            {kindCounts.ai} AI · {kindCounts.human} người viết · {kindCounts.mixed} hỗn hợp
          </p>
        </div>
        <div className="rounded-xl border border-stone-200 bg-white px-4 py-4 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-stone-500">
            Số cụm
          </p>
          <p className="mt-1 font-serif text-3xl font-semibold text-stone-900">{model.k}</p>
          <p className="mt-0.5 text-xs text-stone-600">
            k-means trên 10 chỉ số · silhouette {model.silhouette.toFixed(2)}
          </p>
        </div>
        <div className="rounded-xl border border-stone-200 bg-white px-4 py-4 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-stone-500">
            Phương sai giải thích
          </p>
          <p className="mt-1 font-serif text-3xl font-semibold text-stone-900">
            {Math.round((model.explained[0] + model.explained[1]) * 100)}%
          </p>
          <p className="mt-0.5 text-xs text-stone-600">
            PC1 {Math.round(model.explained[0] * 100)}% · PC2 {Math.round(model.explained[1] * 100)}%
          </p>
        </div>
      </div>

      {/* Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-stone-200 bg-white px-5 py-3.5 shadow-sm">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold uppercase tracking-wide text-stone-500">
            Số cụm
          </span>
          {[2, 3, 4].map((value) => (
            <button
              key={value}
              type="button"
              onClick={() => {
                setK(value);
                setActiveCluster(null);
              }}
              className={`rounded-full border px-3 py-1 text-xs font-semibold transition-colors ${
                k === value
                  ? "border-stone-900 bg-stone-900 text-white"
                  : "border-stone-200 bg-white text-stone-600 hover:border-stone-300 hover:text-stone-900"
              }`}
            >
              {value} cụm
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold uppercase tracking-wide text-stone-500">
            Tô màu
          </span>
          <button
            type="button"
            onClick={() => setColorMode("cluster")}
            className={`rounded-full border px-3 py-1 text-xs font-semibold transition-colors ${
              colorMode === "cluster"
                ? "border-stone-900 bg-stone-900 text-white"
                : "border-stone-200 bg-white text-stone-600 hover:border-stone-300 hover:text-stone-900"
            }`}
          >
            Theo cụm
          </button>
          <button
            type="button"
            onClick={() => setColorMode("label")}
            className={`rounded-full border px-3 py-1 text-xs font-semibold transition-colors ${
              colorMode === "label"
                ? "border-stone-900 bg-stone-900 text-white"
                : "border-stone-200 bg-white text-stone-600 hover:border-stone-300 hover:text-stone-900"
            }`}
          >
            Theo nhãn thực
          </button>
          <label className="ml-2 inline-flex items-center gap-1.5 text-xs text-stone-600">
            <input
              type="checkbox"
              checked={showHulls}
              onChange={(event) => setShowHulls(event.target.checked)}
              className="h-3.5 w-3.5"
            />
            Vùng cụm
          </label>
        </div>
      </div>

      {/* Scatter + cluster panel */}
      <div className="grid gap-5 min-[1150px]:grid-cols-[minmax(0,1.4fr)_340px]">
        <section className="overflow-hidden rounded-xl border border-stone-200 bg-white p-5 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-100 pb-3">
            <div>
              <h2 className="font-serif text-lg font-semibold text-stone-900">
                Không gian đặc trưng (PCA)
              </h2>
              <p className="mt-0.5 text-xs text-stone-600">
                Mỗi điểm là một bài mẫu; khoảng cách phản ánh độ giống nhau của 10 chỉ số.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-stone-600">
              {colorMode === "cluster"
                ? model.groups.map((group) => (
                    <button
                      key={group.id}
                      type="button"
                      onClick={() => toggleCluster(group.id)}
                      className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 transition-colors ${
                        activeCluster === group.id
                          ? "border-stone-900 bg-stone-900 text-white"
                          : "border-stone-200 bg-white hover:border-stone-300"
                      }`}
                    >
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: group.color }}
                      />
                      {group.label}
                    </button>
                  ))
                : (Object.keys(kindLabels) as SampleKind[]).map((kind) => (
                    <span key={kind} className="inline-flex items-center gap-1.5">
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: kindColor(kind) }}
                      />
                      {kindLabels[kind]}
                    </span>
                  ))}
            </div>
          </div>

          <div className="mt-3 overflow-hidden">
            <svg
              viewBox={`0 0 ${W} ${H}`}
              className="h-auto w-full"
              role="img"
              aria-label="Biểu đồ phân tán các bài mẫu theo hai trục PCA"
            >
              <defs>
                <pattern id="grid" width="1" height="1" patternUnits="userSpaceOnUse">
                  <path d="M 1 0 L 0 0 0 1" fill="none" stroke="#e7e5e4" strokeWidth="1" />
                </pattern>
                <filter id="glow" x="-50%" y="-50%" width="200%" height="200%">
                  <feGaussianBlur stdDeviation="2.2" result="blur" />
                  <feMerge>
                    <feMergeNode in="blur" />
                    <feMergeNode in="SourceGraphic" />
                  </feMerge>
                </filter>
                <radialGradient id="scatterBg" cx="50%" cy="45%" r="70%">
                  <stop offset="0%" stopColor="#ffffff" />
                  <stop offset="100%" stopColor="#f5f5f4" />
                </radialGradient>
              </defs>
              <rect x={P} y={P} width={W - 2 * P} height={H - 2 * P} fill="url(#scatterBg)" />

              {[0.25, 0.5, 0.75].map((tick) => (
                <g key={tick}>
                  <line
                    x1={mapX(tick)}
                    y1={P}
                    x2={mapX(tick)}
                    y2={H - P}
                    stroke="#d6d3d1"
                    strokeDasharray="3 4"
                  />
                  <line
                    x1={P}
                    y1={mapY(tick)}
                    x2={W - P}
                    y2={mapY(tick)}
                    stroke="#d6d3d1"
                    strokeDasharray="3 4"
                  />
                </g>
              ))}

              <line x1={P} y1={H - P} x2={W - P} y2={H - P} stroke="#78716c" strokeWidth="1.5" />
              <line x1={P} y1={P} x2={P} y2={H - P} stroke="#78716c" strokeWidth="1.5" />

              <text x={W / 2} y={H - 8} textAnchor="middle" className="fill-stone-500 text-xs">
                PC1 · {Math.round(model.explained[0] * 100)}% phương sai
              </text>
              <text
                x={12}
                y={H / 2}
                textAnchor="middle"
                transform={`rotate(-90 12 ${H / 2})`}
                className="fill-stone-500 text-xs"
              >
                PC2 · {Math.round(model.explained[1] * 100)}% phương sai
              </text>

              {showHulls &&
                scatterHulls.map(({ group, hull }) => {
                  if (hull.length < 3) return null;
                  const dim = activeCluster !== null && group.id !== activeCluster;
                  const d = hull.map((point, index) => `${index === 0 ? "M" : "L"}${point.x},${point.y}`).join(" ") + " Z";
                  return (
                    <path
                      key={`hull-${group.id}`}
                      d={d}
                      fill={group.color}
                      fillOpacity={dim ? 0.02 : 0.07}
                      stroke={group.color}
                      strokeOpacity={dim ? 0.18 : 0.55}
                      strokeWidth="1.5"
                      strokeDasharray="5 4"
                    />
                  );
                })}

              {model.groups.map((group) => {
                const dim = activeCluster !== null && group.id !== activeCluster;
                return (
                  <g key={`centroid-${group.id}`} opacity={dim ? 0.25 : 1}>
                    <circle
                      cx={mapX(group.centroid.x)}
                      cy={mapY(group.centroid.y)}
                      r="12"
                      fill={group.color}
                      fillOpacity="0.18"
                      stroke={group.color}
                      strokeWidth="1.5"
                    />
                    <text
                      x={mapX(group.centroid.x)}
                      y={mapY(group.centroid.y) + 3.5}
                      textAnchor="middle"
                      className="fill-stone-900 text-xs font-bold"
                    >
                      C{group.id + 1}
                    </text>
                  </g>
                );
              })}

              {model.points.map((point) => {
                const isSelected = selectedId === point.sample.id;
                const isHovered = hoveredId === point.sample.id;
                const isDim = activeCluster !== null && point.cluster !== activeCluster;
                const fill = pointColor(point);
                const cx = mapX(point.x);
                const cy = mapY(point.y);
                return (
                  <g
                    key={point.sample.id}
                    opacity={isDim ? 0.18 : 1}
                    className="cursor-pointer"
                    onClick={() => selectPoint(point)}
                    onMouseEnter={() => setHoveredId(point.sample.id)}
                    onMouseLeave={() => setHoveredId(null)}
                  >
                    {(isHovered || isSelected) && (
                      <circle
                        cx={cx}
                        cy={cy}
                        r={isSelected ? 16 : 13}
                        fill={fill}
                        fillOpacity="0.18"
                        stroke={fill}
                        strokeWidth="1"
                        strokeOpacity="0.6"
                      />
                    )}
                    <circle
                      cx={cx}
                      cy={cy}
                      r={isSelected ? 9 : isHovered ? 7.5 : 6.5}
                      fill={fill}
                      stroke={isSelected ? "#1c1917" : "white"}
                      strokeWidth={isSelected ? 2.2 : 1.6}
                      filter="url(#glow)"
                    />
                    {(isHovered || isSelected) && (
                      <text
                        x={cx}
                        y={cy - 16}
                        textAnchor="middle"
                        className="fill-stone-900 text-xs font-semibold"
                        style={{ pointerEvents: "none" }}
                      >
                        {point.sample.fileName}
                      </text>
                    )}
                    {isSelected && (
                      <text
                        x={cx + 12}
                        y={cy - 10}
                        className="fill-stone-900 text-xs font-semibold"
                      >
                        {point.sample.fileName}
                      </text>
                    )}
                    <title>
                      {point.sample.fileName} · {point.sample.title} ·{" "}
                      {verdictLabel(point.sample)}
                    </title>
                  </g>
                );
              })}
            </svg>
          </div>
        </section>

        <aside className="flex min-w-0 flex-col gap-4">
          <section className="overflow-hidden rounded-xl border border-stone-200 bg-white p-5 shadow-sm">
            <h2 className="font-serif text-base font-semibold text-stone-900">Cấu trúc cụm</h2>
            <p className="mt-0.5 text-xs text-stone-600">
              Bấm một cụm để làm nổi bật thành viên của nó.
            </p>
            <div className="mt-3 space-y-3">
              {model.groups.map((group) => {
                const isActive = activeCluster === group.id;
                return (
                  <div
                    key={group.id}
                    className={`rounded-xl border px-3 py-3 shadow-sm transition-all ${
                      isActive ? "border-stone-900 bg-stone-50" : "border-stone-200 bg-white hover:border-stone-300"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => toggleCluster(group.id)}
                      className="flex w-full items-center justify-between gap-2 text-left"
                    >
                      <span className="flex items-center gap-2">
                        <span
                          className="h-3 w-3 rounded-full"
                          style={{ backgroundColor: group.color }}
                        />
                        <span className="text-[13px] font-semibold text-stone-900">
                          {group.label}
                        </span>
                        <span className="text-xs text-stone-600">
                          {group.members.length} bài
                        </span>
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-xs font-semibold ring-1 ${kindChipClass[group.dominantKind as SampleKind]}`}
                      >
                        {group.members.filter((m) => m.sample.kind === group.dominantKind).length}/
                        {group.members.length} {kindLabels[group.dominantKind as SampleKind]}
                      </span>
                    </button>
                    <p className="mt-1 text-xs text-stone-600">
                      AI TB{" "}
                      {group.members.length === 0
                        ? "—"
                        : group.meanAi == null
                          ? "Chưa đủ dữ liệu"
                          : `${Math.round(group.meanAi * 100)}%`}{" "}
                      · chú thích TB {Math.round(group.meanCommentRatio * 100)}%
                    </p>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {group.members.map((member) => (
                        <button
                          key={member.sample.id}
                          type="button"
                          onClick={() => selectPoint(member)}
                          className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs transition-colors ${
                            selectedId === member.sample.id
                              ? "border-stone-900 bg-stone-900 text-white"
                              : "border-stone-200 bg-white text-stone-600 hover:border-stone-300 hover:text-stone-900"
                          }`}
                        >
                          <span
                            className="h-1.5 w-1.5 rounded-full"
                            style={{ backgroundColor: kindColor(member.sample.kind) }}
                          />
                          {member.sample.fileName}
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          <section className="overflow-hidden rounded-xl border border-stone-200 bg-white p-5 shadow-sm">
            <h2 className="font-serif text-base font-semibold text-stone-900">
              {selectedPoint ? "Bài đang chọn" : "Chọn một điểm"}
            </h2>
            {selectedPoint && selectedAnalysis ? (
              <div className="mt-2 space-y-2.5">
                <div>
                  <p className="font-serif text-[15px] font-semibold text-stone-900">
                    {selectedPoint.sample.title}
                  </p>
                  <p className="font-mono text-xs text-stone-500">
                    {selectedPoint.sample.fileName} · {selectedPoint.sample.className}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`rounded-full px-2 py-0.5 text-xs font-semibold ring-1 ${kindChipClass[selectedPoint.sample.kind as SampleKind]}`}
                  >
                    {kindLabels[selectedPoint.sample.kind as SampleKind]}
                  </span>
                  <span className={`text-xs font-semibold ${verdictClass(selectedPoint.sample.kind)}`}>
                    {verdictLabel(selectedPoint.sample)}
                  </span>
                </div>
                <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
                  <dt className="text-stone-500">Cụm</dt>
                  <dd className="font-semibold text-stone-800">C{selectedPoint.cluster + 1}</dd>
                  <dt className="text-stone-500">Chú thích</dt>
                  <dd className="font-semibold text-stone-800">
                    {Math.round(selectedAnalysis.metrics.commentRatio * 100)}%
                  </dd>
                  <dt className="text-stone-500">Tên biến TB</dt>
                  <dd className="font-semibold text-stone-800">
                    {selectedAnalysis.metrics.variableNameLength.toFixed(1)}
                  </dd>
                  <dt className="text-stone-500">Khoảng cách</dt>
                  <dd className="font-semibold text-stone-800">
                    {selectedPoint.distanceToCentroid.toFixed(2)}
                  </dd>
                </dl>
                <Link
                  to={`/ai-detect/analyze?mau=${selectedPoint.sample.id}`}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-stone-900 px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:-translate-y-0.5 hover:bg-stone-800 hover:shadow-md"
                >
                  <FaMagnifyingGlassChart /> Mở phân tích
                </Link>
              </div>
            ) : (
              <p className="mt-2 text-xs leading-relaxed text-stone-600">
                Nhấn một điểm trên biểu đồ hoặc một bài trong danh sách cụm để xem chi tiết và mở
                trang phân tích.
              </p>
            )}
          </section>
        </aside>
      </div>

      {/* Graph network */}
      <section className="overflow-hidden rounded-xl border border-stone-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-100 pb-3">
          <div>
            <h2 className="flex items-center gap-2 font-serif text-lg font-semibold text-stone-900">
              <FaShareNodes className="text-stone-500" /> Mạng tương đồng
            </h2>
            <p className="mt-0.5 text-xs text-stone-600">
              Mỗi cạnh nối hai bài gần nhau nhất trong không gian đặc trưng; độ đậm thể hiện mức
              tương đồng.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-stone-600">
            {model.groups.map((group) => (
              <span key={group.id} className="inline-flex items-center gap-1.5">
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: group.color }}
                />
                C{group.id + 1}
              </span>
            ))}
          </div>
        </div>

        <div className="mt-3 overflow-hidden">
          <svg
            viewBox={`0 0 ${graphW} ${graphH}`}
            className="h-auto w-full"
            role="img"
            aria-label="Đồ thị mạng tương đồng các bài mẫu"
          >
            <rect x="0" y="0" width={graphW} height={graphH} fill="#fbfbfa" />

            {model.edges.map((edge) => {
              const a = model.points.find((point) => point.sample.id === edge.a);
              const b = model.points.find((point) => point.sample.id === edge.b);
              if (!a || !b) return null;
              const isDim =
                activeCluster !== null && (a.cluster !== activeCluster || b.cluster !== activeCluster);
              return (
                <line
                  key={`${edge.a}-${edge.b}`}
                  x1={gMapX(a.x)}
                  y1={gMapY(a.y)}
                  x2={gMapX(b.x)}
                  y2={gMapY(b.y)}
                  stroke="#a8a29e"
                  strokeWidth={1 + edge.weight * 2.2}
                  strokeOpacity={isDim ? 0.12 : 0.45}
                  strokeLinecap="round"
                />
              );
            })}

            {model.points.map((point) => {
              const isSelected = selectedId === point.sample.id;
              const isDim = activeCluster !== null && point.cluster !== activeCluster;
              const fill = pointColor(point);
              const cx = gMapX(point.x);
              const cy = gMapY(point.y);
              return (
                <g
                  key={`graph-${point.sample.id}`}
                  opacity={isDim ? 0.25 : 1}
                  className="cursor-pointer"
                  onClick={() => selectPoint(point)}
                >
                  <circle
                    cx={cx}
                    cy={cy}
                    r={isSelected ? 13 : 10}
                    fill={fill}
                    stroke={isSelected ? "#1c1917" : "white"}
                    strokeWidth={isSelected ? 2 : 1.5}
                  />
                  <text
                    x={cx}
                    y={cy + 22}
                    textAnchor="middle"
                    className="fill-stone-600 text-xs"
                  >
                    {point.sample.fileName.replace(/\.[^.]+$/, "")}
                  </text>
                  <title>
                    {point.sample.fileName} · {point.sample.title} ·{" "}
                    {verdictLabel(point.sample)}
                  </title>
                </g>
              );
            })}
          </svg>
        </div>
      </section>

      {/* Explainability */}
      <section className="rounded-xl border border-stone-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-end justify-between gap-3 border-b border-stone-100 pb-4">
          <div>
            <h2 className="flex items-center gap-2 font-serif text-xl font-semibold text-stone-900">
              <FaDiagramProject className="text-stone-500" /> Vì sao AI và người viết tách nhau?
            </h2>
            <p className="mt-1 max-w-2xl text-sm leading-relaxed text-stone-600">
              PCA nén 10 chỉ số thành hai trục. Các thanh dưới đây cho biết chỉ số nào đóng góp
              mạnh nhất vào từng trục, giúp giải thích cụm mà không cần đọc toàn bộ hồ sơ chỉ số.
            </p>
          </div>
        </div>

        <div className="mt-4 grid gap-6 lg:grid-cols-2">
          {[
            { title: "Trục ngang (PC1)", data: model.loadings.pc1, color: "#d97706" },
            { title: "Trục dọc (PC2)", data: model.loadings.pc2, color: "#0284c7" },
          ].map((axis) => {
            const top = axis.data.slice(0, 5);
            const max = Math.max(...top.map((item) => Math.abs(item.value)), 0.001);
            return (
              <div key={axis.title}>
                <p className="text-[12px] font-semibold text-stone-800">{axis.title}</p>
                <div className="mt-2 space-y-2">
                  {top.map((item) => (
                    <div key={item.key} className="flex items-center gap-2">
                      <span className="w-32 shrink-0 truncate text-xs text-stone-600">
                        {item.label}
                      </span>
                      <div className="relative h-2 flex-1 rounded-full bg-stone-100">
                        <span className="absolute left-1/2 top-0 h-full w-px bg-stone-300" />
                        <span
                          className={`absolute top-0 h-full ${
                            item.value >= 0 ? "left-1/2" : "right-1/2"
                          }`}
                          style={{
                            width: `${(Math.abs(item.value) / max) * 46}%`,
                            backgroundColor: axis.color,
                          }}
                        />
                      </div>
                      <span className="w-10 shrink-0 text-right font-mono text-xs text-stone-600">
                        {item.value >= 0 ? "+" : ""}
                        {item.value.toFixed(2)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>

        <p className="mt-4 text-xs leading-relaxed text-stone-600">
          PC1 chủ yếu phản ánh {model.loadings.pc1[0].label.toLowerCase()} và{" "}
          {model.loadings.pc1[1].label.toLowerCase()}; PC2 phản ánh{" "}
          {model.loadings.pc2[0].label.toLowerCase()} và{" "}
          {model.loadings.pc2[1].label.toLowerCase()}. Các bài AI thường nằm ở phía có mật độ chú
          thích cao và tên biến dài, còn bài người viết nằm ở phía ngược lại; bài hỗn hợp thường
          ở giữa hai vùng đó.
        </p>
      </section>

      <p className="text-xs leading-relaxed text-stone-500">
        Phân cụm là mô hình heuristic trên 10 chỉ số đã chuẩn hoá, dùng để trực quan hoá xu
        hướng chứ không phải kết luận chắc chắn. Silhouette đo mức tách cụm trong không gian đặc
        trưng; giá trị càng gần 1 càng tách rõ.
      </p>
    </div>
  );
}
