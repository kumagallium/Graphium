// 動画のコマを画面の中（<video> と canvas）で取り出す。外の道具は使わない
import { walkFrames } from "./frame-walk";
import { analyzeFrame, findGutter, PageScanner, sameScene, toGray, type ScanEvent, type ScanFrame } from "./page-scan";
import type { PhotoRotation } from "./types";

/** 取り出したコマ。full は元の大きさ、thumbUrl は一覧用の小さい版 */
export type CapturedFrame = { full: Blob; thumbUrl: string; width: number; height: number };

const SCAN_STEP_SECONDS = 0.2;
const SCAN_EDGE = 960;
const THUMB_EDGE = 960;
const JPEG_QUALITY = 0.92;
/** 動画の合図（頭出しが終わった、など）をこれだけ待っても来なければ、開き直す */
const EVENT_TIMEOUT_MS = 10_000;
/** 開き直して試す回数の上限 */
const ATTEMPTS = 3;

const abortError = () => new DOMException("aborted", "AbortError");

/** 合図を 1 回待つ。負荷が高いと WebKit は合図を出さないまま止まることがあるので、待つ時間に上限を付ける */
function once(video: HTMLVideoElement, event: string, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const done = (run: () => void) => () => {
      clearTimeout(timer);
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
    timer = setTimeout(done(() => reject(new Error(`video did not respond: ${event}`))), EVENT_TIMEOUT_MS);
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
  try {
    await ready;
    // 開いた直後に 1 度描いておく。WebKit では、描かずに頭出しすると、絵が出ないままになる動画がある
    hasPicture(video);
  } catch (err) {
    closeVideo(video);
    throw err;
  }
  return video;
}

function closeVideo(video: HTMLVideoElement) {
  video.removeAttribute("src");
  video.load();
}

async function seekOnce(video: HTMLVideoElement, time: number, signal?: AbortSignal) {
  if (Math.abs(video.currentTime - time) < 1e-6 && video.readyState >= 2) return;
  const done = once(video, "seeked", signal);
  video.currentTime = time;
  await done;
}

let probe: CanvasRenderingContext2D | null = null;
/** 動画が絵を出しているか。絵が無いと drawImage は何も描かず、透明のまま残る（黒い場面なら不透明になる） */
function hasPicture(video: HTMLVideoElement): boolean {
  probe ??= makeCanvas(1, 1).ctx;
  probe.clearRect(0, 0, 1, 1);
  probe.drawImage(video, 0, 0, 1, 1);
  return probe.getImageData(0, 0, 1, 1).data[3] > 0;
}

/** 絵が出ないときに、ずらしてみる幅（秒） */
const NUDGES = [0.1, 0.3, 0.6];

/**
 * 頭出しして、絵が出たことまで確かめる。
 * WebKit は、絵を出さないまま頭出しの「成功」を返すことがある。待っても、同じ所を行き来しても出ないが、
 * まだ見ていない所へ動かすと出るので、ずらしてから戻す。
 * 最初のコマが 0 秒より少し後ろにある動画では、0 秒には絵が無い。戻しても出なければ、ずらした所の絵を使う
 */
async function seek(video: HTMLVideoElement, time: number, signal?: AbortSignal) {
  await seekOnce(video, time, signal);
  if (hasPicture(video)) return;
  for (const nudge of NUDGES) {
    const near = time < 1 ? time + nudge : time - nudge;
    await seekOnce(video, near, signal);
    if (!hasPicture(video)) continue;
    await seekOnce(video, time, signal);
    if (hasPicture(video)) return;
    await seekOnce(video, near, signal);
    if (hasPicture(video)) return;
  }
  throw new Error("video shows no picture");
}

/** 失敗したら（2 回目からは again = true で）試し直す。止められたときは試し直さない */
async function retry<T>(run: (again: boolean) => Promise<T>, signal?: AbortSignal): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await run(attempt > 1);
    } catch (err) {
      if (signal?.aborted || attempt >= ATTEMPTS) throw err;
    }
  }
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
  if (!width || !height || !hasPicture(video)) throw new Error("video not ready");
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

/**
 * 動画を端から SCAN_STEP_SECONDS ごとに頭出しして、めくったページを拾う。
 * 早送り再生は使わない（窓が隠れるとコマが飛ぶ。4K で測っても頭出しと速さは変わらなかった）。
 * signal で止めると、それまでに見つけた分を残して終わる
 */
export async function scanPages(url: string, { signal, onProgress, onEvent }: ScanHandlers): Promise<void> {
  let video = await openVideo(url, signal);
  // 走査を止めずに写真を撮れるよう、撮影には別の動画を使う
  let camera: HTMLVideoElement | null = null;
  try {
    const { duration, videoWidth, videoHeight } = video;
    if (!Number.isFinite(duration) || !videoWidth) throw new Error("video not readable");
    camera = await openVideo(url, signal);
    const f = Math.min(1, SCAN_EDGE / Math.max(videoWidth, videoHeight));
    const { canvas, ctx } = makeCanvas(videoWidth * f, videoHeight * f);
    const pixelsOf = (source: HTMLVideoElement) => {
      ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
      return ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    };
    const scanner = new PageScanner();
    // 画面の録画のように同じ絵が続く動画では、同じ画素が何度も来る。解析は 1 回で済ませる
    let analyzed: { pixels: Uint8ClampedArray; frame: ScanFrame } | null = null;
    let shots: Promise<void> = Promise.resolve();
    let shotError: unknown = null;
    // 撮影用の動画も古い絵を出すことがあるので、拾ったコマと同じ場面かを確かめてから写真にする
    const shootOne = (event: ScanEvent) =>
      retry(async (again) => {
        if (again || !camera) {
          if (camera) closeVideo(camera);
          camera = null;
          camera = await openVideo(url);
        }
        await seek(camera, event.time);
        const shown = analyzeFrame(pixelsOf(camera), canvas.width, canvas.height, event.time);
        if (!sameScene(event.frame, shown)) throw new Error("could not capture the page");
        onEvent(event, await captureFrame(camera));
      });
    const shoot = (events: ScanEvent[]) => {
      for (const event of events) shots = shots.then(() => shootOne(event)).catch((err) => { shotError ??= err; });
    };
    const reopen = async () => {
      closeVideo(video);
      video = await openVideo(url, signal);
    };
    try {
      await walkFrames({
        count: Math.ceil(duration / SCAN_STEP_SECONDS),
        read: (n) =>
          retry(async (again) => {
            if (again) await reopen();
            await seek(video, n * SCAN_STEP_SECONDS, signal);
            return pixelsOf(video);
          }, signal),
        reopen: () => retry(reopen, signal),
        visit: (pixels, n) => {
          const time = n * SCAN_STEP_SECONDS;
          if (analyzed?.pixels !== pixels) {
            analyzed = { pixels, frame: analyzeFrame(pixels, canvas.width, canvas.height, time) };
          }
          shoot(scanner.push({ ...analyzed.frame, time }));
          onProgress(Math.min(1, time / duration));
        },
      });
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
