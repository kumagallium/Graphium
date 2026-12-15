// 土台の口の Node.js 実装（デスクトップ版の sidecar・セルフホスト・開発）。
// Node.js の組み込みモジュールに頼るコードは、中核ではなくここに置く。

import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { deleteApiKey, getApiKey, isKeychainEnabled, setApiKey } from "../config/keychain.js";
import type { Host } from "./types.js";

let dataDir = join(process.cwd(), "data");

function ensureDataDir(): void {
  if (!existsSync(dataDir)) {
    // 新しく作るときは本人だけが入れる権限で作る（Windows では無視される）
    mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  }
}

/**
 * 秘密を含みうるファイルを本人だけが読める権限（0o600）で書く。
 * 既存のファイルも書き込み時に chmod し直す（以前の既定の権限で作られたものを締める）。
 * Windows は POSIX の権限を持たない（保存先の ACL に任せる）ので何もしない。
 */
export function writePrivateFileSync(path: string, data: string | Uint8Array): void {
  writeFileSync(path, data, { mode: 0o600 });
  if (process.platform === "win32") return;
  try {
    chmodSync(path, 0o600);
  } catch {
    // 権限を変えられない保存先（一部のマウント）でも書き込み自体は成功させる
  }
}

export const host: Host = {
  privateFiles: {
    readText(name) {
      try {
        return readFileSync(join(dataDir, name), "utf-8");
      } catch (e) {
        if ((e as NodeJS.ErrnoException | undefined)?.code === "ENOENT") return null;
        throw e;
      }
    },
    writeText(name, text) {
      ensureDataDir();
      writePrivateFileSync(join(dataDir, name), text);
    },
    describe(name) {
      return join(dataDir, name);
    },
    setRoot(root) {
      dataDir = root;
    },
    getRoot() {
      return dataDir;
    },
  },
  secrets: {
    isEnabled: isKeychainEnabled,
    get: getApiKey,
    set: setApiKey,
    delete: deleteApiKey,
  },
  hashes: {
    sha256Hex: (text) => createHash("sha256").update(text, "utf8").digest("hex"),
    hmacSha256Hex: (key, text) => createHmac("sha256", key).update(text, "utf8").digest("hex"),
    secretEquals: (a, b) =>
      timingSafeEqual(createHash("sha256").update(a, "utf8").digest(), createHash("sha256").update(b, "utf8").digest()),
  },
};
