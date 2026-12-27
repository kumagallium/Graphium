// チャットの回答から作る「計画ノート＋工程ノート」の組み立て（純関数）。
//
// 形は計画テンプレート（template/templates.ts の planTemplate）に揃える:
//   ## 背景・目的 … 本文と、参考にしたノートへの @ リンク
//   ## 対象と条件 … 1 列目が工程ノートを指す表（note-link 列）。2 列目からが振る条件
//   ## 共通の手順 … 手順名の一覧（中身は各行のノートにある）
//   ## 期待する成果
// 計画ノートは予約フォルダ「計画」に入れるので、表の行がそのまま工程として並ぶ。
//
// 保存の順序（ID の確定）は呼び出し側:
//   1. 計画ノートを保存して ID を得る（表のセルはまだ平文）
//   2. 行ごとの工程ノートを derivedFromNoteId = 計画ノートで保存する
//   3. linkRunsInPlan で計画ノートの表を @ リンクにして保存し直す
// （表の「ノートを作る」= index-table/create-note-from-row.ts と同じつながり方）

import type { GraphiumDocument, NoteLink } from "../../lib/document-types";
import type { BlockLink } from "../../lib/block-link-types";
import { BASE_DOCUMENT_VERSION, stampDocumentVersion } from "../../lib/document-version";
import type { ProvIngesterBlock } from "./prov-note-builder";
import { ownGet, ownSet } from "../../lib/own-table";
import { normalizeNfkc } from "../../lib/normalize-text";

export type PlanVariable = { key: string; label: string; unit?: string };
export type PlanRun = { name: string; values: Record<string, string> };
export type ExperimentPlanDraft = {
  title: string;
  background: string;
  expectedOutcome: string;
  variables: PlanVariable[];
  runs: PlanRun[];
  procedure: string;
};

/** 見出しなどの文言（i18n はクライアントで解決して渡す） */
export type PlanNoteWords = {
  background: string;
  samples: string;
  sampleColumn: string;
  procedure: string;
  procedureHint: string;
  outcome: string;
  references: string;
  /** 工程ノートの冒頭の 1 文。{plan} と {conditions} を差し込む */
  runOverview: string;
};

const newId = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `b-${Math.random().toString(36).slice(2)}-${Date.now().toString(36)}`;

const text = (s: string, styles: Record<string, unknown> = {}) => ({ type: "text", text: s, styles });

function heading(level: 1 | 2, s: string) {
  return { id: newId(), type: "heading", props: { level }, content: [text(s)], children: [] };
}

function paragraph(content: unknown[]) {
  return { id: newId(), type: "paragraph", content, children: [] };
}

function bullet(s: string) {
  return { id: newId(), type: "bulletListItem", content: [text(s)], children: [] };
}

function splitAttribute(s: string): { key: string; rest: string } | null {
  const m = s.match(/^([^:：]{1,24})[:：]\s*(.+)$/s);
  return m ? { key: m[1].trim(), rest: m[2] } : null;
}

/** 表の見出し（単位があれば添える） */
export function variableHeader(v: PlanVariable): string {
  return v.unit ? `${v.label} (${v.unit})` : v.label;
}

/** 条件の要約（工程ノートの冒頭と表の行で使う） */
export function runConditionSummary(run: PlanRun, variables: PlanVariable[]): string {
  return variables
    .map((v) => (ownGet(run.values, v.key) ? `${v.label} = ${ownGet(run.values, v.key)!}` : null))
    .filter(Boolean)
    .join(", ");
}

/** 値を本文の中で探す正規表現（NFKC・空白のゆれを許し、数字の途中には当てない） */
function valuePattern(value: string): RegExp | null {
  const v = value.normalize("NFKC").trim();
  if (!v) return null;
  const esc = v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s*");
  return new RegExp(`(?<![\\d.])${esc}(?![\\d])`, "g");
}

