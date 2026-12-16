import { describe, expect, it } from "vitest";
import {
  LINE_MATCH_THRESHOLD,
  compareWithSource,
  suggestQueryLine,
  tokenize,
} from "./codeMatch";

describe("compareWithSource", () => {
  it("đánh dấu dòng gần như trùng nguồn và tô token dùng chung", () => {
    const code = [
      "int main() {",
      "  for (int i = 0; i < 10; i++) {",
      "    totalSum += computeValue(i);",
      "  }",
      "}",
    ].join("\n");
    const source = "totalSum += computeValue(index) ;";

    const result = compareWithSource(code, source);
    const line = result.localLines[2]!;

    expect(line.content).toBe(true);
    expect(line.coverage).toBeGreaterThanOrEqual(LINE_MATCH_THRESHOLD);
    expect(result.matchedLines).toBe(1);
    expect(result.percent).toBe(100);
    expect(result.totalDistinctive).toBe(2);
    expect(result.matchedDistinctive).toBe(2);
    expect(result.sharedTokens.has("totalsum")).toBe(true);
    expect(result.sharedTokens.has("computevalue")).toBe(true);
  });

  it("bỏ qua dòng chỉ có dấu hoặc từ khóa phổ biến", () => {
    const result = compareWithSource(
      "}\nfor (int i = 0; i < n; i++) {",
      "return 0;",
    );

    expect(result.localLines[0]!.content).toBe(false);
    expect(result.localLines[1]!.content).toBe(false);
    expect(result.contentLines).toBe(0);
    expect(result.percent).toBe(0);
  });

  it("không chia cho 0 khi nguồn rỗng", () => {
    const result = compareWithSource("double interpolateValue = compute(xs);", "");
    expect(result.contentLines).toBe(1);
    expect(result.matchedLines).toBe(0);
    expect(result.percent).toBe(0);
    expect(result.sharedTokens.size).toBe(0);
  });
});

describe("suggestQueryLine", () => {
  it("chọn dòng nhiều token đặc trưng, bỏ qua include/using", () => {
    const code = [
      "#include <iostream>",
      "using namespace std;",
      "int main() {",
      "  double interpolateValue = computeLagrange(xs, ys, x);",
      "}",
    ].join("\n");

    const picked = suggestQueryLine(code);
    expect(picked?.line).toBe(4);
    expect(picked?.text).toContain("interpolateValue");
  });

  it("trả null khi không có dòng nào dùng được", () => {
    expect(suggestQueryLine("   \n{}\n")).toBeNull();
  });
});

describe("tokenize", () => {
  it("tách token và bỏ ký tự đặc biệt", () => {
    expect(tokenize("a += b[i];")).toEqual(["a", "b", "i"]);
  });
});
