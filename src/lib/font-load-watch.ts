// 新しい書体の読み込みが終わったときだけ知らせる
//
// 文字幅を測って組む部品（チャートの凡例・改ページの目安）は、Web フォントが届いたら
// 測り直したい。ただし WebKit（デスクトップ版の画面）は、新しい書体が読み込まれなくても、
// スタイルシートが変わるたびに document.fonts の loadingdone を出す。本文のブロックに
// マウスを乗せるだけで <style> が差し替わる（ホバーの塗り）ので、そのたびにノートの全部の
// チャートが描き直され、改ページの目安がノート全体を組み直して測っていた（2026-12-17 実測）。
// そこで、読み込み済みの書体が前より増えたときだけ呼ぶ。

/** 書体 1 つの見分け方（FontFace は作り直されることがあるので、中身で見る） */
function faceKey(face: FontFace): string {
  return [face.family, face.style, face.weight, face.stretch, face.unicodeRange].join("|");
}

function loadedKeys(fonts: FontFaceSet): Set<string> {
  const keys = new Set<string>();
  fonts.forEach((face) => {
    if (face.status === "loaded") keys.add(faceKey(face));
  });
  return keys;
}

/**
 * 読み込み済みの書体が増えたら onLoaded を呼ぶ。document.fonts が無い環境（jsdom）では何もしない。
 * 返り値で購読をやめる
 */
export function onNewFontsLoaded(onLoaded: () => void, fonts: FontFaceSet | undefined = globalThis.document?.fonts): () => void {
  if (!fonts) return () => {};
  const seen = loadedKeys(fonts);
  const check = () => {
    let added = false;
    for (const key of loadedKeys(fonts)) {
      if (seen.has(key)) continue;
      seen.add(key);
      added = true;
    }
    if (added) onLoaded();
  };
  fonts.addEventListener("loadingdone", check);
  return () => fonts.removeEventListener("loadingdone", check);
}