/**
 * 共通手順のブロックを 1 行分にする。
 *
 * 共通手順は「1 行目の値」で書かれている（planner の prompt でそう頼んである）。そこで、
 * 振る条件ごとに「1 行目の値」を本文から探して、この行の値に置き換える。
 * パラメータのキーでは探さない: 抽出はキーを「温度」のように一般名で付けるので、
 * 予備加熱の 500 °C と焼成の 800 °C が同じキーになり、キーで置き換えると両方が変わってしまう。
 * - パラメータ（attribute span）: 値の部分に 1 行目の値があれば置き換える
 * - 地の文: 単位などを含む値（800 °C）だけ置き換える。数字だけの値（0.0）は文中で
 *   別の意味の数字と区別できないので、「x = 0.0」のように変数名と並んでいるときだけ置き換える
 * 先頭に「どの計画の、どの条件の行か」の 1 文を置く。
 */
export function buildRunBlocks(
  blocks: ProvIngesterBlock[],
  plan: Pick<ExperimentPlanDraft, "title" | "variables" | "runs">,
  run: PlanRun,
  words: Pick<PlanNoteWords, "runOverview">,
): ProvIngesterBlock[] {
  const base = plan.runs[0];
  const subs: { re: RegExp; keyed: RegExp | null; unit: boolean; to: string; key: string }[] = [];
  for (const v of plan.variables) {
    const from = ownGet(base?.values, v.key)!;
    const to = ownGet(run.values, v.key)!;
    if (!from || !to || from.normalize("NFKC").trim() === to.normalize("NFKC").trim()) continue;
    const re = valuePattern(from);
    if (!re) continue;
    const keyEsc = v.key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const keyed = new RegExp(`(${keyEsc}\\s*[=＝:：]\\s*)${re.source}`, "g");
    subs.push({ re, keyed, unit: /[^\d.\s+-]/.test(from.normalize("NFKC")), to, key: v.key });
  }
  const replaceAll = (text: string, inValue: boolean): string => {
    let out = text;
    for (const s of subs) {
      if (inValue || s.unit) {
        if (s.re.test(out.normalize("NFKC"))) out = out.normalize("NFKC").replace(s.re, s.to);
        s.re.lastIndex = 0;
      } else if (s.keyed) {
        if (s.keyed.test(out.normalize("NFKC"))) out = out.normalize("NFKC").replace(s.keyed, `$1${s.to}`);
        s.keyed.lastIndex = 0;
      }
    }
    return out;
  };
  const walk = (list: ProvIngesterBlock[]): ProvIngesterBlock[] =>
    list.map((b) => {
      const next: ProvIngesterBlock = { ...b };
      if (b.content) {
        next.content = b.content.map((sp) => {
          if (sp.role === "attribute") {
            const a = splitAttribute(sp.text);
            if (!a) return { ...sp, text: replaceAll(sp.text, true) };
            const value = replaceAll(a.rest, true);
            return value === a.rest ? sp : { ...sp, text: `${a.key}: ${value}` };
          }
          if (!sp.role) {
            const text = replaceAll(sp.text, false);
            return text === sp.text ? sp : { ...sp, text };
          }
          return sp;
        });
      }
      if (b.children) next.children = walk(b.children);
      return next;
    });
  const overview = words.runOverview
    .replace("{plan}", plan.title)
    .replace("{conditions}", runConditionSummary(run, plan.variables));
  return [{ blockType: "paragraph", content: [{ text: overview }] }, ...walk(blocks)];
}

/** 共通手順の手順名（見出し）を文書順に */
export function procedureStepNames(blocks: ProvIngesterBlock[]): string[] {
  const out: string[] = [];
  const walk = (list: ProvIngesterBlock[]) => {
    for (const b of list) {
      if (b.role === "procedure" && b.blockType === "heading" && b.text?.trim()) out.push(b.text.trim());
      if (b.children) walk(b.children);
    }
  };
  walk(blocks);
  return out;
}

export type PlanDocumentResult = {
  doc: GraphiumDocument;
  /** 対象と条件の表のブロック ID（工程ノートの derivedFromBlockId・表のリンクに使う） */
  tableBlockId: string;
};

