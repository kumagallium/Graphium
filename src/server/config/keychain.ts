// macOS Keychain ラッパー（API キー保存用）
//
// 設計判断:
//   - `security` CLI を `execFileSync` で叩く。native module (keytar 等) を避けて
//     esbuild バンドル時の煩雑さを回避する。macOS のみで使う。
//   - 同期 API にしているのは `listModels` 等の既存呼び出し（Hono ルートが多数）が
//     すべて同期前提で書かれているため。Keychain 呼び出しは数 ms オーダーなので、
//     既存設計に合わせて sync で実装する。
//   - 書き込むキーは引数に載せない（引数は同じ端末の別ユーザーからも見える）。
//     `security -i` の標準入力に、16 進にしたキーを含むコマンドを 1 行で渡す。

import { execFileSync } from "node:child_process";

const SERVICE = "com.graphium.app";

/** Keychain 経由で API キーを扱うか */
export function isKeychainEnabled(): boolean {
  return (
    process.platform === "darwin" &&
    process.env.GRAPHIUM_USE_KEYCHAIN === "1"
  );
}

// `security -i` に渡せる 1 行の長さの上限。約 4096 字を超えると行が切れ、途中までのキーが保存される
const MAX_COMMAND_LINE = 4000;

// コマンド行にそのまま書いてよい名前（空白・引用符・改行を含むものは通さない）
const SAFE_NAME = /^[A-Za-z0-9._:@-]+$/;

/** API キーを Keychain に書き込む（既存があれば上書き）。失敗時は例外。 */
export function setApiKey(modelId: string, apiKey: string): void {
  if (!SAFE_NAME.test(modelId) || !SAFE_NAME.test(SERVICE)) {
    throw new Error("Cannot save the API key to Keychain: unsupported item name");
  }
  // 空のキー（サブスク型）は項目を持たない。読み出し側は無ければ空として扱う
  if (!apiKey) {
    deleteApiKey(modelId);
    return;
  }
  const hex = Buffer.from(apiKey, "utf8").toString("hex");
  const line = `add-generic-password -U -a ${modelId} -s ${SERVICE} -X ${hex}\n`;
  if (line.length > MAX_COMMAND_LINE) {
    throw new Error("Cannot save the API key to Keychain: the key is too long");
  }
  try {
    execFileSync("security", ["-i"], { input: line, stdio: ["pipe", "ignore", "ignore"] });
  } catch {
    // 元の例外は持ち上げない（security の出力に入力が混じることがある）
    throw new Error("Cannot save the API key to Keychain: the security command failed");
  }
  // 終了コードだけに頼らず読み戻す（書けていないのに平文側を消すことがないように）
  if (getApiKey(modelId) !== apiKey) {
    throw new Error("Cannot save the API key to Keychain: the saved value does not match");
  }
}

/** Keychain から API キーを取得する。見つからなければ null。 */
export function getApiKey(modelId: string): string | null {
  try {
    const out = execFileSync(
      "security",
      ["find-generic-password", "-s", SERVICE, "-a", modelId, "-w"],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
    );
    return out.replace(/\r?\n$/, "");
  } catch {
    return null;
  }
}

/** Keychain から削除する。存在しない場合も成功扱い。 */
export function deleteApiKey(modelId: string): void {
  try {
    execFileSync(
      "security",
      ["delete-generic-password", "-s", SERVICE, "-a", modelId],
      { stdio: "ignore" },
    );
  } catch {
    // 存在しない / 既に消えている場合は無視
  }
}
