// 素材の詳細の見出しに添える、短い種類の名前（"PDF" "XLSX" など）
//
// MIME 型の名前（application/vnd.openxmlformats-…）は長く、利用者には読めないので出さない。

const MIME_LABELS: Record<string, string> = {
  "application/pdf": "PDF",
  "application/msword": "DOC",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "DOCX",
  "application/vnd.ms-excel": "XLS",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "XLSX",
  "application/vnd.ms-powerpoint": "PPT",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "PPTX",
  "application/json": "JSON",
  "text/csv": "CSV",
  "text/tab-separated-values": "TSV",
  "text/plain": "TXT",
  "text/markdown": "MD",
  "text/html": "HTML",
  "image/jpeg": "JPG",
  "image/svg+xml": "SVG",
  "audio/mpeg": "MP3",
  "video/quicktime": "MOV",
};

/** MIME 型の表 → 名前の拡張子 → MIME 型の後ろ側（短いものだけ）の順。分からなければ "" */
export function materialKindLabel(entry: { name?: string; mimeType?: string }): string {
  const mime = (entry.mimeType ?? "").toLowerCase().split(";")[0].trim();
  if (MIME_LABELS[mime]) return MIME_LABELS[mime];
  const extension = /\.([A-Za-z][A-Za-z0-9]{0,5})$/.exec(entry.name ?? "")?.[1];
  if (extension) return extension.toUpperCase();
  const subtype = mime.split("/")[1] ?? "";
  return /^[a-z0-9]{1,5}$/.test(subtype) ? subtype.toUpperCase() : "";
}
