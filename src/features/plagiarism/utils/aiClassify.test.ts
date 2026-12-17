import { describe, expect, it } from "vitest";
import {
  AI_THRESHOLD,
  METRIC_GROUPS,
  UNCERTAIN_LOW,
  analyzeCode,
  analyzeLine,
  classifyProbability,
  detectLanguage,
  formatMetric,
} from "./aiClassify";

describe("detectLanguage", () => {
  it("nhận diện các ngôn ngữ được hỗ trợ", () => {
    expect(detectLanguage("#include <iostream>\nint main() { std::cout << 1; }")).toBe("cpp");
    expect(detectLanguage('#include <stdio.h>\nint main() { printf("hi"); }')).toBe("c");
    expect(detectLanguage("public class Main { public static void main(String[] a) {} }")).toBe("java");
    expect(detectLanguage("def solve(n):\n    return n")).toBe("python");
    expect(detectLanguage("interface Foo { bar: string }")).toBe("typescript");
    expect(detectLanguage("const add = (a, b) => a + b;")).toBe("javascript");
  });

  it("trả unknown khi rỗng hoặc không đủ dấu hiệu", () => {
    expect(detectLanguage("")).toBe("unknown");
    expect(detectLanguage("   \n\t")).toBe("unknown");
    expect(detectLanguage("hello world")).toBe("unknown");
  });
});

describe("analyzeCode", () => {
  it("không chấm điểm khi không có mã nguồn", () => {
    const result = analyzeCode("  \n\n  ");

    expect(result.language).toBe("unknown");
    expect(result.codeLineCount).toBe(0);
    expect(result.verdict).toBe("unclear");
    expect(result.aiProbability).toBe(0.5);
    expect(result.humanProbability).toBe(0.5);
    expect(result.confidence).toBe(0);
    expect(result.signals).toHaveLength(0);
    expect(result.notes.length).toBeGreaterThan(0);
  });

  it("trả đủ chỉ số và xác suất hợp lệ với mã thật", () => {
    const result = analyzeCode(
      ["def add(a, b):", "    return a + b", "", "print(add(1, 2))"].join("\n"),
    );

    expect(result.language).toBe("python");
    expect(result.codeLineCount).toBeGreaterThan(0);

    for (const group of METRIC_GROUPS) {
      for (const item of group.items) {
        expect(Number.isFinite(result.metrics[item.key])).toBe(true);
      }
    }

    for (const value of [result.aiProbability, result.humanProbability, result.confidence]) {
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThanOrEqual(1);
    }
    expect(["ai", "human", "unclear"]).toContain(result.verdict);
  });
});

describe("classifyProbability", () => {
  it("dùng ngưỡng chung 0.50 / 0.40 giống backend", () => {
    expect(AI_THRESHOLD).toBe(0.5);
    expect(UNCERTAIN_LOW).toBe(0.4);

    expect(classifyProbability(0.8)).toBe("ai");
    expect(classifyProbability(0.5)).toBe("ai");
    expect(classifyProbability(0.45)).toBe("unclear");
    expect(classifyProbability(0.4)).toBe("unclear");
    expect(classifyProbability(0.2)).toBe("human");
    expect(classifyProbability(Number.NaN)).toBe("unclear");
  });
});

describe("formatMetric", () => {
  it("định dạng phần trăm, số thập phân và số nguyên", () => {
    expect(formatMetric(0.826, "percent")).toBe("83%");
    expect(formatMetric(1.25, "decimal")).toBe("1.3");
    expect(formatMetric(3.6, "int")).toBe("4");
  });

  it("trả dấu gạch ngang cho giá trị không hữu hạn", () => {
    expect(formatMetric(Number.NaN, "percent")).toBe("—");
    expect(formatMetric(Number.POSITIVE_INFINITY, "int")).toBe("—");
  });
});

describe("analyzeLine", () => {
  it("dòng trống không mang tín hiệu", () => {
    const insight = analyzeLine("   ", "python", 7);

    expect(insight.line).toBe(7);
    expect(insight.tone).toBe("neutral");
    expect(insight.signals).toHaveLength(0);
  });

  it("dòng mã thật trả về tín hiệu có trọng số", () => {
    const insight = analyzeLine("return a + b", "python", 2);

    expect(insight.line).toBe(2);
    expect(["ai", "human", "neutral"]).toContain(insight.tone);
    expect(insight.summary.length).toBeGreaterThan(0);
  });
});