/**
 * 計画ノートを組み立てる。表のセルは平文のまま（工程ノートの ID が確定してから linkRunsInPlan で
 * @ リンクにする）。参考にしたノートは背景の下に @ リンクで並べ、ノート間のつながりにも書く。
 */
export function buildPlanDocument(params: {
  plan: ExperimentPlanDraft;
  stepNames: string[];
  references: { id: string; title: string }[];
  /** 置き場（noteContexts）。計画かどうかは kind で決まるので、フォルダは置き場としてだけ使う */
  folders?: string[];
  words: PlanNoteWords;
  model?: string | null;
  /** 計画づくりに使ったスキルの題（来歴に残す。0 件なら欄を書かない） */
  skills?: string[];
}): PlanDocumentResult {
  const { plan, words } = params;
  // 題はノートの題（doc.title）として出るので、本文に H1 は置かない
  const blocks: any[] = [heading(2, words.background)];
  if (plan.background) blocks.push(paragraph([text(plan.background)]));

  const knowledgeLinks: BlockLink[] = [];
  const noteLinks: NoteLink[] = [];
  if (params.references.length > 0) {
    const content: unknown[] = [text(`${words.references}: `)];
    params.references.forEach((r, i) => {
      if (i > 0) content.push(text(" "));
      content.push(text(`@${r.title}`, { textColor: "blue" }));
    });
    const refBlock = paragraph(content);
    blocks.push(refBlock);
    for (const r of params.references) {
      knowledgeLinks.push({
        id: newId(),
        sourceBlockId: refBlock.id,
        targetBlockId: "",
        targetNoteId: r.id,
        type: "reference",
        layer: "knowledge",
        createdBy: "ai",
      });
      noteLinks.push({ targetNoteId: r.id, sourceBlockId: refBlock.id, type: "derived_from" });
    }
  }

  blocks.push(heading(2, words.samples));
  const header = [words.sampleColumn, ...plan.variables.map(variableHeader)];
  const table = {
    id: newId(),
    type: "table",
    content: {
      type: "tableContent",
      rows: [
        { cells: header.map((h) => [text(h)]) },
        ...plan.runs.map((run) => ({
          cells: [[text(run.name)], ...plan.variables.map((v) => [text(ownGet(run.values, v.key) ?? "")])],
        })),
      ],
    },
    children: [],
  };
  blocks.push(table);

  if (params.stepNames.length > 0) {
    blocks.push(heading(2, words.procedure));
    blocks.push(paragraph([text(words.procedureHint)]));
    for (const name of params.stepNames) blocks.push(bullet(name));
  }

  blocks.push(heading(2, words.outcome));
  blocks.push(paragraph([text(plan.expectedOutcome)]));

  const now = new Date().toISOString();
  const doc: GraphiumDocument = stampDocumentVersion({
    version: BASE_DOCUMENT_VERSION,
    title: plan.title,
    pages: [
      {
        id: "main",
        title: plan.title,
        blocks,
        labels: {},
        provLinks: [],
        knowledgeLinks,
        tableMeta: { [table.id]: { columns: { [words.sampleColumn]: ["note-link"] } } },
      },
    ],
    // 計画ノートの印。フォルダ（置き場）とは別軸
    kind: "plan",
    ...(params.folders && params.folders.length > 0 ? { noteContexts: params.folders } : {}),
    ...(noteLinks.length > 0 ? { noteLinks } : {}),
    ...(params.model
      ? {
          generatedBy: {
            agent: "graphium-plan",
            sessionId: "",
            model: params.model,
            ...(params.skills && params.skills.length > 0 ? { skills: params.skills } : {}),
          },
        }
      : {}),
    createdAt: now,
    modifiedAt: now,
  });
  return { doc, tableBlockId: table.id };
}

/**
 * 工程ノートの ID が確定したあと、計画ノートの表の 1 列目を @ リンクにする。
 * 表の「ノートを作る」と同じく、セルは青い「@題」、tableMeta.noteLinks は「題」「@題」の両方、
 * ノート間のつながり（noteLinks）にも 1 本ずつ足す。
 */
