// PROV-JSON-LD エクスポート機能
// ノート（ページ）単位で W3C PROV-JSON-LD 準拠のファイルをダウンロードする
// 仕様: https://www.w3.org/submissions/2024/SUBM-prov-jsonld-20240825/

import type { ProvJsonLd, ProvJsonLdNode } from "../prov-generator";
import type { DocumentProvenanceBundle } from "../document-provenance/prov-output";
import { buildDocumentProvenanceBundle } from "../document-provenance/prov-output";
import type { DocumentProvenance } from "../document-provenance/types";
import type {
  AtomType,
  ClaimRole,
  HypothesisStatus,
  ProcedureContext,
  SynthesisMode,
  WikiKind,
} from "../../lib/document-types";
import { downloadBlob } from "../../lib/download-file";
import { parseExternalSource } from "../network-graph/external-source";
import type { BlockLink } from "../block-link/link-types";
import { ownSet, ownTable } from "../../lib/own-table";

// ── W3C PROV-JSON-LD 出力型 ──

export type W3CProvNode = {
  "@type": string;
  "@id": string;
  // @language は付けない: ノート言語を確実に判定できないため、誤った言語タグ
  // (例: 日本語テキストに @language:"en") を付けるより無タグの方が正しい。
  label?: { "@value": string }[];
  [key: string]: any;
};

export type W3CProvDocument = {
  // 1 要素目: ローカル @context（prefix + 使用する PROV 用語の定義を inline 化）
  // 2 要素目: openprovenance のリモート context（権威的な解決元として保持）
  "@context": [Record<string, any>, string];
  "@graph": W3CProvNode[];
};

// ── @type 変換マップ ──

const TYPE_MAP: Record<string, string> = ownTable({
  "prov:Entity": "Entity",
  "prov:Activity": "Activity",
  "prov:Agent": "Agent",
});

// ── Graphium 内部形式 → W3C PROV-JSON-LD 変換 ──

/** ラベル文字列を W3C 形式のラベル配列に変換。
 *  言語タグは付けない（ノート言語を確実に判定できず、誤タグは無タグより有害なため）。 */
export function toW3CLabel(text: string): { "@value": string }[] {
  return [{ "@value": text }];
}

/**
 * ソース ID（derivedFromNotes / citedKnowledgeIds / derivedFromClaims に入る ID）を
 * PROV Entity の @id に解決する。
 *
 * - `pdf:` / `url:` / `document:` / `chat:` / `memo:` プレフィックス付き → 型付き外部ソースノード
 *   （来歴ビューの parseExternalSource と同じ解決規則。`graphium:note/document:<id>` の
 *   ような不正参照を防ぐ）
 * - それ以外 → 通常ノート参照
 *
 * `declare` は参照先 Entity を宣言するための最小ノード。これを @graph に積むことで
 * Derivation.usedEntity が宙に浮く（dangling reference）のを防ぐ。
 */
export function resolveSourceEntity(id: string): { usedEntity: string; declare: W3CProvNode } {
  const ext = parseExternalSource(id);
  if (ext) {
    const usedEntity = `graphium:${ext.kind}/${encodeURIComponent(ext.key)}`;
    return {
      usedEntity,
      declare: {
        "@type": "Entity",
        "@id": usedEntity,
        label: toW3CLabel(ext.key),
        "graphium:sourceKind": ext.kind,
      },
    };
  }
  const usedEntity = `graphium:note/${encodeURIComponent(id)}`;
  return {
    usedEntity,
    declare: {
      "@type": "Entity",
      "@id": usedEntity,
      label: toW3CLabel(id),
      // このエクスポートはノート単位なので、派生元ノートの実体は別ファイルにある。
      // 参照を解決可能にするための外部スタブであることを示す。
      "graphium:external": true,
    },
  };
}

/** graphium: プレフィックス付きの拡張プロパティを抽出 */
export function extractExtensionProps(node: ProvJsonLdNode): Record<string, any> {
  const SKIP_KEYS = new Set(["graphium:blockId", "graphium:sampleId", "graphium:entityType", "graphium:attributes"]);
  const ext: Record<string, any> = {};
  for (const [key, value] of Object.entries(node)) {
    if (key.startsWith("graphium:") && !SKIP_KEYS.has(key)) {
      ownSet(ext, key, value);
    }
  }
  return ext;
}

/** idPrefix から blank node 用のキーを作る（英数字以外は "_" に畳む）。
 *  例: "graphium:note/abc/" → "note_abc" */
function prefixKeyOf(idPrefix: string): string {
  return idPrefix
    .replace(/^graphium:/, "")
    .replace(/[^A-Za-z0-9]+/g, "_")
    .replace(/^_+|(?<!_)_+$/g, "");
}

