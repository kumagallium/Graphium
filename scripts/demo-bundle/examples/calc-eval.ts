// 計算ブロックの結果（評価のスナップショット）を、アプリの計算エンジンそのもので作る。
// build.mjs が tsx 経由で呼ぶ。標準入力に { source, tables: { 表名: { headers, body } }, exportNames } を渡すと、
// 標準出力に { lines, exports } を JSON で返す。
import { evaluateSource } from "../../../src/blocks/calc/engine";
import { columnsFromText, rowNamesFromText } from "../../../src/blocks/calc/table-scope";

async function main() {
  const chunks: Buffer[] = [];
  for await (const c of process.stdin) chunks.push(c as Buffer);
  const input = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  const tables: Record<string, Record<string, unknown>> = {};
  const rowNames: Record<string, string[]> = {};
  for (const [name, t] of Object.entries<{ headers: string[]; body: string[][] }>(input.tables ?? {})) {
    tables[name] = Object.fromEntries(columnsFromText(t.headers, t.body));
    rowNames[name] = rowNamesFromText(t.body);
  }
  const out = await evaluateSource(input.source, tables as never, input.exportNames ?? [], rowNames as never);
  process.stdout.write(JSON.stringify({ lines: out.lines, exports: out.exports }));
}
main();
