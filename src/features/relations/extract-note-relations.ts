// ノートから関係（Relation）を取り出す関数。
//
// 設計の決まり:
// - 保存されている場所 1 か所につき 1 件。重複は畳まない。自分自身を指す線も、相手が
//   存在するかどうかも、ここでは判断しない（絞るのは読み手）。値が文字列でない・空のものだけ飛ばす
// - 引数だけで動く純関数（索引・素材の索引・時刻・乱数を読まない）。入力は書き換えない
// - すべてのページを読む（pageIndex を付ける）。先頭ページだけを読む読み手は pageIndex === 0 で絞る
// - 出力の順は決め打ち: 下の取り出し順（site 順）→ ページ順 → 欄の中の保存順
// - 接頭辞つきの ID（pdf: など）は parseExternalSource で見分けて RelationRef に直し、
//   元の文字列は attrs.rawId に残す
// - 壊れた形（配列のはずが違う・null など）でも例外を投げない。読めないものは飛ばす
// - 古い形の欄（page.links・page.indexTables）もあれば読む。migrateToLatest は呼ばない
//
// 順を戻すための attrs（素材の使用先の読み手が、前の読み方と同じ挿入順を作るのに使う）:
// - page.tableMeta.source / .source.derivation: tableIndex（Object.entries(page.tableMeta) の中の位置）
// - documentProvenance.revisions.paperInputs / voiceInputs: revisionIndex（revisions 配列の中の位置）
//
// ブロックの中身（site は block.*。全ページの page.blocks を、全ブロック種で children まで 1 回歩く）:
// - 歩く順は前順（親 → 子）。出力は site 順 → ページ順 → 歩いた順 → ブロックの中の走査順。
//   新しい block.* の site は、ほかの site の出力のうしろに並ぶ（既存の site の出力は変わらない）
// - from は {kind:"block", id: block.id}。block.id が空でない文字列でなければ self（ノート）
// - attrs.blockType（文字列のとき）と attrs.blockPath（page.blocks からの添字の配列。
//   [2,0,1] = 3 番目のブロックの 1 番目の子の 2 番目の子。飛ばした要素の添字も数える）
// - 行内要素（block.inlineLink・block.inlineImage）は collectInlineImageFileIdsFromBlocks と同じ辿り方。
//   attrs.direct: true は、extractMediaFromBlocks が見る位置（block.content 配列の直下・表のセルの直下）だけ。
//   行内要素の入れ子は 500 段まで（それより深いものは読まない。collectInlineImageFileIdsFromBlocks との違いはここだけ）
// - attrs.blockType は type が空でない文字列のときだけ付く
// - props.url・本文のリンクの to は {kind:"url"}（書かれた URL をそのまま持つ。素材の内部 URL・Web・mailto:・#… を見分けない。
//   素材かどうかは読み手が素材の索引と照合する。Web の出典だと分かっている external とは別）
// - 取り出す: props.url（画像・動画・音声・PDF・ファイル・bookmark）、本文のインラインリンクと inlineImage、
//   dataTable の source（と derivation）、meetingTranscript（fileId・議事録・メモのノート）、
//   チャート（assetSources・asset: の系列）、mcpApp（snapshotFileId・htmlFileId）、sharedCitation（sharedId）
//
// 取り出していない置き場所（あとの段で足す）:
// - 文字の書式（物の印の entityId・表の行の ID）と page.mediaInlineLabels・page.mediaOcr
// - wikiMeta の decisionFrame・backing・passageContexts・sourceCheck・procedureContext・asterism・skillsUsed（書くだけで読み手が無い）
// - チャット（chats[] の添付・読んだもの）
// - page.derivedFromPageId / derivedFromBlockId（ページ単位の派生元）
// - page.tableMeta の edgeLabels・columns（planned-input の予定の線は行名で引く）
// - 文書の外（appData の memo-connections・メモの sourceNote / sourceAsset / sourceEdge・usedIn）

import type { GraphiumDocument } from "../../lib/document-types";
import type { Relation, RelationRef, RelationSite, RelationType } from "../../lib/prov-types";
import { parseExternalSource } from "../network-graph/external-source";
import { assetFileIdFromKey, collectChartAssetFileIds, parseChartBlockConfig } from "../../blocks/chart/chart-config";
import { parseDataTableSource } from "../../blocks/data-table/source";
import { pythonOutputImageIds } from "../python-block/python";
import { ownGet, ownSet } from "../../lib/own-table";

type Rec = Record<string, unknown>;

const isStr = (v: unknown): v is string => typeof v === "string" && v.length > 0;
const isRec = (v: unknown): v is Rec => typeof v === "object" && v !== null && !Array.isArray(v);
const asArray = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const asRec = (v: unknown): Rec => (isRec(v) ? v : {});

