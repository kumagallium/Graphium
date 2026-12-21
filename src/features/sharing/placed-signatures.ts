// 「この端末が置いた署名エントリ」の id の控え。
//
// 共有フォルダに書ける人は、他人の名前・メールアドレスで署名エントリを置ける（author.email は
// 自己申告）。受領書の付け直しは、外部の局へ送り、共有フォルダへ書く操作なので、author.email の一致では
// 決めず、この端末が自分で置いた id だけを対象にする。
//
// 保存は localStorage（キーに `:` を使わない）。上限 500 件で、古いものから捨てる。
// localStorage が無い環境（テスト等）では、プロセスの中だけで持つ。

const KEY = "graphium-placed-signatures";
export const PLACED_SIGNATURES_MAX = 500;

let memory: string[] = [];

function storage(): Storage | null {
  try {
    return (globalThis as { localStorage?: Storage }).localStorage ?? null;
  } catch {
    return null;
  }
}

function load(): string[] {
  const s = storage();
  if (!s) return memory;
  try {
    const raw = JSON.parse(s.getItem(KEY) ?? "[]") as unknown;
    return Array.isArray(raw) ? raw.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}

function save(ids: string[]): void {
  const s = storage();
  if (!s) {
    memory = ids;
    return;
  }
  try {
    s.setItem(KEY, JSON.stringify(ids));
  } catch {
    // 容量超過・無効化。控えが残らないだけ（付け直しの対象から外れる）
  }
}

/** この端末が置いた署名エントリとして覚える */
export function rememberPlacedSignature(id: string): void {
  const ids = load().filter((x) => x !== id);
  ids.push(id);
  save(ids.slice(-PLACED_SIGNATURES_MAX));
}

/** この端末が置いた署名エントリか */
export function isPlacedHere(id: string): boolean {
  return load().includes(id);
}

/** テスト用: 控えを空にする */
export function __resetPlacedSignaturesForTest(): void {
  memory = [];
  const s = storage();
  try {
    s?.removeItem(KEY);
  } catch {
    // 無視
  }
}
