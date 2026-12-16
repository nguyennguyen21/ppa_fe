// Kiểu dữ liệu dùng chung cho dữ liệu THẬT đọc từ backend (không còn mock data).

export interface Submission {
  id: string;
  fileName: string;
  studentCode: string;
  studentName: string;
  className: string;
  language: string;
  label: "plagiarism" | "innocent" | "suspicious";
  similarity: number;
  size: string;
  uploadedAt: string;
  status: "done" | "processing" | "pending";
}

export interface PairRelation {
  id: string;
  aId: string;
  bId: string;
  aName: string;
  bName: string;
  aStudent: string;
  bStudent: string;
  similarity: number;
  /** Điểm từng phương pháp (0..100) nếu backend cung cấp. */
  winnowing?: number;
  tfidf?: number;
  structural?: number;
  /** Điểm AST-CC thật (0..100) do job AST trả về; khác với structural (metrics). */
  ast?: number;
  /** Số đoạn trùng do backend báo cáo. */
  matchingSegments?: number;
  severity?: string;
}