/** 欄にある（undefined でない）値だけを写す */
function pick(obj: Rec, keys: string[]): Rec {
  const out: Rec = {};
  for (const k of keys) if (ownGet(obj, k) !== undefined) ownSet(out, k, ownGet(obj, k)!);
  return out;
}

/** 接頭辞つきの ID を RelationRef に直す。接頭辞なしはノート。接頭辞だけで中身が空なら unknown */
function refFromId(id: string): { ref: RelationRef; prefixed: boolean } {
  const p = parseExternalSource(id);
  if (!p) return { ref: { kind: "note", id }, prefixed: false };
  if (!p.key) return { ref: { kind: "unknown", raw: id }, prefixed: true };
  switch (p.kind) {
    case "url":
      return { ref: { kind: "external", url: p.key }, prefixed: true };
    case "chat":
      return { ref: { kind: "chat", id: p.key }, prefixed: true };
    case "memo":
      return { ref: { kind: "memo", id: p.key }, prefixed: true };
    case "shared":
      return { ref: { kind: "shared", id: p.key }, prefixed: true };
    default:
      // pdf / document / data / image / conversation
      return { ref: { kind: "asset", id: p.key, assetKind: p.kind }, prefixed: true };
  }
}

/**
 * opts.blockContents: false にすると、ブロックの中身（site が `block.` で始まるもの）を読まない。
 * ブロックの関係は出力の末尾に並ぶので、返るのは「既定の出力から、末尾のブロックの分を除いたもの」と同じ
 * （ほかの関係の中身・順・ordinal は変わらない）。ブロックを見ない読み手（一覧の索引の線など）が、
 * 大きなノートで全ブロックを歩く費用を払わないためのもの
 *
 * opts.sites を渡すと、その site の関係だけを返す。返るのは「既定の出力を sites.has(r.site) で絞ったもの」と
 * 完全に同じ（順・ordinal・pageIndex・attrs も変わらない。ordinal は site ごとに数えるため）。
 * 出力を後で絞るのではなく、指定されていない site の節は欄を読みも歩きもしない
 * （eachPage の周回・structuredClone・活動や版の周回・wikiMeta や documentProvenance の欄の読み出しも飛ばす）。
 * 空集合なら何も読まず空配列を返す。blockContents: false との組み合わせは false が勝つ
 * （sites にブロックの site があっても、blockContents: false ならブロックは歩かない）
 */