/** Content Provenance の @graph ノードを W3C 形式に変換し、関係を分離。
 *
 *  opts.idPrefix: ノード @id・全参照・関係ノードの @id を前置する（複数ノートを
 *  1 つの書き出しに並置しても衝突しないようにする）。blank node は
 *  `_:<prefixKey>_usage_…` の形。省略時は従来どおり。
 *  opts.noteIri: Activity / Entity に dcterms:isPartOf を付ける。 */
export function convertContentProvenance(
  provDoc: ProvJsonLd,
  opts?: { idPrefix?: string; noteIri?: string },
): W3CProvNode[] {
  const idPrefix = opts?.idPrefix ?? "";
  const noteIri = opts?.noteIri;
  const pid = (id: string): string => `${idPrefix}${id}`;
  // blank node は "_:" の直後にキーを差し込む（前置時のみ）
  const bkey = idPrefix ? `${prefixKeyOf(idPrefix)}_` : "";
  const w3cNodes: W3CProvNode[] = [];

  for (const node of provDoc["@graph"]) {
    const w3cType = TYPE_MAP[node["@type"]] ?? node["@type"];

    // ノード本体
    const w3cNode: W3CProvNode = {
      "@type": w3cType,
      "@id": pid(node["@id"]),
      label: toW3CLabel(node["rdfs:label"]),
    };

    // rdfs:comment（キャプション・手順の自由記述）: 値があるときだけ通す
    const comment = (node as any)["rdfs:comment"];
    if (typeof comment === "string" && comment !== "") {
      w3cNode["rdfs:comment"] = comment;
    }

    // ノートへの所属（内容ノードのみ。関係ノードは対象外）
    if (noteIri && (w3cType === "Activity" || w3cType === "Entity")) {
      w3cNode["dcterms:isPartOf"] = { "@id": noteIri };
    }

    // Entity サブタイプ（MatPROV 互換: material / tool）
    if (node["graphium:entityType"]) {
      w3cNode["type"] = [{ "@value": node["graphium:entityType"] }];
    }

    // graphium:blockId → 拡張プロパティとして保持
    if (node["graphium:blockId"]) {
      w3cNode["graphium:blockId"] = node["graphium:blockId"];
    }
    if (node["graphium:sampleId"]) {
      w3cNode["graphium:sampleId"] = node["graphium:sampleId"];
    }

    // prov:wasInformedBy（段階チェーン専用）→ 直接プロパティとして出す
    // （Communication への reify はしない。W3C PROV-JSON-LD は shorthand として許容）。
    if (node["prov:wasInformedBy"] && node["prov:wasInformedBy"].length > 0) {
      w3cNode["prov:wasInformedBy"] = node["prov:wasInformedBy"].map((ref) => ({ "@id": pid(ref["@id"]) }));
    }

    // graphium:attributes → 拡張プロパティとして保持
    if (node["graphium:attributes"] && node["graphium:attributes"].length > 0) {
      w3cNode["graphium:attributes"] = node["graphium:attributes"].map((attr) => {
        const attrComment = (attr as any)["rdfs:comment"];
        return {
          label: toW3CLabel(attr["rdfs:label"]),
          ...(attr["graphium:blockId"] ? { "graphium:blockId": attr["graphium:blockId"] } : {}),
          ...(typeof attrComment === "string" && attrComment !== "" ? { "rdfs:comment": attrComment } : {}),
        };
      });
    }

    // 自動生成の Activity の種別（graphium:Transcription / graphium:Calculation）。
    // 落とすと、書き出しを読む側が利用者の手順と見分けられない
    if (typeof node["prov:type"] === "string" && node["prov:type"] !== "") {
      w3cNode["prov:type"] = node["prov:type"];
    }

    // その他の graphium: 拡張プロパティ
    Object.assign(w3cNode, extractExtensionProps(node));

    // graphium:partOf は参照なので前置する（extractExtensionProps が素通しした値を上書き）
    if (idPrefix && Array.isArray(node["graphium:partOf"]) && node["graphium:partOf"].length > 0) {
      w3cNode["graphium:partOf"] = node["graphium:partOf"].map((ref) => ({ "@id": pid(ref["@id"]) }));
    }

    w3cNodes.push(w3cNode);

    // 埋め込み関係 → 分離した W3C 関係オブジェクトに変換
    if (node["prov:used"]) {
      for (const ref of node["prov:used"]) {
        w3cNodes.push({
          "@type": "Usage",
          "@id": `_:${bkey}usage_${node["@id"]}_${ref["@id"]}`,
          activity: pid(node["@id"]),
          entity: pid(ref["@id"]),
        });
      }
    }

    // wasGeneratedBy は配列（同一 Entity が複数 Activity に生成され得る）。
    // 各生成元 Activity ごとに Generation を 1 本ずつ分離する。
    if (node["prov:wasGeneratedBy"]) {
      for (const ref of node["prov:wasGeneratedBy"]) {
        w3cNodes.push({
          "@type": "Generation",
          "@id": `_:${bkey}generation_${node["@id"]}_${ref["@id"]}`,
          entity: pid(node["@id"]),
          activity: pid(ref["@id"]),
        });
      }
    }

    // wasDerivedFrom: execution Entity → plan Entity（Plan/Execution の派生関係）に加え、
    // ブロック間リンク由来（derived_from / reproduction_of / used・generated のフォールバック）も
    // 同じ配列に入る。後者は元の link.type を graphium:linkType として残す。
    if (node["prov:wasDerivedFrom"]) {
      for (const ref of node["prov:wasDerivedFrom"]) {
        // 改めた版（計算が書き戻したあとの表）は Derivation の一種の Revision で出す
        w3cNodes.push({
          "@type": ref["graphium:linkType"] === "revision_of" ? "Revision" : "Derivation",
          "@id": `_:${bkey}derivation_${node["@id"]}_${ref["@id"]}`,
          generatedEntity: pid(node["@id"]),
          usedEntity: pid(ref["@id"]),
          ...(ref["graphium:linkType"] ? { "graphium:linkType": ref["graphium:linkType"] } : {}),
        });
      }
    }
  }

  return w3cNodes;
}

