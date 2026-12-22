// PDF を指す URL（arXiv の /pdf/… など）の扱い。
//
// Web ページとして読む口（/wiki/fetch-url・/prov/ingest-url）は、相手が PDF だと
// code: PDF_URL_CODE で断る。呼び出し側はそのとき fetchPdfUrl で中身を取り、PDF の素材と同じ道へ流す。

import { aiErrorFromResponse } from "./ai-error";
import { apiBase } from "./platform";

/** 「この URL は PDF」の印（サーバーの url-fetcher.ts と同じ値） */
export const PDF_URL_CODE = "PDF_URL";

export function isPdfUrlError(err: unknown): boolean {
  return (err as { code?: unknown } | null)?.code === PDF_URL_CODE;
}

/** PDF の中身を取る。別オリジンの PDF は直接読めないので、必ず pdf-proxy を通す */
export async function fetchPdfUrl(url: string, signal?: AbortSignal): Promise<{ blob: Blob; fileName: string }> {
  const res = await fetch(`${apiBase()}/url/pdf-proxy?url=${encodeURIComponent(url)}`, ...(signal ? [{ signal }] : []));
  if (!res.ok) throw await aiErrorFromResponse(res, `PDF fetch failed (${res.status})`);
  return { blob: await res.blob(), fileName: pdfFileName(url) };
}

/** 題が PDF の中に無いときに使う名前 */
function pdfFileName(url: string): string {
  try {
    const u = new URL(url);
    const last = u.pathname.split("/").filter(Boolean).pop();
    return last ? decodeURIComponent(last) : u.hostname;
  } catch {
    return url;
  }
}