export function extractNoteRelations(
  noteId: string,
  doc: GraphiumDocument,
  opts: { blockContents?: boolean; sites?: ReadonlySet<RelationSite> } = {},
): Relation[] {
  const out: Relation[] = [];
  if (!isRec(doc)) return out;
  const sites = opts.sites;
  // この site を読むか（sites が無ければ全部読む）
  const want = (site: RelationSite): boolean => !sites || sites.has(site);
  const d = doc as unknown as Rec;
  const self: RelationRef = { kind: "note", id: noteId };
  const counters = new Map<string, number>();

  const emit = (
    site: RelationSite,
    type: RelationType,
    from: RelationRef,
    to: RelationRef,
    opts: {
      pageIndex?: number;
      by?: "human" | "ai" | "system";
      crossesBoundary?: boolean;
      attrs?: Rec;
    } = {},
  ) => {
    const key = `${site}|${opts.pageIndex ?? ""}`;
    const ordinal = counters.get(key) ?? 0;
    counters.set(key, ordinal + 1);
    const rel: Relation = { type, from, to, site, ordinal };
    if (opts.pageIndex !== undefined) rel.pageIndex = opts.pageIndex;
    if (opts.by) rel.by = opts.by;
    if (opts.crossesBoundary) rel.crossesBoundary = true;
    if (opts.attrs && Object.keys(opts.attrs).length > 0) rel.attrs = opts.attrs;
    out.push(rel);
  };

  // ページごとに読む欄を、site 順に処理するための補助（pageIndex は配列の位置）
  const eachPage = (fn: (page: Rec, pageIndex: number) => void) => {
    asArray(d.pages).forEach((page, i) => {
      if (isRec(page)) fn(page, i);
    });
  };

  // ── doc.derivedFromNoteId ──
  if (want("doc.derivedFromNoteId") && isStr(d.derivedFromNoteId)) {
    emit("doc.derivedFromNoteId", "derivedFrom", self, { kind: "note", id: d.derivedFromNoteId }, {
      attrs: isStr(d.derivedFromBlockId) ? { blockId: d.derivedFromBlockId } : {},
    });
  }

  // ── doc.templateFrom（共有 > 個人 > 公式。indexTemplateFrom と同じ選び方） ──
  if (want("doc.templateFrom") && isRec(d.templateFrom)) {
    const t = d.templateFrom;
    let to: RelationRef | null = null;
    if (isStr(t.sharedId)) to = { kind: "template", id: t.sharedId, templateKind: "shared" };
    else if (isStr(t.userTemplateId)) to = { kind: "template", id: t.userTemplateId, templateKind: "user" };
    else if (isStr(t.officialTemplateId)) to = { kind: "template", id: t.officialTemplateId, templateKind: "official" };
    if (to) {
      const shared = to.kind === "template" && to.templateKind === "shared";
      emit("doc.templateFrom", "fromTemplate", self, to, {
        crossesBoundary: shared,
        attrs: pick(t, ["title", "usedAt", ...(shared ? ["hash"] : [])]),
      });
    }
  }

  // ── doc.forkedFrom ──
  if (want("doc.forkedFrom") && isRec(d.forkedFrom) && isStr(d.forkedFrom.sharedId)) {
    emit("doc.forkedFrom", "forkedFrom", self, { kind: "shared", id: d.forkedFrom.sharedId }, {
      crossesBoundary: true,
      // 作者の名前・メールは関係に流さない（受け渡しの照合に要るのは ID・ハッシュ・日時だけ）
      attrs: pick(d.forkedFrom, ["hash", "forkedAt"]),
    });
  }

  // ── doc.importSource ──
  if (want("doc.importSource") && isRec(d.importSource) && isStr(d.importSource.contentHash)) {
    emit("doc.importSource", "importedFrom", self, { kind: "import", contentHash: d.importSource.contentHash }, {
      crossesBoundary: true,
      attrs: pick(d.importSource, ["path", "importedAt"]),
    });
  }

  // ── doc.sourceUrl / sourcePdfFileId / sourceDocumentFileId / sourceTextFileId ──
  if (want("doc.sourceUrl") && isStr(d.sourceUrl)) {
    emit("doc.sourceUrl", "primarySource", self, { kind: "external", url: d.sourceUrl }, {
      attrs: pick(d, ["sourceTitle", "sourceFetchedAt"]),
    });
  }
  if (want("doc.sourcePdfFileId") && isStr(d.sourcePdfFileId)) {
    emit("doc.sourcePdfFileId", "primarySource", self, { kind: "asset", id: d.sourcePdfFileId, assetKind: "pdf" }, {
      attrs: pick(d, ["sourcePdfName"]),
    });
  }
  if (want("doc.sourceDocumentFileId") && isStr(d.sourceDocumentFileId)) {
    emit(
      "doc.sourceDocumentFileId",
      "primarySource",
      self,
      { kind: "asset", id: d.sourceDocumentFileId, assetKind: "document" },
      { attrs: pick(d, ["sourceDocumentName"]) },
    );
  }
  if (want("doc.sourceTextFileId") && isStr(d.sourceTextFileId)) {
    emit("doc.sourceTextFileId", "primarySource", self, { kind: "asset", id: d.sourceTextFileId, assetKind: "text" });
  }

  // ── doc.citedAssetFileIds（"url:<URL>" の形は external） ──
  for (const v of want("doc.citedAssetFileIds") ? asArray(d.citedAssetFileIds) : []) {
    if (!isStr(v)) continue;
    const p = parseExternalSource(v);
    if (p && p.kind === "url" && p.key) {
      emit("doc.citedAssetFileIds", "cites", self, { kind: "external", url: p.key }, { attrs: { rawId: v } });
    } else {
      emit("doc.citedAssetFileIds", "cites", self, { kind: "asset", id: v });
    }
  }

  // ── doc.partOfPlanNoteId ──
  if (want("doc.partOfPlanNoteId") && isStr(d.partOfPlanNoteId)) {
    emit("doc.partOfPlanNoteId", "partOfPlan", self, { kind: "note", id: d.partOfPlanNoteId });
  }

  // ── doc.noteContexts（フォルダ。trim・重複除去は読み手の仕事） ──
  for (const v of want("doc.noteContexts") ? asArray(d.noteContexts) : []) {
    if (isStr(v)) emit("doc.noteContexts", "inFolder", self, { kind: "folder", name: v });
  }

  // ── doc.sharedRef ──
  if (want("doc.sharedRef") && isRec(d.sharedRef) && isStr(d.sharedRef.id)) {
    const s = d.sharedRef;
    const sharedId = s.id as string;
    emit("doc.sharedRef", "sharedAs", self, { kind: "shared", id: sharedId }, {
      crossesBoundary: true,
      attrs: {
        ...pick(s, ["hash", "sharedAt", "bodyHash"]),
        ...(s.type !== undefined ? { entryType: s.type } : {}),
      },
    });
  }

  // ── doc.noteLinks ──
  for (const link of want("doc.noteLinks") ? asArray(d.noteLinks) : []) {
    if (!isRec(link) || !isStr(link.targetNoteId)) continue;
    const from: RelationRef = isStr(link.sourceBlockId)
      ? { kind: "block", noteId, id: link.sourceBlockId }
      : self;
    emit("doc.noteLinks", "noteLink", from, { kind: "note", id: link.targetNoteId }, {
      attrs: link.type !== undefined ? { linkType: link.type } : {},
    });
  }

  // ── page.provLinks ──
  if (want("page.provLinks")) eachPage((page, pageIndex) => {
    for (const link of asArray(page.provLinks)) {
      if (!isRec(link)) continue;
      const crossNote = isStr(link.targetNoteId) && link.targetNoteId !== noteId;
      let to: RelationRef | null = null;
      if (isStr(link.targetNoteId)) {
        to = isStr(link.targetBlockId)
          ? { kind: "block", noteId: link.targetNoteId, id: link.targetBlockId }
          : { kind: "note", id: link.targetNoteId };
      } else if (isStr(link.targetBlockId)) {
        to = { kind: "block", noteId, id: link.targetBlockId };
      }
      if (!to) continue;
      const from: RelationRef = isStr(link.sourceBlockId)
        ? { kind: "block", noteId, id: link.sourceBlockId }
        : self;
      const by =
        link.createdBy === "human" || link.createdBy === "ai" || link.createdBy === "system"
          ? link.createdBy
          : undefined;
      emit("page.provLinks", "provLink", from, to, {
        pageIndex,
        by,
        attrs: {
          ...pick(link, [
            "id",
            "targetNoteId",
            "targetBlockId",
            "targetEntityId",
            "targetNoteTitle",
            "targetStepTitle",
            "targetEntityLabel",
            "createdBy",
          ]),
          ...(link.type !== undefined ? { linkType: link.type } : {}),
          ...(crossNote ? { crossNote: true } : {}),
        },
      });
    }
  });

  // ── page.knowledgeLinks ──
  if (want("page.knowledgeLinks")) eachPage((page, pageIndex) => {
    for (const link of asArray(page.knowledgeLinks)) {
      if (!isRec(link) || !isStr(link.targetNoteId)) continue;
      const { ref, prefixed } = refFromId(link.targetNoteId);
      const from: RelationRef = isStr(link.sourceBlockId)
        ? { kind: "block", noteId, id: link.sourceBlockId }
        : self;
      const by =
        link.createdBy === "human" || link.createdBy === "ai" || link.createdBy === "system"
          ? link.createdBy
          : undefined;
      emit("page.knowledgeLinks", "knowledgeLink", from, ref, {
        pageIndex,
        by,
        attrs: {
          ...pick(link, ["id", "targetBlockId", "targetNoteTitle", "targetStepTitle", "targetEntityLabel", "createdBy"]),
          ...(link.type !== undefined ? { linkType: link.type } : {}),
          ...(prefixed ? { rawId: link.targetNoteId } : {}),
        },
      });
    }
  });

  // ── page.links（古い形。version 1） ──
  if (want("page.links")) eachPage((page, pageIndex) => {
    for (const link of asArray(page.links)) {
      if (!isRec(link)) continue;
      let to: RelationRef | null = null;
      if (isStr(link.targetNoteId)) {
        to = isStr(link.targetBlockId)
          ? { kind: "block", noteId: link.targetNoteId, id: link.targetBlockId }
          : { kind: "note", id: link.targetNoteId };
      } else if (isStr(link.targetBlockId)) {
        to = { kind: "block", noteId, id: link.targetBlockId };
      }
      if (!to) continue;
      const from: RelationRef = isStr(link.sourceBlockId)
        ? { kind: "block", noteId, id: link.sourceBlockId }
        : self;
      let attrs: Rec = {};
      try {
        attrs = structuredClone(link) as Rec;
      } catch {
        attrs = pick(link, ["id", "type", "layer", "sourceBlockId", "targetBlockId", "targetNoteId"]);
      }
      emit("page.links", "legacyLink", from, to, { pageIndex, attrs });
    }
  });

  // ── page.tableMeta[blockId].noteLinks / page.indexTables[blockId]（行 → ノート） ──
  const rowNotes = (
    site: "page.tableMeta.noteLinks" | "page.indexTables",
    pick_: (page: Rec) => Rec,
    linksOf: (v: unknown) => Rec,
  ) => {
    if (!want(site)) return;
    eachPage((page, pageIndex) => {
      for (const [tableBlockId, v] of Object.entries(pick_(page))) {
        for (const [key, target] of Object.entries(linksOf(v))) {
          if (!isStr(target)) continue;
          emit(site, "rowNote", { kind: "row", noteId, tableBlockId, key }, { kind: "note", id: target }, { pageIndex });
        }
      }
    });
  };
  rowNotes("page.tableMeta.noteLinks", (p) => asRec(p.tableMeta), (m) => asRec(asRec(m).noteLinks));
  rowNotes("page.indexTables", (p) => asRec(p.indexTables), (m) => asRec(m));

  // ── page.tableMeta[blockId].source（と derivation） ──
  // attrs.tableIndex は Object.entries(page.tableMeta) の中の位置（読み手が表ごとの順を戻すのに使う）
  if (want("page.tableMeta.source")) eachPage((page, pageIndex) => {
    for (const [tableIndex, [blockId, meta]] of Object.entries(asRec(page.tableMeta)).entries()) {
      const src = asRec(asRec(meta).source);
      if (!isStr(src.fileId)) continue;
      emit("page.tableMeta.source", "tableSource", { kind: "block", noteId, id: blockId }, { kind: "asset", id: src.fileId }, {
        pageIndex,
        attrs: {
          tableIndex,
          ...pick(src, ["fileName", "importedAt"]),
          ...(src.kind !== undefined ? { sourceKind: src.kind } : {}),
        },
      });
    }
  });
  if (want("page.tableMeta.source.derivation")) eachPage((page, pageIndex) => {
    for (const [tableIndex, [blockId, meta]] of Object.entries(asRec(page.tableMeta)).entries()) {
      const der = asRec(asRec(asRec(meta).source).derivation);
      if (!isStr(der.fromFileId)) continue;
      emit(
        "page.tableMeta.source.derivation",
        "tableSource",
        { kind: "block", noteId, id: blockId },
        { kind: "asset", id: der.fromFileId },
        {
          pageIndex,
          attrs: {
            tableIndex,
            ...pickStrNum(der, [["fromFileName", "fromFileName"], ["createdAt", "createdAt"], ["kind", "derivationKind"]]),
          },
        },
      );
    }
  });

  // ── page.memoQuotes ──
  if (want("page.memoQuotes")) eachPage((page, pageIndex) => {
    for (const [blockId, q] of Object.entries(asRec(page.memoQuotes))) {
      const quote = asRec(q);
      if (!isStr(quote.captureId)) continue;
      emit("page.memoQuotes", "quotesMemo", { kind: "block", noteId, id: blockId }, { kind: "memo", id: quote.captureId }, {
        pageIndex,
        attrs: pick(quote, ["quotedAt"]),
      });
    }
  });

  // ── wikiMeta ──
  // wikiMeta の欄は、読む site が 1 つでもあるときだけ読む（getter のある文書でも触らない）
  const wikiSites: readonly RelationSite[] = [
    "wikiMeta.derivedFromNotes",
    "wikiMeta.derivedFromClaims",
    "wikiMeta.derivedFromChats",
    "wikiMeta.citedKnowledgeIds",
    "wikiMeta.topicIds",
    "wikiMeta.conflictsWith",
    "wikiMeta.relatedAtoms",
    "wikiMeta.reconciledWith",
  ];
  const wm = wikiSites.some(want) ? asRec(d.wikiMeta) : {};
  // 各欄は、その site を読むときだけ読む
  const wmField = (site: RelationSite, key: string): unknown => (want(site) ? ownGet(wm, key) : undefined);
  for (const v of asArray(wmField("wikiMeta.derivedFromNotes", "derivedFromNotes"))) {
    if (!isStr(v)) continue;
    const { ref, prefixed } = refFromId(v);
    emit("wikiMeta.derivedFromNotes", "source", self, ref, { attrs: prefixed ? { rawId: v } : {} });
  }
  const plainIds = (site: RelationSite, type: RelationType, value: unknown) => {
    for (const v of asArray(value)) {
      if (isStr(v)) emit(site, type, self, { kind: "note", id: v });
    }
  };
  plainIds("wikiMeta.derivedFromClaims", "abstractedFrom", wmField("wikiMeta.derivedFromClaims", "derivedFromClaims"));
  for (const v of asArray(wmField("wikiMeta.derivedFromChats", "derivedFromChats"))) {
    if (isStr(v)) emit("wikiMeta.derivedFromChats", "fromChat", self, { kind: "chat", id: v });
  }
  plainIds("wikiMeta.citedKnowledgeIds", "citedKnowledge", wmField("wikiMeta.citedKnowledgeIds", "citedKnowledgeIds"));
  plainIds("wikiMeta.topicIds", "memberOf", wmField("wikiMeta.topicIds", "topicIds"));

  // 文字列、またはオブジェクト（ID の欄 atomId を型で確かめて読み、残りは attrs）
  const atomRefs = (site: RelationSite, type: RelationType, value: unknown) => {
    for (const v of asArray(value)) {
      if (isStr(v)) {
        emit(site, type, self, { kind: "note", id: v });
      } else if (isRec(v) && isStr(v.atomId)) {
        const { atomId, ...rest } = v;
        emit(site, type, self, { kind: "note", id: atomId }, { attrs: rest });
      }
    }
  };
  atomRefs("wikiMeta.conflictsWith", "conflictsWith", wmField("wikiMeta.conflictsWith", "conflictsWith"));
  atomRefs("wikiMeta.relatedAtoms", "relatedTo", wmField("wikiMeta.relatedAtoms", "relatedAtoms"));
  atomRefs("wikiMeta.reconciledWith", "reconciledWith", wmField("wikiMeta.reconciledWith", "reconciledWith"));

  // ── documentProvenance ──
  const wantUsed = want("documentProvenance.activities.used");
  const wantPaper = want("documentProvenance.revisions.paperInputs");
  const wantVoice = want("documentProvenance.revisions.voiceInputs");
  const prov = wantUsed || wantPaper || wantVoice ? asRec(d.documentProvenance) : {};
  for (const act of wantUsed ? asArray(prov.activities) : []) {
    if (!isRec(act)) continue;
    for (const v of asArray(act.used)) {
      if (!isStr(v)) continue;
      const { ref, prefixed } = refFromId(v);
      emit("documentProvenance.activities.used", "editUsed", self, ref, {
        attrs: {
          ...(act.id !== undefined ? { activityId: act.id } : {}),
          ...(prefixed ? { rawId: v } : {}),
        },
      });
    }
  }
  for (const [site, field, inputKind] of [
    ["documentProvenance.revisions.paperInputs", "paperInputs", "paper"],
    ["documentProvenance.revisions.voiceInputs", "voiceInputs", "voice"],
  ] as const) {
    if (!want(site)) continue;
    // attrs.revisionIndex は prov.revisions の中の位置（読み手が版ごとの順を戻すのに使う）
    for (const [revisionIndex, rev] of asArray(prov.revisions).entries()) {
      if (!isRec(rev)) continue;
      for (const rec of asArray(asRec(rev.summary)[field])) {
        if (!isRec(rec) || !isStr(rec.sourceFileId)) continue;
        emit(site, "editInput", self, { kind: "asset", id: rec.sourceFileId }, {
          attrs: {
            revisionIndex,
            ...(rev.id !== undefined ? { revisionId: rev.id } : {}),
            inputKind,
            ...pick(rec, ["blockId"]),
          },
        });
      }
    }
  }

  // ── ブロックの中身（全ページのブロックを children まで 1 回歩き、site 順に出す） ──
  if (opts.blockContents === false || !BLOCK_SITES.some(want)) return out;
  const blockBuckets = collectBlockRelations(noteId, asArray(d.pages), self);
  for (const site of BLOCK_SITES) {
    if (!want(site)) continue;
    for (const r of blockBuckets.get(site) ?? []) {
      emit(site, r.type, r.from, r.to, { pageIndex: r.pageIndex, crossesBoundary: r.crossesBoundary, attrs: r.attrs });
    }
  }

  return out;
}