/**
 * Document Provenance Bundle を W3C 形式に変換。
 *
 * tracker の rev_001 / edit_001 / agent_* はドキュメント毎の相対 ID なので、
 * 複数 Bundle（ノート + wiki 群の成長 Bundle）が同一エクスポートに同居すると、
 * flatten / SPARQL union 時に別ドキュメントのリビジョンが同一 IRI に合体する。
 * `idScope`（Bundle の @id）を前置して Bundle 間で一意な絶対 ID にする。
 * Activity の prov:used が参照するソースは Bundle 外の実体なのでスコープ化しない。
 */
export function convertDocumentProvenance(bundle: DocumentProvenanceBundle, idScope?: string): W3CProvNode[] {
  const scoped = (id: string) => (idScope ? `${idScope}/${id}` : id);
  const w3cNodes: W3CProvNode[] = [];
  // Activity の prov:used が参照するソース Entity の宣言スタブ（Bundle 内 dedup）
  const declaredSources = new Map<string, W3CProvNode>();

  for (const node of bundle["@graph"]) {
    const w3cType = TYPE_MAP[node["@type"]] ?? node["@type"];

    if (w3cType === "Agent") {
      const w3cNode: W3CProvNode = {
        // 装置・ロボットの書き手は prov:SoftwareAgent（人の書き出しで prov:Person を足すのと同じ作法）
        "@type": node["graphium:agentType"] === "instrument" ? (["Agent", "prov:SoftwareAgent"] as any) : "Agent",
        "@id": scoped(node["@id"]),
        label: toW3CLabel(node["rdfs:label"]),
      };
      if (node["graphium:agentType"]) {
        w3cNode["graphium:agentType"] = node["graphium:agentType"];
      }
      if (node["foaf:mbox"]) {
        w3cNode["foaf:mbox"] = node["foaf:mbox"];
      }
      w3cNodes.push(w3cNode);
    } else if (w3cType === "Activity") {
      const activityId = scoped(node["@id"]);
      const w3cNode: W3CProvNode = {
        "@type": "Activity",
        "@id": activityId,
      };
      if (node["graphium:editType"]) {
        w3cNode["graphium:editType"] = node["graphium:editType"];
      }
      if (node["prov:startedAtTime"]) {
        w3cNode["startTime"] = node["prov:startedAtTime"];
      }
      if (node["prov:endedAtTime"]) {
        w3cNode["endTime"] = node["prov:endedAtTime"];
      }
      w3cNodes.push(w3cNode);

      // Association 関係を分離
      if (node["prov:wasAssociatedWith"]) {
        w3cNodes.push({
          "@type": "Association",
          "@id": `_:assoc_${encodeURIComponent(activityId)}`,
          activity: activityId,
          agent: scoped(node["prov:wasAssociatedWith"]["@id"]),
        });
      }

      // Usage 関係を分離（Wiki 成長操作が取り込んだソース → prov:used）。
      // ソース ID は Bundle 外のノート / 外部ソースなので resolveSourceEntity で
      // 型付き @id に解決し、宣言スタブも Bundle 内に積む（dangling 防止）。
      if (node["prov:used"]) {
        for (const ref of node["prov:used"]) {
          const { usedEntity, declare } = resolveSourceEntity(ref["@id"]);
          w3cNodes.push({
            "@type": "Usage",
            "@id": `_:usage_${encodeURIComponent(activityId)}_${encodeURIComponent(ref["@id"])}`,
            activity: activityId,
            entity: usedEntity,
          });
          if (!declaredSources.has(usedEntity)) declaredSources.set(usedEntity, declare);
        }
      }
    } else if (w3cType === "Entity") {
      const entityId = scoped(node["@id"]);
      const w3cNode: W3CProvNode = {
        "@type": "Entity",
        "@id": entityId,
      };
      if (node["prov:generatedAtTime"]) {
        // xsd:dateTime として型付け（startTime/endTime と整合。無タグだと文字列扱い）
        w3cNode["prov:generatedAtTime"] = {
          "@value": node["prov:generatedAtTime"],
          "@type": "xsd:dateTime",
        };
      }
      if (node["graphium:summary"]) {
        w3cNode["graphium:summary"] = node["graphium:summary"];
      }
      if (node["graphium:driveRevisionId"]) {
        w3cNode["graphium:driveRevisionId"] = node["graphium:driveRevisionId"];
      }
      if (node["graphium:contentHash"]) {
        w3cNode["graphium:contentHash"] = node["graphium:contentHash"];
      }
      if (node["graphium:prevContentHash"]) {
        w3cNode["graphium:prevContentHash"] = node["graphium:prevContentHash"];
      }
      w3cNodes.push(w3cNode);

      // Generation 関係を分離
      if (node["prov:wasGeneratedBy"]) {
        w3cNodes.push({
          "@type": "Generation",
          "@id": `_:gen_${encodeURIComponent(entityId)}`,
          entity: entityId,
          activity: scoped(node["prov:wasGeneratedBy"]["@id"]),
        });
      }

      // Derivation 関係を分離
      if (node["prov:wasDerivedFrom"]) {
        w3cNodes.push({
          "@type": "Derivation",
          "@id": `_:deriv_${encodeURIComponent(entityId)}`,
          generatedEntity: entityId,
          usedEntity: scoped(node["prov:wasDerivedFrom"]["@id"]),
        });
      }
    }
  }

  // Usage が参照したソースの宣言スタブを最後にまとめて積む
  w3cNodes.push(...declaredSources.values());

  return w3cNodes;
}

