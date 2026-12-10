// 見本集の束の確認: 束の検証・ノートの必須項目・チャート設定と注釈の読み込み・既知のブロック型
//   node_modules/.bin/tsx scripts/demo-bundle/examples/check.ts
import { readFileSync } from "fs";
import { dirname, resolve } from "path";
import { fileURLToPath } from "url";
import { parseDemoBundle } from "../../../src/lib/demo/bundle";
import { parseChartBlockConfig } from "../../../src/blocks/chart/chart-config";
import { sanitizeAnnotations } from "../../../src/features/image-annotations/geometry";
import { documentVersionFor } from "../../../src/lib/document-version";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../../..");
// ブロックの型と props の一覧は、スナップショット（アプリのスキーマから作られたもの）を正とする
const snap = JSON.parse(readFileSync(resolve(root, "src/blocks/block-props.snapshot.json"), "utf8")).blocks as Record<string, { props: Record<string, unknown> }>;
const blockDefs: Record<string, { props: Record<string, unknown> }> = {};
for (const [k, v] of Object.entries(snap)) blockDefs[k.replace(/^std:/, "")] = v;
const KNOWN_INLINE = new Set(["text", "link", "inlineMath", "inlineImage"]);
const spec = JSON.parse(readFileSync(resolve(here, "notes.json"), "utf8"));
let errors = 0;
const fail = (m: string) => {
  errors++;
  console.error("NG:", m);
};

for (const lang of ["ja", "en"]) {
  const file = resolve(root, `public/demo/examples-${lang}.json`);
  const bundle = parseDemoBundle(JSON.parse(readFileSync(file, "utf8")));
  if (bundle.notes.length !== spec.notes.length) fail(`${lang}: note count`);
  for (const n of spec.notes) {
    const e = bundle.notes.find((x) => x.id === n.id);
    if (!e) {
      fail(`${lang}: missing ${n.key}`);
      continue;
    }
    const d: any = e.doc;
    if (![6, 7].includes(d.version) || !d.title || !Array.isArray(d.pages) || d.pages.length !== 1) fail(`${lang}/${n.key}: shape`);
    if (d.source !== "human" || d.kind !== "note" || !d.createdAt || !d.modifiedAt) fail(`${lang}/${n.key}: meta`);
    if (d.version !== documentVersionFor(d)) fail(`${lang}/${n.key}: version ${d.version} != ${documentVersionFor(d)}`);
    const page = d.pages[0];
    for (const k of ["id", "title", "blocks", "labels", "provLinks", "knowledgeLinks"]) if (!(k in page)) fail(`${lang}/${n.key}: page.${k}`);
    const ids = new Set<string>();
    const types = new Set<string>();
    const walk = (bs: any[]) => {
      for (const b of bs) {
        if (ids.has(b.id)) fail(`${lang}/${n.key}: duplicate id ${b.id}`);
        ids.add(b.id);
        types.add(b.type);
        const def = blockDefs[b.type];
        if (!def) fail(`${lang}/${n.key}: unknown block ${b.type}`);
        else for (const pk of Object.keys(b.props ?? {})) if (!(pk in def.props)) fail(`${lang}/${n.key}: unknown prop ${b.type}.${pk}`);
        if (Array.isArray(b.content)) for (const c of b.content) if (!KNOWN_INLINE.has(c.type)) fail(`${lang}/${n.key}: unknown inline ${c.type}`);
        walk(b.children ?? []);
      }
    };
    walk(page.blocks);
    for (const l of page.provLinks) if (!ids.has(l.sourceBlockId) || !ids.has(l.targetBlockId)) fail(`${lang}/${n.key}: provLink target`);
    for (const [bid, anns] of Object.entries<any[]>(page.imageAnnotations ?? {})) {
      if (!ids.has(bid)) fail(`${lang}/${n.key}: annotation target ${bid}`);
      const ok = sanitizeAnnotations(anns);
      if (ok.length !== anns.length) fail(`${lang}/${n.key}: annotations dropped ${anns.length - ok.length}`);
    }
    for (const bid of Object.keys(page.tableMeta ?? {})) if (!ids.has(bid)) fail(`${lang}/${n.key}: tableMeta target`);
    // チャート
    const walkChart = (bs: any[]) => {
      for (const b of bs) {
        if (b.type === "chart") {
          const cfg = parseChartBlockConfig(b.props.config);
          const raw = JSON.parse(b.props.config);
          if (cfg.series.length !== raw.series.length) fail(`${lang}/${n.key}: chart series dropped`);
          if ((cfg.annotations?.length ?? 0) !== raw.annotations.length) fail(`${lang}/${n.key}: chart annotations dropped`);
          if ((cfg.marks?.length ?? 0) !== raw.marks.length) fail(`${lang}/${n.key}: chart marks dropped`);
          const t = page.blocks.find((x: any) => x.id === cfg.series[0].sourceBlockId);
          if (!t || t.type !== "table") fail(`${lang}/${n.key}: chart source is not a table`);
          else {
            const hdr = t.content.rows[0].cells.map((c: any) => c.content[0].text);
            if (!hdr.includes(cfg.series[0].xColumn) || !hdr.includes(cfg.series[0].yColumn)) fail(`${lang}/${n.key}: chart columns not in table`);
          }
        }
        walkChart(b.children ?? []);
      }
    };
    walkChart(page.blocks);
    console.log(`ok ${lang}/${n.key}: blocks=${ids.size} types=${[...types].join(",")}`);
  }
}
if (errors > 0) {
  console.error(`${errors} problem(s)`);
  process.exit(1);
}
console.log("all ok");
