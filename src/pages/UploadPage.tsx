import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { FaArrowRight, FaCheck, FaSpinner, FaStop } from "react-icons/fa6";
import UploadDropzone, { type UploadedFile } from "../features/plagiarism/components/UploadDropzone";
import { useBackendData } from "../shared/hook/backend-data-context";
import { useToast } from "../shared/Components/UI/feedback/Toast";
import { useConfirm } from "../shared/Components/UI/feedback/ConfirmDialog";

// Các bước quét: chọn file → đang quét → hoàn tất (không còn bước cấu hình)
const steps = ["Chọn file", "Đang quét", "Hoàn tất"];

const ALLOWED_EXT = new Set([
  "c", "h", "cpp", "cc", "cxx", "hpp", "py", "java", "js", "ts",
  "cs", "go", "rs", "rb", "php", "swift", "kt", "scala",
]);

const extOf = (name: string) => {
  const match = /\.([a-zA-Z0-9]+)$/.exec(name);
  return match ? match[1]!.toLowerCase() : "";
};

export default function UploadPage() {
  const navigate = useNavigate();
  const toast = useToast();
  // Luồng quét THẬT: upload file lên backend → phát hiện clone → tính tương đồng.
  const { uploadAndScan, reload } = useBackendData();
  const confirm = useConfirm();
  const [files, setFiles] = useState<UploadedFile[]>([]);
  const [assignmentCode, setAssignmentCode] = useState("");
  const [assignmentName, setAssignmentName] = useState("");
  const [outcomeResults, setOutcomeResults] = useState<
    Array<{ codeId: number | null; fileName: string | null; studentName: string | null; status: string | null; message: string | null }>
  >([]);
  const [jobErrors, setJobErrors] = useState<string[]>([]);
  const [scanning, setScanning] = useState(false);
  const [progress, setProgress] = useState(0);
  const [processed, setProcessed] = useState(0);
  const [eta, setEta] = useState<number | null>(null);
  const [step, setStep] = useState(0);
  const canceledRef = useRef(false);
  // Theo dõi đợt quét đang xử lí trên BE để tránh nộp bài mới khi BE chưa xong.
  const SCAN_FLAG = "ppa.upload.scanning.v1";
  const [systemScanning, setSystemScanning] = useState<boolean>(() => {
    try {
      return sessionStorage.getItem(SCAN_FLAG) === "1";
    } catch {
      return false;
    }
  });

  useEffect(() => {
    return () => {
      // Rời trang giữa chừng thì dừng vòng quét.
      canceledRef.current = true;
    };
  }, []);

  const startScan = async () => {
    if (systemScanning) {
      toast.info("Đang có đợt quét đang xử lý", "Vui lòng chờ hoàn tất hoặc xoá trạng thái đang xử lý trước khi nộp bài mới.");
      return;
    }
    if (files.length === 0) return;

    // Kiểm tra file không hợp lệ và file trùng tên trước khi gửi lên backend.
    const invalid = files.filter((f) => !ALLOWED_EXT.has(extOf(f.name)));
    if (invalid.length > 0) {
      toast.error(
        `Có ${invalid.length} file không hợp lệ`,
        `${invalid.map((f) => f.name).slice(0, 5).join(", ")} — chỉ nhận file mã nguồn.`,
      );
      return;
    }
    const seen = new Set<string>();
    const duplicates = new Set<string>();
    for (const f of files) {
      const key = f.name.toLowerCase();
      if (seen.has(key)) duplicates.add(f.name);
      seen.add(key);
    }
    if (duplicates.size > 0) {
      toast.error(
        "Phát hiện file trùng tên",
        `${[...duplicates].slice(0, 5).join(", ")} — hãy xoá bớt trước khi quét.`,
      );
      return;
    }

    const ok = await confirm({
      title: assignmentName.trim()
        ? `Bắt đầu quét "${assignmentName.trim()}" (${files.length} file)?`
        : `Bắt đầu quét ${files.length} file?`,
      description:
        "Nhãn AI/Human chỉ lấy từ kết quả backend; file thiếu dữ liệu sẽ được gán Unknown, không suy đoán từ tên file. Ngôn ngữ tự nhận theo phần mở rộng. Bạn có thể huỷ giữa chừng.",
      confirmLabel: "Bắt đầu quét",
    });
    if (!ok) return;

    canceledRef.current = false;
    try {
      sessionStorage.setItem(SCAN_FLAG, "1");
    } catch {
      // Bỏ qua nếu sessionStorage bị chặn.
    }
    setSystemScanning(true);
    setScanning(true);
    setProgress(0);
    setProcessed(0);
    setEta(null);
    setStep(1);
    setOutcomeResults([]);
    setJobErrors([]);

    const total = files.length;
    const startedAt = performance.now();

    try {
      // Gọi backend THẬT: upload từng file → detect-token-clones → calculate → load kết quả.
      const outcome = await uploadAndScan(
        files.map((file) => ({ name: file.name, text: file.text, actorType: file.actorType ?? "unknown" })),
        // Không còn phần cấu hình: ngôn ngữ của mỗi file do backend nhận theo tên file.
        "",
        {
          onProgress: (done) => {
            const elapsed = (performance.now() - startedAt) / 1000;
            const rate = done / Math.max(elapsed, 0.05);
            const remaining = Math.max(0, Math.round((total - done) / Math.max(rate, 0.1)));
            setProcessed(done);
            setProgress(Math.round((done / total) * 100));
            setEta(remaining);
          },
          shouldContinue: () => !canceledRef.current,
          assignmentId: assignmentCode.trim() || undefined,
        },
      );
      setOutcomeResults(outcome.results);
      setJobErrors(outcome.jobErrors ?? []);

      if (outcome.canceled) {
        setScanning(false);
        setProgress(0);
        setProcessed(0);
        setEta(null);
        setStep(0);
        try {
          sessionStorage.removeItem(SCAN_FLAG);
        } catch {
          // Bỏ qua.
        }
        setSystemScanning(false);
        toast.info("Đã huỷ đợt quét", "Các file đã chọn vẫn được giữ nguyên.");
        return;
      }

      const failed = outcome.results.filter((r) => (r.status ?? "").toLowerCase() !== "ok" && (r.status ?? "").toLowerCase() !== "success");
      if (failed.length > 0) {
        toast.error(
          `Không xử lý được ${failed.length} file`,
          failed.map((r) => r.fileName ?? "?").slice(0, 5).join(", "),
        );
      }
    } catch (exception) {
      setScanning(false);
      setStep(0);
      try {
        sessionStorage.removeItem("ppa.upload.scanning.v1");
      } catch {
        // Bỏ qua.
      }
      setSystemScanning(false);
      toast.error(
        "Quét thất bại",
        `Không gọi được backend: ${exception instanceof Error ? exception.message : String(exception)}`,
      );
      return;
    }

    setScanning(false);
    setStep(2);
    setEta(0);
    try {
      sessionStorage.removeItem("ppa.upload.scanning.v1");
    } catch {
      // Bỏ qua.
    }
    setSystemScanning(false);
    toast.success(`Đã quét xong ${total} file`, "Đang mở trang kết quả…");
    window.setTimeout(() => navigate("/results"), 900);
  };

  const cancelScan = async () => {
    const ok = await confirm({
      title: "Huỷ đợt quét?",
      description: "Tiến trình hiện tại sẽ dừng lại. Bạn có thể bắt đầu lại từ trang này.",
      confirmLabel: "Huỷ quét",
      cancelLabel: "Tiếp tục quét",
      tone: "danger",
    });
    if (ok) canceledRef.current = true;
  };

  return (
    <div className="mx-auto max-w-3xl space-y-8">
      {/* Header */}
      <div className="border-b border-stone-200/80 pb-6">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-stone-500">PPA / Bài nộp</p>
        <h1 className="mt-2 font-serif text-3xl font-semibold tracking-tight text-stone-900 md:text-4xl">Nạp bài nộp để quét</h1>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-stone-600">
          Có thể nạp nhiều file code, cả thư mục hoặc file zip. Hệ thống tự tách nội dung zip
          thành danh sách file riêng, giữ nguyên đường dẫn để dễ rà soát.
        </p>
      </div>

      {systemScanning && !scanning && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
          <p className="font-semibold">Đang có đợt quét đang xử lý trên hệ thống</p>
          <p className="mt-1 text-xs">
            Backend vẫn đang xử lý đợt quét trước. Kết quả sẽ xuất hiện ở trang Kết quả khi hoàn tất.
            Nếu bạn chắc chắn đợt quét đã kết thúc, hãy xoá trạng thái đang xử lý.
          </p>
          <button
            type="button"
            onClick={() => {
              try {
                sessionStorage.removeItem(SCAN_FLAG);
              } catch {
                // Bỏ qua.
              }
              setSystemScanning(false);
            }}
            className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-semibold text-amber-800 transition hover:bg-amber-100"
          >
            Xoá trạng thái đang xử lý
          </button>
        </div>
      )}

      {/* Steps */}
      <ol className="flex items-center gap-3 rounded-xl border border-stone-200 bg-white p-4 shadow-sm">
        {steps.map((s, i) => (
          <li key={s} className="flex flex-1 items-center gap-2.5">
            <span
              className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border text-xs font-semibold shadow-sm ${
                i < step
                  ? "border-stone-900 bg-stone-900 text-white"
                  : i === step
                    ? "border-stone-900 bg-white text-stone-900"
                    : "border-stone-300 bg-white text-stone-500"
              }`}
            >
              {i < step ? <FaCheck className="h-3 w-3" /> : i + 1}
            </span>
            <span className={`hidden text-[13px] font-medium sm:block ${i === step ? "text-stone-900" : "text-stone-500"}`}>{s}</span>
            {i < steps.length - 1 && <span className="mx-1 h-px flex-1 bg-stone-200" />}
          </li>
        ))}
      </ol>

      <section className="rounded-xl border border-stone-200 bg-white p-6 shadow-sm sm:p-8" style={{ borderRadius: 12 }}>
        {step === 0 && (
          <>
            <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold text-stone-900">Chọn file</h2>
                <p className="mt-1 text-sm text-stone-600">Kéo thả vào ô bên dưới, hoặc nhấn để duyệt từ máy.</p>
              </div>
              <p className="text-xs text-stone-600">.c .cpp .py .java .js .ts .zip · tối đa 100 MB</p>
            </div>
            <div className="mb-5 grid gap-3 sm:grid-cols-2">
              <label className="block">
                <span className="mb-1 block text-xs font-semibold text-stone-600">Tên bài tập</span>
                <input
                  value={assignmentName}
                  onChange={(e) => setAssignmentName(e.target.value)}
                  placeholder="Ví dụ: Bài tập lớn tuần 5"
                  className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2.5 text-sm text-stone-800 shadow-sm focus:border-stone-900 focus:outline-none focus:ring-2 focus:ring-amber-200"
                  style={{ borderRadius: 12 }}
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-xs font-semibold text-stone-600">Mã assignment</span>
                <input
                  value={assignmentCode}
                  onChange={(e) => setAssignmentCode(e.target.value)}
                  placeholder="Bỏ trống để tự sinh"
                  className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2.5 text-sm text-stone-800 shadow-sm focus:border-stone-900 focus:outline-none focus:ring-2 focus:ring-amber-200"
                  style={{ borderRadius: 12 }}
                />
                <span className="mt-1 block text-[11px] text-stone-500">
                  Dùng mã có sẵn để gộp nhiều đợt nộp vào cùng assignment.
                </span>
              </label>
            </div>
            <UploadDropzone files={files} onFilesChange={setFiles} />
            <div className="mt-7 flex items-center justify-between border-t border-stone-100 pt-5">
              <p className="text-xs text-stone-600">{files.length ? `Đã có ${files.length} file sẵn sàng` : "Chưa chọn file nào"}</p>
              <button
                disabled={files.length === 0 || scanning || systemScanning}
                onClick={() => void startScan()}
                data-guide="upload-continue"
                className="inline-flex items-center gap-2 rounded-xl bg-stone-900 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:-translate-y-0.5 hover:bg-stone-800 hover:shadow-md disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:translate-y-0 disabled:hover:shadow-sm"
              >
                Tiếp tục <FaArrowRight className="text-xs" />
              </button>
            </div>
          </>
        )}

        {step >= 1 && (
          <div className="py-10 text-center">
            {scanning ? (
              <>
                <FaSpinner className="mx-auto h-8 w-8 animate-spin text-stone-700" />
                <h2 className="mt-4 text-base font-semibold text-stone-900">Đang quét {files.length} bài nộp</h2>
                <p className="mt-1 text-sm text-stone-600" role="status" aria-live="polite">
                  Đã xử lý {processed}/{files.length} file
                  {eta !== null && eta > 0 ? ` · còn khoảng ${eta}s` : " · đang hoàn tất"}
                </p>
                <div className="mx-auto mt-6 h-2.5 w-full max-w-sm overflow-hidden rounded-full bg-stone-100" style={{ borderRadius: 999 }}>
                  <div className="h-full rounded-full bg-stone-900 transition-all duration-500 ease-out" style={{ width: `${progress}%` }} />
                </div>
                <p className="mt-2 text-sm font-medium text-stone-700">{progress}%</p>

                <div className="mx-auto mt-6 max-w-md text-left">
                  <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-stone-500">
                    Tiến độ từng file
                  </p>
                  <ul className="max-h-52 space-y-1 overflow-auto rounded-xl border border-stone-200 bg-white p-2">
                    {files.map((file, index) => {
                      const done = index < processed;
                      const active = index === processed;
                      return (
                        <li key={file.id} className="flex items-center gap-2 rounded-lg px-2 py-1 text-xs">
                          <span
                            aria-hidden="true"
                            className={`h-2 w-2 shrink-0 rounded-full ${done ? "bg-emerald-500" : active ? "animate-pulse bg-amber-500" : "bg-stone-300"}`}
                          />
                          <span className="min-w-0 flex-1 truncate font-mono text-stone-700" title={file.path ?? file.name}>
                            {file.name}
                          </span>
                          <span
                            className={`shrink-0 font-semibold ${done ? "text-emerald-700" : active ? "text-amber-700" : "text-stone-400"}`}
                          >
                            {done ? "Đã xử lý" : active ? "Đang xử lý" : "Chờ"}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                </div>
                <button
                  type="button"
                  onClick={() => void cancelScan()}
                  data-guide="upload-cancel"
                  className="mt-5 inline-flex items-center gap-2 rounded-xl border border-stone-200 bg-white px-4 py-2 text-sm font-semibold text-stone-700 shadow-sm transition hover:-translate-y-0.5 hover:border-stone-300 hover:bg-stone-50"
                >
                  <FaStop className="text-xs" /> Huỷ quét
                </button>
              </>
            ) : (
              <>
                <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-50 text-emerald-700 shadow-sm ring-1 ring-emerald-200">
                  <FaCheck className="h-5 w-5" />
                </span>
                <h2 className="mt-4 text-base font-semibold text-stone-900">
                  Đã quét xong{assignmentName.trim() ? ` — ${assignmentName.trim()}` : ""}
                </h2>
                <p className="mt-1 text-sm text-stone-600">
                  {outcomeResults.filter((r) => (r.status ?? "").toLowerCase() === "ok" || (r.status ?? "").toLowerCase() === "success").length}
                  /{outcomeResults.length} file thành công
                  {assignmentCode.trim() ? ` · assignment ${assignmentCode.trim()}` : ""}. Đang mở trang kết quả…
                </p>

                {jobErrors.length > 0 && (
                  <div className="mx-auto mt-5 max-w-xl rounded-xl border border-amber-200 bg-amber-50 p-4 text-left text-xs text-amber-800">
                    <p className="font-semibold">Một số bước phân tích bị lỗi</p>
                    <ul className="mt-1 list-disc space-y-0.5 pl-4">
                      {jobErrors.map((err) => (
                        <li key={err}>{err}</li>
                      ))}
                    </ul>
                    <button
                      type="button"
                      onClick={() => reload()}
                      className="mt-2 inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-white px-3 py-1.5 font-semibold text-amber-800 transition hover:bg-amber-100"
                    >
                      Tải lại kết quả
                    </button>
                  </div>
                )}

                {outcomeResults.length > 0 && (
                  <div className="mx-auto mt-6 max-h-[360px] max-w-xl overflow-auto rounded-xl border border-stone-200 text-left">
                    <table className="w-full border-collapse text-xs">
                      <thead>
                        <tr className="sticky top-0 z-10 bg-stone-50 text-left text-stone-600 shadow-[0_1px_0_0_#e7e5e4]">
                          <th className="px-3 py-2">File</th>
                          <th className="px-3 py-2">Trạng thái</th>
                          <th className="px-3 py-2">Ghi chú</th>
                        </tr>
                      </thead>
                      <tbody>
                        {outcomeResults.map((r, index) => {
                          const okStatus = (r.status ?? "").toLowerCase() === "ok" || (r.status ?? "").toLowerCase() === "success";
                          return (
                            <tr key={`${r.fileName ?? index}`} className="border-t border-stone-100 align-top">
                              <td className="max-w-[200px] px-3 py-2 font-mono text-stone-800">
                                <span className="block truncate" title={r.fileName ?? "—"}>{r.fileName ?? "—"}</span>
                              </td>
                              <td className="px-3 py-2">
                                <span className={`rounded-full px-2 py-0.5 font-semibold ${okStatus ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700"}`}>
                                  {okStatus ? "Thành công" : "Thất bại"}
                                </span>
                              </td>
                              <td className="max-w-[260px] px-3 py-2 text-stone-600">
                                <span className="block break-words">{r.message ?? "—"}</span>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