/** openprovenance のリモート context（権威的な解決元） */
export const OPENPROVENANCE_CONTEXT_URL = "https://openprovenance.org/prov-jsonld/context.jsonld";

/** inline context の基本辞書。ノート書き出し・計画書き出しはこれに語彙を末尾追加して使う。
 *  既存キーは変えない（buildW3CProvJsonLd 単体の出力は不変）。 */
export const PROV_EXPORT_CONTEXT_BASE: Record<string, any> = {
  // 名前空間 prefix
  prov: "http://www.w3.org/ns/prov#",
  xsd: "http://www.w3.org/2001/XMLSchema#",
  rdf: "http://www.w3.org/1999/02/22-rdf-syntax-ns#",
  rdfs: "http://www.w3.org/2000/01/rdf-schema#",
  graphium: "https://kumagallium.github.io/Graphium/ns#",
  foaf: "http://xmlns.com/foaf/0.1/",
  dcterms: "http://purl.org/dc/terms/",
  // PROV 用語を inline 定義（openprovenance context と同じ意味）。
  // 末尾の remote context が権威的解決元（オンライン時はそちらが優先されるため
  // 出力の意味は不変）。inline 定義はファイルを自己記述的にし、リモート不在時の
  // 解決手がかりを残す目的。
  Entity: "prov:Entity",
  Activity: "prov:Activity",
  Agent: "prov:Agent",
  Bundle: "prov:Bundle",
  Usage: "prov:Usage",
  Generation: "prov:Generation",
  Derivation: "prov:Derivation",
  Association: "prov:Association",
  Attribution: "prov:Attribution",
  label: { "@id": "rdfs:label" },
  type: { "@id": "rdf:type", "@type": "@id" },
  activity: { "@id": "prov:activity", "@type": "@id" },
  entity: { "@id": "prov:entity", "@type": "@id" },
  agent: { "@id": "prov:agent", "@type": "@id" },
  usedEntity: { "@id": "prov:entity", "@type": "@id" },
  generatedEntity: { "@reverse": "prov:qualifiedDerivation", "@type": "@id" },
  startTime: { "@id": "prov:startedAtTime", "@type": "xsd:dateTime" },
  endTime: { "@id": "prov:endedAtTime", "@type": "xsd:dateTime" },
};

/**
 * Graphium 内部形式を W3C PROV-JSON-LD 準拠ドキュメントに変換
 */
