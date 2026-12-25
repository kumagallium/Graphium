// 動画のコマを画面の中（<video> と canvas）で取り出す。外の道具は使わない
import { analyzeFrame, findGutter, PageScanner, toGray, type ScanEvent } from "./page-scan";
import type { PhotoRotation } from "./types";

/** 取り出したコマ。full は元の大きさ、thumbUrl は一覧用の小さい版 */
export type CapturedFrame = { full: Blob; thumbUrl: string; width: number; height: number };

const SCAN_STEP_SECONDS = 0.2;
const SCAN_EDGE = 960;
const THUMB_EDGE = 960;
const JPEG_QUALITY = 0.92;

const abortError = () => new DOMException("aborted", "AbortError");

function once(video: HTMLVideoElement, event: string, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const done = (run: () => void) => () => {
      video.removeEventListener(event, ok);
      video.removeEventListener("error", ng);
      signal?.removeEventListener("abort", stop);
      run();
    };
    const ok = done(resolve);
    const ng = done(() => reject(new Error(video.error?.message || "video error")));
    const stop = done(() => reject(abortError()));
    if (signal?.aborted) return reject(abortError());
    video.addEventListener(event, ok);
    video.addEventListener("error", ng);
    signal?.addEventListener("abort", stop);
  });
}

async function openVideo(url: string, signal?: AbortSignal): Promise<HTMLVideoElement> {
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  const ready = once(video, "loadeddata", signal);
  video.src = url;
  video.load();
  await ready;
  return video;
}

function closeVideo(video: HTMLVideoElement) {
  video.removeAttribute("src");
  video.load();
}

async function seek(video: HTMLVideoElement, time: number, signal?: AbortSignal) {
  if (Math.abs(video.currentTime - time) < 1e-6 && video.readyState >= 2) return;
  const done = once(video, "seeked", signal);
  video.currentTime = time;
  await done;
}

function makeCanvas(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  const ctx = canvas.getContext("2d", { willReadFrequently: width * height <= SCAN_EDGE * SCAN_EDGE });
  if (!ctx) throw new Error("canvas unavailable");
  ctx.imageSmoothingQuality = "high";
  return { canvas, ctx };
}

function toJpeg(canvas: HTMLCanvasElement, quality = JPEG_QUALITY): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("toBlob failed"))), "image/jpeg", quality),
  );
}

/** いま動画に出ているコマを、元の大きさで写真にする */
export async function captureFrame(video: HTMLVideoElement): Promise<CapturedFrame> {
  const width = video.videoWidth;
  const height = video.videoHeight;
  if (!width || !height) throw new Error("video not ready");
  const big = makeCanvas(width, height);
  big.ctx.drawImage(video, 0, 0, width, height);
  const f = Math.min(1, THUMB_EDGE / Math.max(width, height));
  const small = makeCanvas(width * f, height * f);
  small.ctx.drawImage(big.canvas, 0, 0, small.canvas.width, small.canvas.height);
  const full = await toJpeg(big.canvas);
  const thumbUrl = URL.createObjectURL(await toJpeg(small.canvas, 0.8));
  // 4K のコマは 1 枚 33 MB あるので、使い終わったらすぐ手放す
  big.canvas.width = big.canvas.height = 0;
  return { full, thumbUrl, width, height };
}

export type ScanHandlers = {
  signal: AbortSignal;
  onProgress: (ratio: number) => void;
  onEvent: (event: ScanEvent, frame: CapturedFrame) => void;
};

/** 早送りの速さ */
const SCAN_RATES = [1, 2, 4, 8];
/** 2 倍までは、どのブラウザもコマを飛ばさない（WebKit は 2 倍を超えると約 1 秒おきになる） */
const FIRST_RATE = 1;
/** 続けてこれだけ間に合ったら、1 段速くしてみる */
const FRAMES_BEFORE_FASTER = 15;
/** コマの間がこれより空いたら、空いた所の前まで戻って速さを下げる（短く開いたページを落とさない） */
const MAX_GAP_SECONDS = 0.35;
/** 頭出しの速さを測るコマ数と、早送りに切り替える 1 コマあたりの時間 */
const SEEK_TRIAL_FRAMES = 10;
const SLOW_SEEK_MS = 80;
/** この間コマが来なければ、再生では拾えないとみなして頭出しに切り替える（窓が隠れているときなど） */
const STALL_MS = 3000;

/**
 * 早送りしながら、およそ SCAN_STEP_SECONDS ごとに visit を呼ぶ。
 * 4K の動画は 1 コマの頭出しに何十コマも解き直すので、端から再生するほうがずっと速い。
 * 最後まで行けば true、コマが来なくなったら false（続きの時刻は visit が覚えている）
 */