// ──────────────────────────────────────────────
// ブロックの中身（page.blocks を children まで歩いて読む）
// ──────────────────────────────────────────────

/** props.url を読むブロックの種類（extractMediaFromBlocks と同じ） */
const URL_BLOCK_TYPES = new Set(["image", "video", "audio", "file", "pdf", "bookmark"]);

/** 出す順（RELATION_SITE_VALUES の末尾と同じ並び） */
const BLOCK_SITES: readonly RelationSite[] = [
  "block.props.url",
  "block.inlineLink",
  "block.inlineImage",
  "block.dataTable.source",
  "block.dataTable.source.derivation",
  "block.meetingTranscript.fileId",
  "block.meetingTranscript.notes",
  "block.chart.assetSources",
  "block.chart.series",
  "block.mcpApp.snapshotFileId",
  "block.mcpApp.htmlFileId",
  "block.python.output.image",
  "block.sharedCitation",
];

type PendingRelation = {
  type: RelationType;
  from: RelationRef;
  to: RelationRef;
  pageIndex: number;
  crossesBoundary?: boolean;
  attrs: Rec;
};

/** props.memoNoteIds（JSON 文字列の ID 配列）を読む。壊れていれば空 */
function parseIdListProp(raw: unknown): string[] {
  if (typeof raw !== "string" || !raw) return [];
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) ? v.filter(isStr) : [];
  } catch {
    return [];
  }
}