export type WikiEntityInfo = {
  /** wiki ファイルの内部 ID。タイトルは一意でない（同名 wiki は実運用で発生する）
   *  ため、成長 Bundle の @id と graphium:noteId の一意キーとして使う。
   *  未指定時はタイトルにフォールバック（テスト・後方互換用）。 */
  id?: string;
  title: string;
  kind: WikiKind | string;
  status: string;
  generatedAt: string;
  model: string;
  derivedFromNotes: string[];
  /** Cmd-K verb 取り込み（R2 / PR3）で引用・精査した知見/洞察ノートの ID（PR4 / L2）。
   *  これらを wasDerivedFrom（Derivation）として PROV グラフに出す。 */
  citedKnowledgeIds?: string[];
  /** Atom (Insights) が抽象化した元 Claim/Concept ノートの ID（atom のみ）。
   *  Atom の上流はこの lane に入るため、export に出さないと Atom が来歴エッジを
   *  持たない孤児になる。app 内グラフ（atomize エッジ）と揃えるため Derivation を出す。 */
  derivedFromClaims?: string[];
  /** チャット由来の派生元 ID（`WikiMeta.derivedFromChats`）。
   *  現状の ingest 経路は `chat:` prefix で derivedFromNotes に入れるため
   *  通常は空だが、型契約を揃えて lane の取りこぼしを無くす。 */
  derivedFromChats?: string[];
  /** Wiki 自身の編集来歴（Layer 1）。ingest / merge / cross-update /
   *  regenerate / atomize のリビジョン連鎖 = 知識の成長過程。
   *  与えられた場合は named Bundle として export に同梱する。 */
  documentProvenance?: DocumentProvenance;
  // Phase 4 (PR-B7): 提案 v4 Phase 1 の意味的な型を PROV-JSON-LD に持ち出す。
  // 内部識別子はそのまま emit する（UI ラベル "Insights" / "Ideas" は表示層の話で、
  // データ上は atomType / synthesisMode を保持し続ける）。
  /** Atom (Insights) の推論的役割。`kind: "atom"` のときに意味を持つ */
  atomType?: AtomType;
  /** Synthesis (Ideas) の推論モード。`kind: "synthesis"` のときに意味を持つ */
  synthesisMode?: SynthesisMode;
  /** Synthesis の検証状態（特に abductive 型で意味がある） */
  hypothesisStatus?: HypothesisStatus;
  /** Claim の研究プロセス役割（複数可） */
  claimRole?: ClaimRole[];
  /** Claim の抽象度レベル（principle / finding / bridge） */
  level?: "principle" | "finding" | "bridge";
  /** 自己評価された確度（0.0–1.0） */
  confidence?: number;
  /** Claim が依存する手順条件（reproducibility scaffold）。Claim 層のみ */
  procedureContext?: ProcedureContext;
  // 人が書く・確認する欄。値があるときだけ出す（空文字は出さない）。
  /** トピックの種類（topic のみ） */
  topicType?: string;
  /** Synthesis のテーマ */
  theme?: string;
  /** frame の確認状態（extracted / inferred / confirmed） */
  reviewState?: string;
  /** 判断 frame の理由。text は rdfs:comment、by は graphium:rationaleBy */
  rationale?: { text: string; by?: string };
  /** Asterism との紐付け。claimIri は owl:sameAs（Asterism 側の claim IRI）、evidenceIris は rdfs:seeAlso（1 件なら単値、複数なら配列）、typeSlug は graphium:asterismType */
  asterism?: { typeSlug?: string; evidenceIris?: string[]; claimIri?: string };
};

/**
 * Wiki の編集来歴から export 用に contentDiff（ブロック単位 before/after テキスト）
 * を落とす。監査用 diff は wiki ファイル本体に残っており、export の目的は
 * 成長系譜（activity 種別 / used / hash chain）なので、サイズだけ膨らむ
 * 本文差分は同梱しない。
 */
function stripContentDiff(prov: DocumentProvenance): DocumentProvenance {
  return {
    ...prov,
    revisions: prov.revisions.map((r) => ({
      ...r,
      summary: { ...r.summary, contentDiff: undefined },
    })),
  };
}

/**
 * 他ノート output 参照（cross-note informed_by リンク）を外部 Entity スタブ + 関係として emit する。
 *
 * ローカルの PROV グラフは自己完結（ノート単位で完結）させる設計のため、
 * `targetNoteId` / `targetEntityId` 付き informed_by リンクは generateProvDocument の
 * 射影対象にならない（DATA_MODEL.md §2.3 参照）。エクスポートはノート横断で読まれる
 * 前提のドキュメントなので、ここで外部スタブとして初めて可視化する。
 *
 * - ローカル側の受け（#751 の表行、または旧形式の inline span）が見つかれば Derivation。
 * - 見つからなくても受け側 step の Activity があれば Usage にフォールバック。
 * - どちらも無ければそのリンクはスキップする（エクスポートを壊さない）。
 */