export function linkRunsInPlan(
  doc: GraphiumDocument,
  tableBlockId: string,
  runNoteIds: { name: string; id: string }[],
): GraphiumDocument {
  const byName = new Map(runNoteIds.map((r) => [r.name, r.id]));
  const page = doc.pages[0];
  const blocks = (page.blocks as any[]).map((b) => {
    if (b.id !== tableBlockId) return b;
    const rows = b.content.rows.map((row: any, i: number) => {
      if (i === 0) return row;
      const name = (row.cells[0] ?? []).map((c: any) => c.text ?? "").join("");
      if (!byName.has(name)) return row;
      return { ...row, cells: [[text(`@${name}`, { textColor: "blue" })], ...row.cells.slice(1)] };
    });
    return { ...b, content: { ...b.content, rows } };
  });
  const meta = ownGet(page.tableMeta, tableBlockId) ?? {};
  const links: Record<string, string> = { ...(meta.noteLinks ?? {}) };
  for (const r of runNoteIds) {
    ownSet(links, r.name, r.id);
    links[`@${r.name}`] = r.id;
  }
  const noteLinks: NoteLink[] = [
    ...(doc.noteLinks ?? []),
    ...runNoteIds.map((r) => ({ targetNoteId: r.id, sourceBlockId: tableBlockId, type: "derived_from" as const })),
  ];
  return {
    ...doc,
    noteLinks,
    pages: [
      {
        ...page,
        blocks,
        tableMeta: { ...(page.tableMeta ?? {}), [tableBlockId]: { ...meta, noteLinks: links } },
      },
      ...doc.pages.slice(1),
    ],
    modifiedAt: new Date().toISOString(),
  };
}

/** 回答の `[Source: "題"]` から、参考にしたノートを引く（題が一致するノートだけ・出現順・重複なし） */
export function resolveAnswerReferences(
  answer: string,
  notes: { id: string; title: string }[],
): { id: string; title: string }[] {
  const strip = (s: string) =>
    normalizeNfkc(s)
      .replace(/(?<!\s)\s*[(（](?:note|ノート|노트)[)）]\s*$/i, "")
      .trim()
      .toLowerCase();
  const byTitle = new Map<string, { id: string; title: string }>();
  for (const n of notes) {
    const k = strip(n.title);
    if (k && !byTitle.has(k)) byTitle.set(k, n);
  }
  const out: { id: string; title: string }[] = [];
  const seen = new Set<string>();
  const re = /\[Source:\s*"([^"]+)"\]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(answer)) !== null) {
    const hit = byTitle.get(strip(m[1]));
    if (hit && !seen.has(hit.id)) {
      seen.add(hit.id);
      out.push(hit);
    }
  }
  return out;
}

// ── 根拠の確認（plan-check） ─────────────────────────────

export type PlanCheckStatus = "source" | "answer" | "unsupported" | "conflict";
export type PlanCheckItem = {
  kind: "variable" | "material" | "tool" | "condition" | "step";
  text: string;
  status: PlanCheckStatus;
  source?: string;
  detail?: string;
};

export type PlanCheckWords = {
  heading: string;
  /** 何をしたかの 1 文 */
  intro: string;
  /** 確かめる項目が無いときの結論 */
  ok: string;
  /** 確かめる項目があるときの結論。{count} を差し込む */
  needsCheck: string;
  /** まとまりの見出し。{count} を差し込む */
  conflict: string;
  unsupported: string;
  source: string;
  answer: string;
  /** 根拠のノートが特定できなかった項目をまとめる箇条 */
  unknownSource: string;
};

/**
 * 根拠の照合の結果を、計画ノートの末尾に節として足す。
 *   冒頭: AI が何と何を照らしたか＋結論（確かめる項目があるか）の 2 文
 *   まとまり: 値が違う → どこにも書かれていない → 回答で新しく決めた → 参考ノートにある（ノートごとに @ リンク。長くなりやすいので最後）
 * 空のまとまりは出さない。同じ節がすでにあれば（照合のやり直し）置き換える。
 */