/** 値が文字列か数値の欄だけを写す（オブジェクトをそのまま流さない） */
function pickStrNum(obj: Rec, keys: [from: string, to: string][]): Rec {
  const out: Rec = {};
  for (const [k, as] of keys) {
    const v = ownGet(obj, k);
    if (typeof v === "string" || typeof v === "number") ownSet(out, as, v);
  }
  return out;
}

/** 文字列・数値の欄だけを写す（人の情報を含みうる入れ物をそのまま流さない） */
function pickScalars(obj: Rec, map: [from: string, to: string][]): Rec {
  const out: Rec = {};
  for (const [k, as] of map) {
    const v = ownGet(obj, k);
    if (typeof v === "string" || typeof v === "number") ownSet(out, as, v);
  }
  return out;
}

/**
 * 全ページのブロックを前順（親 → 子）に歩き、site ごとの入れ物に貯めて返す。
 * 呼び出し側が BLOCK_SITES の順に emit する（出力の順は site 順 → ページ順 → 歩いた順）。
 * children は全ブロック種で辿る。配列でない・オブジェクトでない要素は飛ばす。例外は投げない
 */
function collectBlockRelations(
  noteId: string,
  pages: unknown[],
  self: RelationRef,
): Map<RelationSite, PendingRelation[]> {
  const buckets = new Map<RelationSite, PendingRelation[]>();

  pages.forEach((page, pageIndex) => {
    if (!isRec(page) || !Array.isArray(page.blocks)) return;
    // 前順の歩きを、明示のスタックで行う（深い入れ子でも呼び出しの深さを使わない）
    const stack: { block: Rec; path: number[] }[] = [];
    for (let i = page.blocks.length - 1; i >= 0; i--) {
      const b: unknown = page.blocks[i];
      if (isRec(b)) stack.push({ block: b, path: [i] });
    }
    while (stack.length > 0) {
      const { block, path } = stack.pop()!;
      visitBlock(block, path, pageIndex);
      const children = block.children;
      if (Array.isArray(children)) {
        for (let i = children.length - 1; i >= 0; i--) {
          const c: unknown = children[i];
          if (isRec(c)) stack.push({ block: c, path: [...path, i] });
        }
      }
    }
  });

  function visitBlock(block: Rec, path: number[], pageIndex: number): void {
    const from: RelationRef = isStr(block.id) ? { kind: "block", noteId, id: block.id } : self;
    const blockType = isStr(block.type) ? block.type : undefined;
    const props = asRec(block.props);

    const put = (
      site: RelationSite,
      type: RelationType,
      to: RelationRef,
      extra: Rec = {},
      crossesBoundary = false,
    ) => {
      const attrs: Rec = { ...(blockType !== undefined ? { blockType } : {}), blockPath: [...path], ...extra };
      let list = buckets.get(site);
      if (!list) buckets.set(site, (list = []));
      list.push({ type, from, to, pageIndex, ...(crossesBoundary ? { crossesBoundary } : {}), attrs });
    };

    // ── props.url（素材のブロック） ──
    if (blockType !== undefined && URL_BLOCK_TYPES.has(blockType) && isStr(props.url)) {
      put("block.props.url", "embedsMedia", { kind: "url", url: props.url });
    }

    // ── 行内要素（本文・表のセル）: link の href と inlineImage の fileId ──
    // direct: extractMediaFromBlocks が見る位置（block.content 配列の直下・表のセルの直下）だけ true
    const emitInline = (el: Rec, direct: boolean) => {
      const extra: Rec = direct ? { direct: true } : {};
      if (el.type === "link" && isStr(el.href)) {
        put("block.inlineLink", "linksTo", { kind: "url", url: el.href }, extra);
      }
      if (el.type === "inlineImage") {
        const fileId = asRec(el.props).fileId;
        if (isStr(fileId)) put("block.inlineImage", "embedsMedia", { kind: "asset", id: fileId }, extra);
      }
    };
    // role: "top" = block.content 自身（表の中身）／"cell" = その直下の表のセル／"other" = それ以外
    // 辿り方は collectInlineImageFileIdsFromBlocks の visitInline と同じ
    const visit = (el: unknown, direct: boolean, role: "top" | "cell" | "other", depth: number): void => {
      if (!el || typeof el !== "object" || depth > 500) return;
      if (Array.isArray(el)) {
        for (const x of el) visit(x, false, "other", depth + 1);
        return;
      }
      const o = el as Rec;
      emitInline(o, direct);
      if (Array.isArray(o.content)) {
        for (const x of o.content) visit(x, role === "cell", "other", depth + 1);
      }
      if (Array.isArray(o.rows)) {
        for (const row of o.rows) {
          const cells = isRec(row) ? row.cells : undefined;
          if (!Array.isArray(cells)) continue;
          for (const cell of cells) {
            if (role === "top") {
              if (Array.isArray(cell)) for (const x of cell) visit(x, true, "other", depth + 1);
              else visit(cell, false, "cell", depth + 1);
            } else {
              visit(cell, false, "other", depth + 1);
            }
          }
        }
      }
    };
    const content = block.content;
    if (Array.isArray(content)) {
      for (const x of content) visit(x, !Array.isArray(x), "other", 1);
    } else {
      visit(content, false, "top", 0);
    }

    // ── dataTable ──
    if (blockType === "dataTable") {
      let src: ReturnType<typeof parseDataTableSource> = null;
      try {
        src = parseDataTableSource(props.source);
      } catch {
        src = null;
      }
      if (src) {
        const s = src as unknown as Rec;
        if (isStr(s.fileId)) {
          put("block.dataTable.source", "tableSource", { kind: "asset", id: s.fileId }, {
            ...pickStrNum(s, [["fileName", "fileName"], ["importedAt", "importedAt"], ["kind", "sourceKind"]]),
          });
        }
        const der = asRec(s.derivation);
        if (isStr(der.fromFileId)) {
          put("block.dataTable.source.derivation", "tableSource", { kind: "asset", id: der.fromFileId }, {
            ...pick(der, ["fromFileName", "createdAt"]),
            ...(der.kind !== undefined ? { derivationKind: der.kind } : {}),
          });
        }
      }
    }

    // ── meetingTranscript ──
    if (blockType === "meetingTranscript") {
      if (isStr(props.fileId)) put("block.meetingTranscript.fileId", "transcribes", { kind: "asset", id: props.fileId });
      // 議事録（minutesNoteId・文字列）→ メモ（memoNoteIds・JSON 文字列の配列）の順
      if (isStr(props.minutesNoteId)) {
        put("block.meetingTranscript.notes", "recordingNote", { kind: "note", id: props.minutesNoteId }, { role: "minutes" });
      }
      for (const id of parseIdListProp(props.memoNoteIds)) {
        put("block.meetingTranscript.notes", "recordingNote", { kind: "note", id }, { role: "memo" });
      }
    }

    // ── chart ──
    if (blockType === "chart") {
      let config: ReturnType<typeof parseChartBlockConfig> | null = null;
      try {
        config = parseChartBlockConfig(String(props.config ?? ""), String(props.sourceBlockId ?? ""));
      } catch {
        config = null;
      }
      if (config) {
        let fileIds: string[] = [];
        try {
          fileIds = collectChartAssetFileIds(config);
        } catch {
          fileIds = [];
        }
        for (const fileId of fileIds) {
          if (isStr(fileId)) put("block.chart.assetSources", "chartSource", { kind: "asset", id: fileId });
        }
        for (const s of Array.isArray(config.series) ? config.series : []) {
          const key = isRec(s) ? s.sourceBlockId : undefined;
          if (!isStr(key)) continue;
          const id = assetFileIdFromKey(key);
          if (id) put("block.chart.series", "chartSource", { kind: "asset", id }, { rawId: key });
        }
      }
    }

    // ── mcpApp ──
    // shared-blob: は共有の置き場の参照で、手元の素材の id ではない（フォークで取り込めなかった残り）。つながりに数えない
    if (blockType === "mcpApp" && isStr(props.snapshotFileId) && !props.snapshotFileId.startsWith("shared-blob:")) {
      put("block.mcpApp.snapshotFileId", "snapshot", { kind: "asset", id: props.snapshotFileId });
    }
    // 自作の HTML を素材として保存したもの（ブロックが id で参照するだけ。snapshot の次に出す）
    if (blockType === "mcpApp" && isStr(props.htmlFileId) && !(props.source === "html" && props.htmlFileId.startsWith("shared-blob:"))) {
      put("block.mcpApp.htmlFileId", "embedsMedia", { kind: "asset", id: props.htmlFileId });
    }
    // Python ブロックの残した結果（props.output）が指す図。検証に通る output だけ（共有の置き場の参照 shared-blob: は数えない）
    if (blockType === "python") {
      for (const id of pythonOutputImageIds(props.output)) {
        if (!id.startsWith("shared-blob:")) put("block.python.output.image", "embedsMedia", { kind: "asset", id });
      }
    }

    // ── sharedCitation（相手のハッシュ・日時・種別だけ。作者名などは流さない） ──
    if (blockType === "sharedCitation" && isStr(props.sharedId)) {
      put(
        "block.sharedCitation",
        "citesShared",
        { kind: "shared", id: props.sharedId },
        pickScalars(props, [
          ["citedHash", "hash"],
          ["citedAt", "citedAt"],
          ["entryType", "entryType"],
        ]),
        true,
      );
    }
  }

  return buckets;
}