/** inline span ノードの `@id`（`inline_<label>_<entityId>` 形式、既知 label prefix のみ）
 *  から entityId 部分を抜き出す。既知 prefix に一致しなければ null（表 prefix 以外の
 *  inline_* ノード — 例えば "_plan" サフィックス付き execution/plan ノードは、
 *  末尾一致では entityId + "_plan" が丸ごと違う値になるため自然に除外される）。 */
const INLINE_ENTITY_ID_PREFIXES = ["inline_material_", "inline_tool_", "inline_output_"];
function extractInlineEntityId(nodeId: string): string | null {
  for (const prefix of INLINE_ENTITY_ID_PREFIXES) {
    if (nodeId.startsWith(prefix)) return nodeId.slice(prefix.length);
  }
  return null;
}

export function emitCrossNoteLinks(
  provDoc: ProvJsonLd,
  links: BlockLink[],
  opts?: { idPrefix?: string },
): W3CProvNode[] {
  const idPrefix = opts?.idPrefix ?? "";
  // 受け側ノード（ローカル側）の @id だけ前置する。外部スタブ（stubId）は他ノートの
  // ものなので前置しない。関係ノードの blank node は前置時のみノート単位で一意にする
  const relKey = idPrefix ? `${prefixKeyOf(idPrefix)}_` : "";
  const out: W3CProvNode[] = [];
  // 同一外部 output スタブの重複宣言を防ぐ（noteId + entityId 単位）
  const declaredStubs = new Map<string, W3CProvNode>();
  const seenRelations = new Set<string>();

  for (const link of links) {
    if (link.type !== "informed_by" || !link.targetNoteId || !link.targetEntityId) continue;

    const stubId = `graphium:note/${encodeURIComponent(link.targetNoteId)}/output/${encodeURIComponent(link.targetEntityId)}`;

    // ローカル側の対応ノードを探す: (a) #751 の表行受け（graphium:tableRowId）が
    // 優先。無ければ (b) 旧形式の inline span 受け（inline_<label>_<entityId> の
    // <label> 部分は既知の固定 prefix のいずれかなので、それを剥がした残り全体を
    // sourceEntityId と厳密一致させる。entityId 自体に `_` を含み得るため、末尾一致
    // だと `inline_material_foo_bar` に entityId="bar" が誤マッチしうる —
    // cross-note-flow.ts の厳密一致と同じ思想）。
    const localNode = link.sourceEntityId
      ? (provDoc["@graph"].find((n) => n["graphium:tableRowId"] === link.sourceEntityId) ??
          provDoc["@graph"].find((n) => extractInlineEntityId(n["@id"]) === link.sourceEntityId))
      : undefined;

    let relation: W3CProvNode | null = null;
    if (localNode) {
      relation = {
        "@type": "Derivation",
        "@id": `_:${relKey}cross_note_derivation_${encodeURIComponent(localNode["@id"])}_${encodeURIComponent(stubId)}`,
        generatedEntity: `${idPrefix}${localNode["@id"]}`,
        usedEntity: stubId,
        "graphium:linkType": "cross_note_output",
      };
    } else {
      // ローカル側が未解決 → 受け側 step の Activity が存在する場合のみ Usage で繋ぐ
      const activityId = `activity_${link.sourceBlockId}`;
      const hasActivity = provDoc["@graph"].some((n) => n["@id"] === activityId);
      if (hasActivity) {
        relation = {
          "@type": "Usage",
          "@id": `_:${relKey}cross_note_usage_${encodeURIComponent(activityId)}_${encodeURIComponent(stubId)}`,
          activity: `${idPrefix}${activityId}`,
          entity: stubId,
        };
      }
    }

    // 受け側が何も見つからない場合はこのリンクをスキップ（スタブも宣言しない）
    if (!relation) continue;
    if (seenRelations.has(relation["@id"])) continue;
    seenRelations.add(relation["@id"]);
    out.push(relation);

    if (!declaredStubs.has(stubId)) {
      const stub: W3CProvNode = {
        "@type": "Entity",
        "@id": stubId,
        label: toW3CLabel(link.targetEntityLabel ?? link.targetEntityId),
        "graphium:external": true,
        "graphium:sourceNoteId": link.targetNoteId,
        "graphium:sourceStepId": link.targetBlockId,
      };
      if (link.targetNoteTitle) stub["graphium:sourceNoteTitle"] = link.targetNoteTitle;
      if (link.targetStepTitle) stub["graphium:sourceStepTitle"] = link.targetStepTitle;
      declaredStubs.set(stubId, stub);
    }
  }

  return [...declaredStubs.values(), ...out];
}

