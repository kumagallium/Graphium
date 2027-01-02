// データファイルのテキスト読み取り
//
// 装置の出力は UTF-8 とは限らない（国内の測定器は Shift_JIS が今も多い）。
// UTF-8 として厳密にデコードして失敗したら Shift_JIS で読み直す。ここで諦めると
// 見出しが文字化けした表がそのままノートに残ってしまう。

/**
 * UTF-8 でないバイト列が、欧米の装置の windows-1252（°C・µm・cm²）に見えるか。
 * 日本語の Shift_JIS 文書ではふつう 2 バイト目も高位（0x80 以上）になり、高位のバイトが
 * 隣り合う。cp1252 の記号は ASCII の間に 1 つずつ現れ、どれも 0xA0 以上
 */
function looksLikeWindows1252(bytes: Uint8Array): boolean {
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] < 0x80) continue;
    if (bytes[i] < 0xa0 || bytes[i + 1] >= 0x80) return false;
  }
  return true;
}

/** BOM 付きの UTF-16 → UTF-8 → windows-1252 か Shift_JIS の順でデコードする */
export async function readDataFileText(file: Blob): Promise<string> {
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  // Excel の「Unicode テキスト」などは UTF-16。BOM はデコーダが落とす
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(buffer);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(buffer);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buffer);
  } catch {
    if (looksLikeWindows1252(bytes)) return new TextDecoder("windows-1252").decode(buffer);
    // fatal: false なので、Shift_JIS として読めない部分は置換文字になる（例外は出ない）
    return new TextDecoder("shift_jis").decode(buffer);
  }
}
