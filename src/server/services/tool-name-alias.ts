// モデルへ渡す道具の名前を、どのプロバイダも受け付ける形にそろえる。
//
// MCP の道具名には点などが入ることがある（例: "studio.open"）。一方、OpenAI・Anthropic・Copilot は
// 道具名を英数字・"_"・"-" の 64 文字以内に限っていて（Gemini は先頭が英字か "_"）、1 つでも外れると要求全体を拒む
// （その会話に関係のない道具でも、つながっているだけでチャットが全部失敗する）。
//
// 名前を替えるのはモデルとの境目（runAgentLoop）だけにする。承認・指紋・パネル・記録は
// MCP の本当の名前のまま動くので、呼び出しの記録は境目で本当の名前に戻す。

/** どのプロバイダも受け付ける道具名（先頭は英字か "_"。数字や "-" で始まる名前を拒むプロバイダがある） */
const SAFE_TOOL_NAME = /^[a-zA-Z_][a-zA-Z0-9_-]{0,63}$/;
const MAX_TOOL_NAME_LENGTH = 64;

export type ToolNameAliases = {
  /** モデルへ渡す道具（名前だけ替えた写し。道具そのものは同じ） */
  tools: Record<string, unknown>;
  /** 替えた名前 → 本当の名前。替えていない名前は入らない */
  realNames: ReadonlyMap<string, string>;
};

function sanitize(name: string): string {
  const cleaned = name.replace(/[^a-zA-Z0-9_-]/g, "_");
  // 英数字が 1 つも残らない名前（日本語だけの名前など）は "_" の並びになって見分けがつかないので、"tool" にする
  if (!/[a-zA-Z0-9]/.test(cleaned)) return "tool";
  return (/^[a-zA-Z_]/.test(cleaned) ? cleaned : `_${cleaned}`).slice(0, MAX_TOOL_NAME_LENGTH);
}

/**
 * 受け付けられない名前の道具に、受け付けられる別名を付ける。
 * - そのまま通る名前は替えない（別名に場所を取られない）
 * - 別名がほかの道具と重なるときは末尾に _2, _3… を付ける
 * - 同じ入力なら同じ別名になる（道具の並び順で決まる）
 * - reserved（プロバイダ内蔵の道具名など）とも重ならない別名にする
 */
export function aliasToolNames(tools: Record<string, unknown>, reserved: readonly string[] = []): ToolNameAliases {
  const names = Object.keys(tools);
  const realNames = new Map<string, string>();
  if (names.every((n) => SAFE_TOOL_NAME.test(n))) return { tools, realNames };

  const taken = new Set([...names.filter((n) => SAFE_TOOL_NAME.test(n)), ...reserved]);
  const out: Record<string, unknown> = Object.create(null);
  for (const name of names) {
    if (SAFE_TOOL_NAME.test(name)) {
      out[name] = tools[name];
      continue;
    }
    const base = sanitize(name);
    let alias = base;
    for (let n = 2; taken.has(alias); n++) {
      const suffix = `_${n}`;
      alias = base.slice(0, MAX_TOOL_NAME_LENGTH - suffix.length) + suffix;
    }
    taken.add(alias);
    realNames.set(alias, name);
    out[alias] = tools[name];
  }
  return { tools: out, realNames };
}

/** 呼び出しの記録の道具名を、本当の名前に戻す */
export function restoreToolNames<T extends { tool_name: string }>(records: T[], realNames: ReadonlyMap<string, string>): T[] {
  if (realNames.size === 0) return records;
  return records.map((r) => {
    const real = realNames.get(r.tool_name);
    return real === undefined ? r : { ...r, tool_name: real };
  });
}
