// MCP の道具の指紋の記録（端末ごと）。
//
// 道具の中身（見出し・説明・inputSchema・annotations）が前回から変わったら知らせ、
// 「今後確認しない」のサーバーでも次の 1 回は確かめるために、前回の指紋を覚えておく。
//
// 置き場所は、MCP サーバーの設定と同じ localStorage（端末ごと）。同期される appdata に置くと、
// 同じ名前で別の版のサーバーを使う端末どうしで指紋が入れ替わり、知らせが出続けるため。
//
// 1 つの道具について 2 つの値を持つ:
//   a: 確かめ済みの指紋（この指紋のままなら確かめない）。新しく増えた道具は null
//   n: 知らせ済みの指紋（同じ変化を何度も知らせない）
// 決まり:
//   - 記録の無いサーバー（初めて見る・この版で初めて使う）は、今の指紋をそのまま確かめ済みにする（知らせない）
//   - 記録のあるサーバーで指紋が変わった・道具が増えたら、1 回だけ知らせる。確かめ済みは許したときに進める
//   - 一覧から消えた道具は消さない（チャットで道具を外しただけのときに、戻したら「増えた」と出ないように）

import { ownGet, ownSet } from "../../lib/own-table";

const STORAGE_KEY = "graphium-mcp-tool-fingerprints";
const VERSION = 1;

type Entry = { a: string | null; n?: string };
type Store = { version: number; servers: Record<string, Record<string, Entry>> };

/** サーバー名 → 道具名 → 指紋 */
export type FingerprintMap = Record<string, Record<string, string>>;

export type ToolChange = { server: string; tool: string; kind: "changed" | "added" };

// サーバー名・道具名は外から来る（"__proto__" などもありうる）ので、表はすべて原型の無いオブジェクトにする
function dict<T>(): Record<string, T> {
  return Object.create(null) as Record<string, T>;
}

function has(o: object, k: string): boolean {
  return Object.prototype.hasOwnProperty.call(o, k);
}

function emptyStore(): Store {
  return { version: VERSION, servers: dict() };
}

function storage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function load(): Store {
  const ls = storage();
  if (!ls) return emptyStore();
  try {
    const raw = JSON.parse(ls.getItem(STORAGE_KEY) ?? "null") as unknown;
    if (!raw || typeof raw !== "object" || (raw as Store).version !== VERSION) return emptyStore();
    const servers = (raw as Store).servers;
    if (!servers || typeof servers !== "object") return emptyStore();
    const out: Store = emptyStore();
    for (const [server, tools] of Object.entries(servers)) {
      if (!tools || typeof tools !== "object") continue;
      const map = dict<Entry>();
      for (const [tool, e] of Object.entries(tools)) {
        if (!e || typeof e !== "object") continue;
        const a = typeof e.a === "string" ? e.a : null;
        ownSet(map, tool, typeof e.n === "string" ? { a, n: e.n } : { a });
      }
      ownSet(out.servers, server, map);
    }
    return out;
  } catch {
    return emptyStore();
  }
}

function save(store: Store): void {
  try {
    storage()?.setItem(STORAGE_KEY, JSON.stringify(store));
  } catch {
    // 書けない（容量・無効）ときは覚えない。次も「初めて見る」扱いになるだけ
  }
}

/** 要求に載せる、確かめ済みの指紋（増えたばかりで確かめていない道具は載せない → サーバーが「変わった」とみなす） */
export function knownToolFingerprints(): FingerprintMap {
  const out: FingerprintMap = dict();
  for (const [server, tools] of Object.entries(load().servers)) {
    const map = dict<string>();
    for (const [tool, e] of Object.entries(tools)) if (e.a) ownSet(map, tool, e.a);
    ownSet(out, server, map);
  }
  return out;
}

/**
 * 確かめ済みの指紋を 1 つ引く。記録の無いサーバー・記録の無い道具は undefined（比べない）、
 * チャットで増えたと分かって確かめていない道具は null。
 * 記録の無い道具を「変わった」にしないのは、パネル専用の道具がチャットの一覧に入らず、記録されないため
 */
export function knownToolFingerprint(server: string, tool: string): string | null | undefined {
  const servers = load().servers;
  if (!has(servers, server)) return undefined;
  const tools = ownGet(servers, server)!;
  return has(tools, tool) ? ownGet(tools, tool)!.a : undefined;
}

/**
 * 今の指紋を記録し、知らせる変化を返す。
 * 返すのは、まだ知らせていない変化だけ（同じ変化は 1 回だけ）
 */
export function recordToolFingerprints(current: unknown): ToolChange[] {
  if (!current || typeof current !== "object" || Array.isArray(current)) return [];
  const store = load();
  const changes: ToolChange[] = [];
  for (const [server, rawTools] of Object.entries(current as Record<string, unknown>)) {
    if (!rawTools || typeof rawTools !== "object" || Array.isArray(rawTools)) continue;
    const tools = Object.entries(rawTools as Record<string, unknown>).filter(
      (x): x is [string, string] => typeof x[1] === "string" && x[1] !== "",
    );
    if (!has(store.servers, server)) {
      // 初めて見るサーバー: 今の中身を確かめ済みにする（知らせない）
      const map = dict<Entry>();
      for (const [tool, fp] of tools) ownSet(map, tool, { a: fp });
      ownSet(store.servers, server, map);
      continue;
    }
    const prev = ownGet(store.servers, server)!;
    for (const [tool, fp] of tools) {
      const e = has(prev, tool) ? ownGet(prev, tool)! : undefined;
      if (!e) {
        ownSet(prev, tool, { a: null, n: fp });
        changes.push({ server, tool, kind: "added" });
      } else if (e.a !== fp && e.n !== fp) {
        e.n = fp;
        changes.push({ server, tool, kind: e.a === null ? "added" : "changed" });
      } else if (e.a === fp && e.n !== undefined) {
        // 元の中身に戻った
        delete e.n;
      }
    }
  }
  save(store);
  return changes;
}

/** 利用者が許した道具の指紋を確かめ済みにする（次からは、この中身のままなら確かめない） */
export function acceptToolFingerprint(server: string, tool: string, fingerprint: string): void {
  if (!server || !tool || !fingerprint) return;
  const store = load();
  // 記録の無いサーバーには足さない（1 件だけの記録ができると、ほかの道具が全部「増えた」に見える）。
  // そのサーバーは、次にチャットの結果を受けたときに丸ごと確かめ済みになる
  if (!has(store.servers, server)) return;
  ownSet(ownGet(store.servers, server)!, tool, { a: fingerprint });
  save(store);
}
