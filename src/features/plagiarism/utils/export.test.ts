import { describe, expect, it } from "vitest";
import { nowLabel, safeFileName } from "./export";

describe("safeFileName", () => {
  it("bỏ dấu tiếng Việt và ký tự không hợp lệ", () => {
    expect(safeFileName("Báo cáo lớp CTT & KTPM", "xlsx")).toBe("bao-cao-lop-ctt-ktpm.xlsx");
    expect(safeFileName("đồ án cuối kỳ", "pdf")).toBe("do-an-cuoi-ky.pdf");
  });

  it("gộp và cắt dấu gạch nối thừa", () => {
    expect(safeFileName("  a//b\\\\c::d**e??  ", "csv")).toBe("a-b-c-d-e.csv");
  });

  it("dùng tên mặc định khi không còn ký tự nào", () => {
    expect(safeFileName("!!!", "xlsx")).toBe("codex-report.xlsx");
    expect(safeFileName("", "pdf")).toBe("codex-report.pdf");
  });
});

describe("nowLabel", () => {
  it("trả về nhãn thời gian không rỗng", () => {
    const label = nowLabel();

    expect(typeof label).toBe("string");
    expect(label.trim().length).toBeGreaterThan(0);
  });
});
