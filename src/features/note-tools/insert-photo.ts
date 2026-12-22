// 右下の道具の「写真」: 写真を 1 枚選ぶ（iPad では「写真を撮る」も同じ選択肢に出る）→ 素材に保存 →
// 書いている場所に画像ブロックとして入れる

import { insertBlockAtPlace } from "../ink/insert-ink-image";

/** 写真を 1 枚選んでもらう。選ばずに閉じたら null */
export function pickImage(): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/*";
    input.style.display = "none";
    let settled = false;
    const finish = (file: File | null) => {
      if (settled) return;
      settled = true;
      input.remove();
      resolve(file);
    };
    input.addEventListener("change", () => finish(input.files?.[0] ?? null));
    // 選ばずに閉じたとき（対応していない環境では来ない。そのときは次に選んだときまで待つだけ）
    input.addEventListener("cancel", () => finish(null));
    document.body.appendChild(input);
    input.click();
  });
}

/** 保存した写真を、書いている場所（カーソルの行の下。無ければ末尾）に入れる。入れたブロックの id */
export function insertPhotoBlock(editor: any, image: { url: string; name: string }): string | null {
  return insertBlockAtPlace(editor, { type: "image", props: { url: image.url, name: image.name } }, "auto");
}

/**
 * 素材に入れる写真・動画を選んでもらう（複数可。iPad では「写真を撮る・ビデオを撮る」も同じ選択肢に出る）。
 * 選ばずに閉じたら空
 */
export function pickPhotosAndVideos(): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    // image/* のまま置く（iOS はこれで HEIC を JPEG にして渡す。image/heic を書くと HEIC のまま来る）
    input.accept = "image/*,video/*";
    input.multiple = true;
    input.style.display = "none";
    let settled = false;
    const finish = (files: File[]) => {
      if (settled) return;
      settled = true;
      input.remove();
      resolve(files);
    };
    input.addEventListener("change", () => finish(Array.from(input.files ?? [])));
    input.addEventListener("cancel", () => finish([]));
    document.body.appendChild(input);
    input.click();
  });
}