export function buildW3CProvJsonLd(
  provDoc: ProvJsonLd,
  title: string,
  wikiEntities?: WikiEntityInfo[],
  crossNoteLinks?: BlockLink[],
  opts?: { idPrefix?: string; noteIri?: string },
): W3CProvDocument {
  const graph: W3CProvNode[] = [];

  // Content Provenance（実験手順のPROVグラフ）
  graph.push(...convertContentProvenance(provDoc, opts));

  // 他ノート output 参照（cross-note informed_by）: 外部スタブ + Derivation/Usage
  if (crossNoteLinks && crossNoteLinks.length > 0) {
    graph.push(...emitCrossNoteLinks(provDoc, crossNoteLinks, { idPrefix: opts?.idPrefix }));
  }

  // Wiki Knowledge Layer（AI 生成ドキュメント）を Entity として追加
  if (wikiEntities) {
    // Attribution の agent / Derivation の usedEntity が参照する Entity・Agent を
    // 「宣言済みノード」として 1 度だけ @graph に積むための dedup マップ。
    // これがないと参照先が型付きノードとして宣言されず dangling reference になる。
    const declaredRefs = new Map<string, W3CProvNode>();

    for (const wiki of wikiEntities) {
      const wikiId = `graphium:wiki/${encodeURIComponent(wiki.title)}`;
      const wikiNode: W3CProvNode = {
        "@type": "Entity",
        "@id": wikiId,
        label: toW3CLabel(wiki.title),
        "graphium:wikiKind": wiki.kind,
        "graphium:wikiStatus": wiki.status,
        "graphium:generatedAt": wiki.generatedAt,
        "graphium:generatedBy": wiki.model,
      };
      // Phase 4 (PR-B7): 砂時計のくびれに対応する意味的な型を持ち出す。
      // atomType / synthesisMode / procedureContext は kind ごとに片方しか意味がないが、
      // 出力側は kind 判別を呼び出し側に委ねず、与えられた値だけを安全に emit する。
      // 内部 wiki ID。他 wiki の成長 Bundle の Usage が `graphium:note/<id>` スタブで
      // この wiki を参照したとき（dedup-merge の吸収元など）、消費側が id で
      // 実体ノードと結合できるようにする。
      if (wiki.id) wikiNode["graphium:noteId"] = wiki.id;
      if (wiki.atomType) wikiNode["graphium:atomType"] = wiki.atomType;
      if (wiki.synthesisMode) wikiNode["graphium:synthesisMode"] = wiki.synthesisMode;
      if (wiki.hypothesisStatus) wikiNode["graphium:hypothesisStatus"] = wiki.hypothesisStatus;
      if (wiki.claimRole && wiki.claimRole.length > 0) wikiNode["graphium:claimRole"] = wiki.claimRole;
      if (wiki.level) wikiNode["graphium:claimLevel"] = wiki.level;
      if (typeof wiki.confidence === "number") wikiNode["graphium:confidence"] = wiki.confidence;
      if (wiki.procedureContext) wikiNode["graphium:procedureContext"] = wiki.procedureContext;
      if (wiki.topicType) wikiNode["graphium:topicType"] = wiki.topicType;
      if (wiki.theme) wikiNode["graphium:theme"] = wiki.theme;
      if (wiki.reviewState) wikiNode["graphium:reviewState"] = wiki.reviewState;
      if (wiki.rationale?.text) {
        wikiNode["rdfs:comment"] = wiki.rationale.text;
        if (wiki.rationale.by) wikiNode["graphium:rationaleBy"] = wiki.rationale.by;
      }
      const evidenceIris = (wiki.asterism?.evidenceIris ?? []).filter((iri) => typeof iri === "string" && iri.length > 0);
      if (evidenceIris.length === 1) wikiNode["rdfs:seeAlso"] = { "@id": evidenceIris[0] };
      else if (evidenceIris.length > 1) wikiNode["rdfs:seeAlso"] = evidenceIris.map((iri) => ({ "@id": iri }));
      if (wiki.asterism?.typeSlug) wikiNode["graphium:asterismType"] = wiki.asterism.typeSlug;
      if (wiki.asterism?.claimIri) wikiNode["owl:sameAs"] = { "@id": wiki.asterism.claimIri };
      graph.push(wikiNode);

      // Derivation: Wiki → 上流ソース。4 つの来歴 lane を同じ規則で出す。
      //   - derivedFromNotes : 派生元ノート（外部ソース prefix を含み得る）
      //   - citedKnowledgeIds: Cmd-K verb 取り込みで引用・精査した知見/洞察（PR4 L2）
      //   - derivedFromClaims: Atom が抽象化した元 Claim/Concept（atomize lane / app グラフと整合）
      //   - derivedFromChats : チャット由来の派生元（現状はほぼ空だが契約として揃える）
      const deriveLanes: { ids: string[] | undefined; tag: string }[] = [
        { ids: wiki.derivedFromNotes, tag: "deriv" },
        { ids: wiki.citedKnowledgeIds, tag: "cited" },
        { ids: wiki.derivedFromClaims, tag: "claim" },
        { ids: wiki.derivedFromChats, tag: "chat" },
      ];
      for (const { ids, tag } of deriveLanes) {
        for (const sourceId of ids ?? []) {
          const { usedEntity, declare } = resolveSourceEntity(sourceId);
          graph.push({
            "@type": "Derivation",
            "@id": `_:wiki_${tag}_${encodeURIComponent(wiki.title)}_${encodeURIComponent(sourceId)}`,
            generatedEntity: wikiId,
            usedEntity,
          } as any);
          if (!declaredRefs.has(usedEntity)) declaredRefs.set(usedEntity, declare);
        }
      }

      // 成長過程（編集来歴 = Layer 1）を Wiki ごとの named Bundle として同梱。
      // ingest / merge / cross-update / regenerate / atomize のリビジョン連鎖と、
      // 各操作が取り込んだソース（prov:used）が入る。現在値スナップショット
      // （上の Derivation lane）だけでは畳まれてしまう「どの操作で・いつ・
      // どのソースから育ったか」を外部 PROV ツールから見えるようにする。
      if (wiki.documentProvenance && wiki.documentProvenance.revisions.length > 0) {
        const wikiBundle = buildDocumentProvenanceBundle(
          stripContentDiff(wiki.documentProvenance),
        );
        if (wikiBundle) {
          // @id キーは内部 wiki ID（タイトルは一意でないため、タイトルキーだと
          // 同名 wiki の成長履歴が同一 named graph に conflate する）。
          const bundleId = `graphium:documentProvenance/wiki/${encodeURIComponent(wiki.id ?? wiki.title)}`;
          // 素の文字列だと RDF 上 xsd:string リテラルになりグラフリンクが成立
          // しないため、node reference（@id オブジェクト）として出す。
          wikiNode["graphium:provenanceBundle"] = { "@id": bundleId };
          graph.push({
            "@type": "prov:Bundle",
            "@id": bundleId,
            "@graph": convertDocumentProvenance(wikiBundle, bundleId),
          } as any);
        }
      }

      // Attribution: Wiki → AI Agent
      const agentId = `graphium:agent/${encodeURIComponent(wiki.model)}`;
      graph.push({
        "@type": "Attribution",
        "@id": `_:wiki_attr_${encodeURIComponent(wiki.title)}`,
        entity: wikiId,
        agent: agentId,
      } as any);
      // 参照される AI Agent を prov:Agent ノードとして宣言（model 単位で dedup）
      if (!declaredRefs.has(agentId)) {
        declaredRefs.set(agentId, {
          "@type": "Agent",
          "@id": agentId,
          label: toW3CLabel(wiki.model),
          "graphium:agentType": "ai",
        });
      }
    }

    // Attribution / Derivation が参照する Agent・Entity を型付きノードとして宣言。
    // 既存ノード（graphium:wiki/* など）と @id が衝突しない参照のみが入る。
    for (const node of declaredRefs.values()) graph.push(node);
  }

  // Document Provenance（編集来歴）を Bundle として追加
  if (provDoc["graphium:documentProvenance"]) {
    // wiki 群の成長 Bundle と同居するため、内部の rev_*/edit_*/agent_* も
    // Bundle @id でスコープ化して衝突を防ぐ（convertDocumentProvenance 参照）。
    const noteBundleId = `graphium:documentProvenance/${encodeURIComponent(title)}`;
    const docProvNodes = convertDocumentProvenance(
      provDoc["graphium:documentProvenance"],
      noteBundleId,
    );
    graph.push({
      // prov:Bundle（prov 接頭辞はローカル context で定義済み）。bare "Bundle" は
      // openprovenance context にもローカルにも未定義で prov:Bundle に展開されないため使わない。
      "@type": "prov:Bundle",
      "@id": noteBundleId,
      "@graph": docProvNodes,
    } as any);
  }

  return {
    "@context": [{ ...PROV_EXPORT_CONTEXT_BASE }, OPENPROVENANCE_CONTEXT_URL],
    "@graph": graph,
  };
}

/**
 * PROV-JSON-LD をファイルとしてダウンロード
 */
export async function exportProvJsonLd(options: {
  title: string;
  provDoc: ProvJsonLd;
  wikiEntities?: WikiEntityInfo[];
  crossNoteLinks?: BlockLink[];
}): Promise<void> {
  const { title, provDoc, wikiEntities, crossNoteLinks } = options;

  const jsonLd = buildW3CProvJsonLd(provDoc, title, wikiEntities, crossNoteLinks);
  const jsonStr = JSON.stringify(jsonLd, null, 2);

  const blob = new Blob([jsonStr], { type: "application/ld+json" });
  const filename = `${title.replace(/[/\\?%*:|"<>]/g, "_")}.jsonld`;
  await downloadBlob(blob, filename);
}
