import { describe, expect, it } from "vitest";
import type { ActorResponseDto, SimilarityCalculationResponseDto } from "../../lib/api";
import { buildPagesData, languageFromFileName } from "./backend-data-context";

const actor = (codeId: number, actorCode: string): ActorResponseDto => ({
  actorId: codeId,
  actorCode,
  actorType: "human",
  description: null,
  isActive: true,
  codeId,
  createdAt: null,
  updatedAt: null,
});

const snapshot = (
  pairs: SimilarityCalculationResponseDto["pairs"],
): SimilarityCalculationResponseDto => ({
  success: true,
  message: "",
  assignmentId: "ASSIGNMENT_TEST",
  totalComparisons: pairs.length,
  plagiarismDetected: pairs.filter((p) => (p.overallSimilarity ?? 0) >= 0.75).length,
  pairs,
  executedAt: "2026-01-01T00:00:00Z",
});

const actors: ActorResponseDto[] = [
  actor(1, "SV01"),
  actor(2, "SV02"),
  actor(3, "SV03"),
  actor(4, "SV04"),
  actor(5, "SV05"),
];

const catalog = {
  "1": { fileName: "sv01.py", studentName: "An", sizeKB: 2, uploadedAt: "2026-01-01T00:00:00Z" },
  "2": { fileName: "sv02.py", studentName: "Bình", sizeKB: 3 },
  "3": { fileName: "sv03.py", studentName: "Cường" },
  "4": { fileName: "sv04.java", studentName: "Dũng" },
  "5": { fileName: "sv05.cpp", studentName: "Em" },
};

describe("languageFromFileName", () => {
  it("map phần mở rộng sang nhãn hiển thị", () => {
    expect(languageFromFileName("Main.java")).toBe("Java");
    expect(languageFromFileName("solve.PY")).toBe("Python");
    expect(languageFromFileName("x.cpp")).toBe("C++");
    expect(languageFromFileName("notes.txt")).toBe("");
  });
});

