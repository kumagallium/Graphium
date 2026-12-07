// 公式配布物の「取得 → SHA256 照合 → 展開」の共通部品。
//
// Copilot CLI（copilot-cli-manager）と uv（uv-manager）が同じ手順で固定版を取ってくるため、
// 1 か所にまとめている。取得元の URL・期待するハッシュは呼び出し側の固定値だけを渡す。

import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createWriteStream, readdirSync } from "node:fs";
import { join } from "node:path";

export type DownloadVerifiedArgs = {
  fetch: typeof fetch;
  url: string;
  /** 期待する SHA256（16 進・小文字） */
  sha256: string;
  /** 書き込み先（.part）。照合に失敗しても消すのは呼び出し側 */
  dest: string;
  signal: AbortSignal;
  /** 受け取るたびに呼ぶ。最初に received=0 で 1 回呼ぶ（total は不明なら 0） */
  onProgress?: (received: number, total: number) => void;
};

/** URL から dest へ落としながら SHA256 を計算し、一致しなければ例外にする */
export async function downloadVerified(args: DownloadVerifiedArgs): Promise<void> {
  const { url, sha256, dest, signal, onProgress } = args;
  const res = await args.fetch(url, { redirect: "follow", signal });
  if (!res.ok || !res.body) {
    throw new Error(`Download failed (HTTP ${res.status})`);
  }
  const total = Number(res.headers.get("content-length")) || 0;
  let received = 0;
  onProgress?.(0, total);
  const hash = createHash("sha256");
  const out = createWriteStream(dest);
  // 書き込み失敗（ENOSPC / EACCES 等）を拾う。リスナーが無いと uncaughtException でサーバーが落ちる
  let writeError: Error | null = null;
  let onWriteError: (() => void) | null = null;
  out.on("error", (e) => {
    writeError = e;
    onWriteError?.();
  });
  const reader = res.body.getReader();
  try {
    for (;;) {
      if (writeError) throw writeError;
      const { done, value } = await reader.read();
      if (done) break;
      hash.update(value);
      received += value.byteLength;
      onProgress?.(received, total);
      if (!out.write(value)) {
        // drain か error のどちらか早い方で抜ける
        await new Promise<void>((r) => {
          onWriteError = r;
          out.once("drain", () => r());
        });
        onWriteError = null;
      }
    }
    if (writeError) throw writeError;
  } catch (e) {
    void reader.cancel().catch(() => {});
    throw e;
  } finally {
    await new Promise<void>((r) => {
      out.once("error", () => r());
      out.end(() => r());
    });
  }
  // 最後の書き出し（flush）で起きた失敗もここで拾う。拾わないと、欠けたファイルを展開に回してしまう
  if (writeError) throw writeError;
  if (hash.digest("hex") !== sha256) {
    throw new Error("The downloaded file did not match the expected checksum");
  }
}

export function extractTar(platform: NodeJS.Platform, archive: string, destDir: string): Promise<void> {
  // macOS は /usr/bin/tar、Windows は同梱の tar.exe（zip も展開できる）
  // Windows は Git for Windows の GNU tar が PATH で先に当たると失敗するので System32 を絶対指定する
  const cmd =
    platform === "win32"
      ? `${process.env.SystemRoot ?? "C:\\Windows"}\\System32\\tar.exe`
      : platform === "darwin"
        ? "/usr/bin/tar"
        : "tar";
  const args = platform === "win32" ? ["-xf", archive, "-C", destDir] : ["-xzf", archive, "-C", destDir];
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: 5 * 60_000, windowsHide: true }, (err, _o, stderr) => {
      if (err) reject(new Error(`Failed to extract the archive: ${String(stderr || err.message).trim()}`));
      else resolve();
    });
  });
}

/** 展開先から実行ファイルを探す（直下に無ければ配下を再帰的に） */
export function findBinary(dir: string, name: string): string | undefined {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isFile() && entry.name === name) return p;
    if (entry.isDirectory()) {
      const hit = findBinary(p, name);
      if (hit) return hit;
    }
  }
  return undefined;
}