function playThrough(video: HTMLVideoElement, signal: AbortSignal, visit: (time: number) => void): Promise<boolean> {
  return new Promise((resolve, reject) => {
    let rate = FIRST_RATE;
    let fastest = SCAN_RATES.length - 1;
    let kept = 0;
    let last = -Infinity;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (run: () => void) => {
      clearTimeout(timer);
      video.removeEventListener("ended", onEnd);
      signal.removeEventListener("abort", onAbort);
      video.pause();
      run();
    };
    const onEnd = () => finish(() => resolve(true));
    const onAbort = () => finish(() => reject(abortError()));
    const watch = () => {
      clearTimeout(timer);
      timer = setTimeout(() => finish(() => resolve(false)), STALL_MS);
    };
    const onFrame = (_now: number, meta: VideoFrameCallbackMetadata) => {
      if (signal.aborted || video.ended) return;
      watch();
      const gap = meta.mediaTime - last;
      if (gap >= SCAN_STEP_SECONDS - 0.01) {
        if (gap > MAX_GAP_SECONDS && Number.isFinite(gap) && rate > 0) {
          fastest = --rate;
          kept = 0;
          video.playbackRate = SCAN_RATES[rate];
          video.currentTime = last;
          video.requestVideoFrameCallback(onFrame);
          return;
        }
        if (++kept >= FRAMES_BEFORE_FASTER && rate < fastest) {
          video.playbackRate = SCAN_RATES[++rate];
          kept = 0;
        }
        last = meta.mediaTime;
        try {
          visit(meta.mediaTime);
        } catch (err) {
          return finish(() => reject(err));
        }
      }
      video.requestVideoFrameCallback(onFrame);
    };
    video.addEventListener("ended", onEnd);
    signal.addEventListener("abort", onAbort);
    video.requestVideoFrameCallback(onFrame);
    video.playbackRate = SCAN_RATES[rate];
    watch();
    video.play().catch(() => finish(() => (signal.aborted ? reject(abortError()) : resolve(false))));
  });
}

/** 動画を端から見て、めくったページを拾う。signal で止めると、それまでに見つけた分を残して終わる */
export async function scanPages(url: string, { signal, onProgress, onEvent }: ScanHandlers): Promise<void> {
  const video = await openVideo(url, signal);
  // 再生を止めずに写真を撮れるよう、撮影には別の動画を使う
  let camera: HTMLVideoElement | null = null;
  try {
    const { duration, videoWidth, videoHeight } = video;
    if (!Number.isFinite(duration) || !videoWidth) throw new Error("video not readable");
    camera = await openVideo(url, signal);
    const shooter = camera;
    const f = Math.min(1, SCAN_EDGE / Math.max(videoWidth, videoHeight));
    const { canvas, ctx } = makeCanvas(videoWidth * f, videoHeight * f);
    const scanner = new PageScanner();
    let shots: Promise<void> = Promise.resolve();
    let shotError: unknown = null;
    const shoot = (events: ScanEvent[]) => {
      for (const event of events) {
        shots = shots.then(async () => {
          await seek(shooter, event.time);
          onEvent(event, await captureFrame(shooter));
        }).catch((err) => { shotError ??= err; });
      }
    };
    let next = 0;
    const visit = (time: number) => {
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
      shoot(scanner.push(analyzeFrame(data, canvas.width, canvas.height, time)));
      next = time + SCAN_STEP_SECONDS;
      onProgress(Math.min(1, time / duration));
    };
    try {
      // 小さい動画は頭出しのほうが、4K のように重い動画は早送りのほうが速い。最初の数コマで測って選ぶ
      let canPlay = typeof video.requestVideoFrameCallback === "function";
      let spent = 0;
      for (let n = 1; next < duration; n++) {
        const started = performance.now();
        await seek(video, next, signal);
        spent += performance.now() - started;
        visit(next);
        if (canPlay && n === SEEK_TRIAL_FRAMES && spent / n > SLOW_SEEK_MS) {
          canPlay = false;
          if (await playThrough(video, signal, visit)) break;
        }
      }
    } catch (err) {
      if (!signal.aborted) throw err;
    } finally {
      // 途中で止めても、撮りかけの写真は待つ
      shoot(scanner.finish());
      await shots;
    }
    if (shotError) throw shotError;
    onProgress(1);
  } finally {
    closeVideo(video);
    if (camera) closeVideo(camera);
  }
}

async function drawRotated(source: Blob, rotation: PhotoRotation): Promise<HTMLCanvasElement> {
  const bitmap = await createImageBitmap(source);
  const sideways = rotation === 90 || rotation === 270;
  const { canvas, ctx } = makeCanvas(
    sideways ? bitmap.height : bitmap.width,
    sideways ? bitmap.width : bitmap.height,
  );
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate((rotation * Math.PI) / 180);
  ctx.drawImage(bitmap, -bitmap.width / 2, -bitmap.height / 2);
  bitmap.close();
  return canvas;
}

/** 小さい版から綴じ目を探す */
export async function gutterOf(thumbUrl: string, rotation: PhotoRotation) {
  const canvas = await drawRotated(await (await fetch(thumbUrl)).blob(), rotation);
  const { width, height } = canvas;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  return findGutter(toGray(ctx.getImageData(0, 0, width, height).data), width, height);
}

/** 書き出す写真（1 枚、または左右の 2 枚） */
export async function renderPhoto(
  source: Blob,
  rotation: PhotoRotation,
  gutter: { left: number; right: number } | null,
): Promise<Blob[]> {
  if (rotation === 0 && !gutter) return [source];
  const canvas = await drawRotated(source, rotation);
  if (!gutter) return [await toJpeg(canvas)];
  // 綴じ目の近くの文字が切れないよう、左右とも少し重ねる
  const overlap = canvas.width * 0.0125;
  const cut = async (from: number, to: number) => {
    const x = Math.max(0, Math.round(from));
    const w = Math.min(canvas.width, Math.round(to)) - x;
    const part = makeCanvas(w, canvas.height);
    part.ctx.drawImage(canvas, x, 0, w, canvas.height, 0, 0, w, canvas.height);
    return toJpeg(part.canvas);
  };
  const pages = [
    await cut(0, gutter.right * canvas.width + overlap),
    await cut(gutter.left * canvas.width - overlap, canvas.width),
  ];
  canvas.width = canvas.height = 0;
  return pages;
}