describe("buildPagesData", () => {
  it("map cặp tương đồng, điểm từng phương pháp và loại cặp trùng lặp", () => {
    const data = buildPagesData(
      snapshot([
        {
          snippetId1: 1,
          snippetId2: 2,
          studentName1: "An",
          studentName2: "Bình",
          overallSimilarity: 0.82,
          winnowingSimilarity: 0.8,
          tfidfSimilarity: 0.9,
          structuralSimilarity: 0.7,
          matchingSegmentsCount: 4,
          severity: "HIGH",
        },
        // Cặp đảo chiều phải bị bỏ qua để không nhân đôi bằng chứng.
        {
          snippetId1: 2,
          snippetId2: 1,
          studentName1: "Bình",
          studentName2: "An",
          overallSimilarity: 0.9,
          severity: "CRITICAL",
        },
        {
          snippetId1: 2,
          snippetId2: 3,
          studentName1: null,
          studentName2: "Cường",
          overallSimilarity: 0.65,
          severity: "MEDIUM",
        },
        {
          snippetId1: 3,
          snippetId2: 4,
          studentName1: "Cường",
          studentName2: "Dũng",
          overallSimilarity: 0.2,
          severity: "NONE",
        },
      ]),
      actors,
      catalog,
      [5],
    );

    expect(data.pairRelations).toHaveLength(3);
    expect(data.pairRelations.map((pair) => pair.similarity)).toEqual([82, 65, 20]);
    expect(data.pairRelations[0]).toMatchObject({
      id: "1-2",
      aId: "1",
      bId: "2",
      aName: "sv01.py",
      bName: "sv02.py",
      aStudent: "An",
      bStudent: "Bình",
      winnowing: 80,
      tfidf: 90,
      structural: 70,
      matchingSegments: 4,
      severity: "HIGH",
    });
  });

  it("gộp bài nộp, giữ bài nộp đơn và tính mức theo severity backend", () => {
    const data = buildPagesData(
      snapshot([
        {
          snippetId1: 1,
          snippetId2: 2,
          studentName1: "An",
          studentName2: "Bình",
          overallSimilarity: 0.82,
          severity: "HIGH",
        },
        {
          snippetId1: 2,
          snippetId2: 3,
          studentName1: null,
          studentName2: "Cường",
          overallSimilarity: 0.65,
          severity: "MEDIUM",
        },
        {
          snippetId1: 3,
          snippetId2: 4,
          studentName1: "Cường",
          studentName2: "Dũng",
          overallSimilarity: 0.2,
          severity: "NONE",
        },
      ]),
      actors,
      catalog,
      [5],
    );

    const byId = new Map(data.submissions.map((submission) => [submission.id, submission]));

    expect(byId.size).toBe(5);
    expect(byId.get("1")).toMatchObject({
      fileName: "sv01.py",
      studentCode: "SV01",
      studentName: "An",
      language: "Python",
      label: "plagiarism",
      similarity: 82,
    });
    expect(byId.get("2")?.label).toBe("plagiarism");
    expect(byId.get("3")).toMatchObject({ label: "suspicious", similarity: 65 });
    expect(byId.get("4")).toMatchObject({ label: "innocent", similarity: 20 });
    expect(byId.get("5")).toMatchObject({ similarity: 0, label: "innocent", studentName: "Em" });

    expect(data.studentCount).toBe(5);
    // Chỉ cặp >= 60% mới gom cụm: 1-2 và 2-3 liên thông thành cụm 3 bài.
    expect(data.clusters).toHaveLength(1);
    expect(data.clusters[0]?.count).toBe(3);
  });

  it("dùng ngưỡng 75/60 khi backend không trả severity", () => {
    const data = buildPagesData(
      snapshot([
        {
          snippetId1: 1,
          snippetId2: 2,
          studentName1: "An",
          studentName2: "Bình",
          overallSimilarity: 0.8,
        },
        {
          snippetId1: 2,
          snippetId2: 3,
          studentName1: "Bình",
          studentName2: "Cường",
          overallSimilarity: 0.62,
        },
      ]),
      actors,
      catalog,
    );

    const byId = new Map(data.submissions.map((submission) => [submission.id, submission]));

    expect(byId.get("1")?.label).toBe("plagiarism");
    expect(byId.get("2")?.label).toBe("plagiarism");
    expect(byId.get("3")?.label).toBe("suspicious");
  });

  it("tôn trọng severity NONE do backend trả về dù điểm cao", () => {
    const data = buildPagesData(
      snapshot([
        {
          snippetId1: 1,
          snippetId2: 2,
          studentName1: "An",
          studentName2: "Bình",
          overallSimilarity: 0.9,
          severity: "NONE",
        },
      ]),
      actors,
      catalog,
    );

    const byId = new Map(data.submissions.map((submission) => [submission.id, submission]));

    expect(byId.get("1")?.label).toBe("innocent");
    expect(byId.get("2")?.label).toBe("innocent");
  });

  it("lấy tên file và tên sinh viên từ actor.description khi catalog trống", () => {
    const described: ActorResponseDto[] = [
      { ...actor(10, "ACTOR_X"), description: "Lan - Author of BaiTap.java" },
      { ...actor(11, "ACTOR_Y"), description: "Minh - Author of BaiTap2.java" },
    ];
    const data = buildPagesData(
      snapshot([
        {
          snippetId1: 10,
          snippetId2: 11,
          studentName1: null,
          studentName2: null,
          overallSimilarity: 0.5,
          severity: "LOW",
        },
      ]),
      described,
      {},
    );

    const byId = new Map(data.submissions.map((submission) => [submission.id, submission]));
    expect(byId.get("10")).toMatchObject({
      fileName: "BaiTap.java",
      studentName: "Lan",
      language: "Java",
    });
    expect(byId.get("11")).toMatchObject({
      fileName: "BaiTap2.java",
      studentName: "Minh",
      language: "Java",
    });
    expect(data.pairRelations[0]).toMatchObject({
      aName: "BaiTap.java",
      bName: "BaiTap2.java",
      aStudent: "Lan",
      bStudent: "Minh",
    });
  });

  it("bỏ qua mã bài nộp không hợp lệ và chịu được danh sách rỗng", () => {
    const data = buildPagesData(snapshot([]), [], {}, [0, -1, Number.NaN]);

    expect(data.submissions).toHaveLength(0);
    expect(data.pairRelations).toHaveLength(0);
    expect(data.clusters).toHaveLength(0);
    expect(data.studentCount).toBe(0);
  });

  it("ưu tiên tên file, tên sinh viên và severity từ SSE tiến trình", () => {
    const data = buildPagesData(
      snapshot([
        {
          snippetId1: 1,
          snippetId2: 2,
          studentName1: null,
          studentName2: null,
          overallSimilarity: 0.5,
          severity: "LOW",
        },
      ]),
      [],
      {},
      [],
      [
        {
          codeId: 1,
          fileName: "ThucTe1.java",
          studentName: "Lan",
          status: "processed",
          algorithmName: null,
          similarity: 0.55,
          severity: "MEDIUM",
        },
        {
          codeId: 2,
          fileName: "ThucTe2.java",
          studentName: "Minh",
          status: "processed",
          algorithmName: null,
          similarity: 0.55,
          severity: "CRITICAL",
        },
        {
          codeId: 3,
          fileName: "ChiMot.java",
          studentName: "Hoa",
          status: "processed",
          algorithmName: null,
          similarity: 0.1,
          severity: "NONE",
        },
      ],
    );

    const byId = new Map(data.submissions.map((submission) => [submission.id, submission]));
    expect(byId.get("1")).toMatchObject({
      fileName: "ThucTe1.java",
      studentName: "Lan",
      language: "Java",
    });
    expect(byId.get("2")).toMatchObject({
      fileName: "ThucTe2.java",
      studentName: "Minh",
      language: "Java",
    });
    // Snippet chưa có cặp tương đồng vẫn xuất hiện nhờ ảnh chụp tiến trình.
    expect(byId.get("3")).toMatchObject({
      fileName: "ChiMot.java",
      studentName: "Hoa",
      language: "Java",
    });
    expect(data.pairRelations[0]).toMatchObject({
      aName: "ThucTe1.java",
      bName: "ThucTe2.java",
      aStudent: "Lan",
      bStudent: "Minh",
    });
  });
});
