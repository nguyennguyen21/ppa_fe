
import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { FaMoon, FaSun } from "react-icons/fa6";

import SwitchButton from "../Button/SwitchButton";
import HamburgerBar from "./HamburgerBar";

import SettingsMenu from "./SettingsMenu";
import { useTheme } from "../../../hook/theme-context";
import { useBackendData } from "../../../hook/backend-data-context";

interface NavbarProps {
  children: ReactNode;
}

const readOpenState = () => {
  try {
    const saved = localStorage.getItem("codex.sidebar.v1");
    if (saved === "1" || saved === "0") return saved === "1";
  } catch {
    // Bỏ qua nếu localStorage bị chặn.
  }
  return typeof window !== "undefined" && window.matchMedia("(min-width: 1024px)").matches;
};

const Navbar = ({ children }: NavbarProps) => {
  const [isMenuOpen, setIsMenuOpen] = useState(readOpenState);
  const { isDark, toggle } = useTheme();
  const { status, error, assignmentId, assignments, setAssignment, reload } = useBackendData();

  const statusView = {
    connecting: { dot: "bg-amber-500 animate-pulse", label: "Đang kết nối…", tone: "text-stone-600" },
    ready: { dot: "bg-emerald-600", label: "Hệ thống sẵn sàng", tone: "text-stone-600" },
    empty: { dot: "bg-stone-400", label: "Chưa có dữ liệu quét", tone: "text-stone-600" },
    error: { dot: "bg-red-600", label: "Mất kết nối backend", tone: "text-red-700" },
  }[status];

  const setMenuOpen = (value: boolean) => {
    setIsMenuOpen(value);
    try {
      localStorage.setItem("codex.sidebar.v1", value ? "1" : "0");
    } catch {
      // Bỏ qua nếu localStorage bị chặn.
    }
  };

  return (
    <div className="min-h-screen">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-stone-900 focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-white focus:shadow-lg"
      >
        Bỏ qua điều hướng, tới nội dung chính
      </a>

      {/* Top bar */}
      <header className="sticky top-0 z-40 border-b border-stone-200 bg-white dark:border-stone-800 dark:bg-[#151413]">
        <div className="flex h-16 items-center gap-4 px-4 sm:px-6 lg:px-8">
          <SwitchButton
            checked={isMenuOpen}
            onChange={setMenuOpen}
            ariaLabel={isMenuOpen ? "Đóng thanh điều hướng" : "Mở thanh điều hướng"}
          />

          <Link to="/dashboard" className="group flex items-center gap-3">
            <img
              src="/Logo.png"
              alt="PPA"
              className="h-10 w-10 shrink-0 rounded-xl object-contain transition-transform duration-200 group-hover:scale-105"
            />
            <span className="leading-tight">
              <span className="block text-base font-semibold tracking-tight text-stone-900 dark:text-stone-100">PPA</span>
              <span className="hidden text-xs text-stone-500 sm:block">Phân tích mã nguồn bài nộp</span>
            </span>
          </Link>

          <div className="ml-auto flex items-center gap-2">
            {assignments.length > 0 && (
              <label className="hidden items-center gap-1.5 text-xs text-stone-600 lg:flex" title={assignmentId ?? undefined}>
                <span className="sr-only">Đợt quét đang xem</span>
                <select
                  value={assignmentId ?? ""}
                  onChange={(event) => setAssignment(event.target.value)}
                  className="max-w-[190px] rounded-md border border-stone-200 bg-white px-2 py-1 text-xs text-stone-700 transition-colors hover:border-stone-300 focus:border-stone-900 focus:outline-none dark:border-stone-700 dark:bg-stone-900 dark:text-stone-200"
                >
                  {!assignmentId && <option value="">Chọn đợt quét</option>}
                  {assignments.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name ?? `Đợt ${item.id.replace(/^ASSIGNMENT_/, "").slice(-8)}`}
                    </option>
                  ))}
                </select>
              </label>
            )}

            <span className="hidden items-center gap-2 text-xs md:flex" role="status" aria-live="polite" title={error ?? undefined}>
              <span className={`h-1.5 w-1.5 rounded-full ${statusView.dot}`} />
              <span className={statusView.tone}>{statusView.label}</span>
            </span>
            {status === "error" && (
              <button
                type="button"
                onClick={reload}
                className="rounded-md border border-red-200 bg-red-50 px-2 py-1 text-xs font-semibold text-red-700 transition-colors hover:bg-red-100 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300"
              >
                Thử lại
              </button>
            )}
            <button
              type="button"
              onClick={toggle}
              aria-label={isDark ? "Chuyển sang giao diện sáng" : "Chuyển sang giao diện tối"}
              title={isDark ? "Giao diện sáng" : "Giao diện tối"}
              className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-stone-200 bg-white text-stone-600 transition-colors hover:border-stone-300 hover:text-stone-900"
            >
              {isDark ? <FaSun size={13} /> : <FaMoon size={13} />}
            </button>
            <SettingsMenu />
          </div>
        </div>
      </header>

      {isMenuOpen && (
        <button
          type="button"
          aria-label="Đóng thanh điều hướng"
          onClick={() => setMenuOpen(false)}
          className="fixed inset-0 z-20 cursor-default bg-stone-950/50 lg:hidden"
        />
      )}

      <div className="flex">
        <aside
          className={[
            "z-30 shrink-0 overflow-x-hidden overflow-y-auto border-r border-stone-800 bg-stone-900",
            "fixed left-0 top-16 h-[calc(100vh-4rem)] w-[248px] transition-transform duration-300 ease-in-out",
            "lg:sticky lg:top-16 lg:left-auto lg:h-[calc(100vh-4rem)] lg:translate-x-0 lg:transition-[width,padding]",
            isMenuOpen ? "translate-x-0" : "-translate-x-full",
            isMenuOpen ? "lg:w-[232px] lg:p-3" : "lg:w-0 lg:p-0 lg:overflow-hidden",
          ].join(" ")}
          aria-hidden={!isMenuOpen}
        >
          {isMenuOpen && (
            <HamburgerBar
              orientation="vertical"
              showLabels
              width="100%"
              itemSize="44px"
              iconSize={18}
              iconScale={1}
              gap={2}
              background="transparent"
              iconColor="#a8a29e"
              activeColor="#fafaf9"
              activeBackground="#292524"
              hoverBackground="#1c1917"
              borderColor="transparent"
              rounded="10px"
              duration={200}
              shadow={false}
              ariaLabel="Thanh điều hướng chính"
              className="w-full border-none ml-0"
              onNavigate={() => {
                if (window.matchMedia("(max-width: 1023px)").matches) setMenuOpen(false);
              }}
              
            />
          )}
        </aside>

        <main id="main-content" tabIndex={-1} className="min-w-0 flex-1 px-4 py-8 outline-none sm:px-6 lg:px-10">
          <div className="mx-auto max-w-7xl">{children}</div>
        </main>
      </div>
    </div>
  );
};

export default Navbar;
