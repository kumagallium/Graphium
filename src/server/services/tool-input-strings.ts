// MCP の道具が「文字列」と宣言した欄に、モデルが配列やオブジェクトのまま入れてくることがある
// （中身が JSON の欄。例: Excalidraw の create_view の elements）。サーバーは形の違いとして断り、
// モデルは書き直すうちに中身を崩す。値は合っているので、送る前に JSON の文字列に直す。

function isObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

/** 型が文字列（と null）だけの、いちばん上の欄の名前 */
export function stringOnlyProps(inputSchema: unknown): string[] {
  const props = isObject(inputSchema) && isObject(inputSchema.properties) ? inputSchema.properties : {};
  return Object.entries(props)
    .filter(([, p]) => {
      if (!isObject(p)) return false;
      const types = Array.isArray(p.type) ? p.type : [p.type];
      return types.includes("string") && types.every((t) => t === "string" || t === "null");
    })
    .map(([name]) => name);
}

/** 文字列の欄に入った配列・オブジェクトを JSON の文字列に直す。直すものが無ければ渡された値をそのまま返す */
export function stringifyJsonProps<T>(input: T, names: readonly string[] | undefined): T {
  if (!isObject(input) || !names) return input;
  const fixed = names.filter((n) => Object.prototype.hasOwnProperty.call(input, n) && input[n] !== null && typeof input[n] === "object");
  if (fixed.length === 0) return input;
  return { ...input, ...Object.fromEntries(fixed.map((n) => [n, JSON.stringify(input[n])])) };
}