export function appendPlanCheckSection(
  doc: GraphiumDocument,
  items: PlanCheckItem[],
  words: PlanCheckWords,
  references: { id: string; title: string }[] = [],
): GraphiumDocument {
  const of = (st: PlanCheckStatus) => items.filter((i) => i.status === st);
  const fill = (tpl: string, n: number) => tpl.replace("{count}", String(n));
  const idOf = new Map(references.map((r) => [r.title, r.id]));
  const links: BlockLink[] = [];
  const mention = (title: string, blockId: string) => {
    const id = idOf.get(title);
    if (!id) return text(title);
    links.push({ id: newId(), sourceBlockId: blockId, targetBlockId: "", targetNoteId: id, type: "reference", layer: "knowledge", createdBy: "ai" });
    return text(`@${title}`, { textColor: "blue" });
  };
  const label = (s: string) => paragraph([text(s, { bold: true })]);
  const toCheck = of("conflict").length + of("unsupported").length;
  const section: any[] = [heading(2, words.heading), paragraph([text(`${words.intro}${/[。．]$/.test(words.intro) ? "" : " "}${toCheck > 0 ? fill(words.needsCheck, toCheck) : words.ok}`)])];

  // 値が違う: 項目 — どのノート（または回答）: そちらの値
  if (of("conflict").length > 0) {
    section.push(label(fill(words.conflict, of("conflict").length)));
    for (const it of of("conflict")) {
      const b: any = { id: newId(), type: "bulletListItem", content: [text(it.text)], children: [] };
      if (it.source && it.source !== "ANSWER") b.content.push(text(" — "), mention(it.source, b.id));
      if (it.detail) b.content.push(text(`${it.source && it.source !== "ANSWER" ? ": " : " — "}${it.detail}`));
      section.push(b);
    }
  }
  if (of("unsupported").length > 0) {
    section.push(label(fill(words.unsupported, of("unsupported").length)));
    for (const it of of("unsupported")) section.push(bullet(it.text));
  }
  if (of("answer").length > 0) {
    section.push(label(fill(words.answer, of("answer").length)));
    for (const it of of("answer")) section.push(bullet(it.text));
  }
  // 参考ノートにある: ノートごとにまとめ、ノートの箇条の下に項目を入れる
  if (of("source").length > 0) {
    section.push(label(fill(words.source, of("source").length)));
    const groups = new Map<string, PlanCheckItem[]>();
    for (const it of of("source")) {
      const k = it.source && it.source !== "ANSWER" ? it.source : "";
      groups.set(k, [...(groups.get(k) ?? []), it]);
    }
    for (const [title, list] of groups) {
      const b: any = { id: newId(), type: "bulletListItem", content: [], children: list.map((it) => bullet(it.text)) };
      b.content = [title ? mention(title, b.id) : text(words.unknownSource), text(` (${list.length})`)];
      section.push(b);
    }
  }

  const page = doc.pages[0];
  const blocks = page.blocks as any[];
  // やり直しのとき: 前の節（同じ見出しから次の H2 の手前まで）と、その節から張ったリンクを外す
  const start = blocks.findIndex((b) => b.type === "heading" && b.props?.level === 2 && b.content?.[0]?.text === words.heading);
  let kept = blocks;
  let keptLinks = page.knowledgeLinks ?? [];
  if (start >= 0) {
    let end = blocks.findIndex((b, i) => i > start && b.type === "heading" && b.props?.level === 2);
    if (end < 0) end = blocks.length;
    const removed = new Set<string>();
    const walk = (bs: any[]) => bs.forEach((b) => { removed.add(b.id); walk(b.children ?? []); });
    walk(blocks.slice(start, end));
    kept = [...blocks.slice(0, start), ...blocks.slice(end)];
    keptLinks = keptLinks.filter((l) => !removed.has(l.sourceBlockId));
  }
  return {
    ...doc,
    pages: [{ ...page, blocks: [...kept, ...section], knowledgeLinks: [...keptLinks, ...links] }, ...doc.pages.slice(1)],
    modifiedAt: new Date().toISOString(),
  };
}
