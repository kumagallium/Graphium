// ──────────────────────────────────────────────
// provDoc（生成済み PROV-JSON-LD）→ 手順フローグラフ用データへの変換。
//
// 実 PROV では手順間に output entity が挟まる（A →wasGeneratedBy← Entity →used→ B）が、
// 手順フロービューでは output を描かず「手順依存 A → B」に畳む。
// すなわち wasGeneratedBy(O, A) かつ used(B, O) のとき、手順エッジ A → B を 1 本立てる。
//
// ノードカード表示用に、各手順の「素の入力 / 明示 output / パラメータ」も抽出する:
// - inputs: used(A, E) のうち、他手順の output でも informed_by の合成プレースホルダ
//   でもない Entity（= ユーザーが付けた材料 / 道具）
// - outputs: wasGeneratedBy(E, A) のうち合成プレースホルダでない Entity
// - params: Activity 直属の graphium:* 値と graphium:attributes（フルビューの
//   ダイヤモンドノードと同じ抽出規則）
// ──────────────────────────────────────────────

import { extractRelations, isCalculationNode, isSystemActivity, type ProvJsonLd, type ProvJsonLdNode, type ProvAttribute } from "../prov-generator/generator";
import { t } from "../../i18n";
import { ownGet } from "../../lib/own-table";

export type ActivityIoKind = "material" | "tool" | "output";
export type ActivityIo = {
  label: string;
  kind: ActivityIoKind;
  /** インライン span 由来のときの entityId。無いもの（テーブル行 / メディア / plan）は
   *  グラフ側から編集・削除できない（表示のみ） */
  entityId?: string;
};
export type ActivityParam = {
  label: string;
  /** インライン attribute 由来のときの entityId（同上） */
  entityId?: string;
  /** 段階（stage）行由来のときの段階番号（1 始まり）。表示専用で保存はしない */
  stage?: number;
};

export type ActivityNode = {
  id: string; // blockId
  name: string; // 連番プレフィックス除去済みの activity 名
  /** 素の入力（他手順の output 由来は steps エッジに畳むので含まない） */
  inputs: ActivityIo[];
  /** 明示 output（informed_by desugar の合成プレースホルダは含まない） */
  outputs: ActivityIo[];
  /** パラメータ（"key: value" 形式のテキスト / 属性ラベル） */
  params: ActivityParam[];
};

/** 手順間の依存（A が産み B が使う＝ B wasInformedBy A）。from=A / to=B で下向きに流す。 */
export type StepEdge = {
  id: string;
  from: string; // 生成側 activity（blockId）
  to: string; // 使用側 activity（blockId）
  /** 裏に informed_by リンクがあり、このビューから削除できるか */
  deletable?: boolean;
};

export type StepGraphData = {
  activities: ActivityNode[];
  steps: StepEdge[];
};

// フルビュー（provToCytoscapeElements）と同じ「パラメータにしない予約キー」
const RESERVED_KEYS = new Set([
  "graphium:blockId",
  "graphium:attributes",
  "graphium:warnings",
  "graphium:entityType",
  "graphium:mediaType",
  "graphium:mediaUrl",
  "graphium:phase",
  // 行の永続 identity は FlowEntity.rowIdentity として別に拾う。
  // パラメータ扱いすると「tableRowId: row_...」がノードや列コピーに混入する
  "graphium:tableRowId",
  // 段階（stage）行の構造メタ。親への畳み込みでしか使わず、パラメータ表示には出さない
  "graphium:partOf",
  "graphium:activityKind",
  "graphium:stageIndex",
]);

/** 段階（stage）として親 Activity に畳み込む子 Activity か */
export function isStageActivity(n: ProvJsonLdNode): boolean {
  return n["graphium:activityKind"] === "stage";
}

/** stage 子の graphium:partOf が指す親の @id（先頭 1 件のみ想定） */
function stagePartOfId(n: ProvJsonLdNode): string | undefined {
  const refs = n["graphium:partOf"] as { "@id": string }[] | undefined;
  return Array.isArray(refs) && refs.length > 0 ? refs[0]["@id"] : undefined;
}

function stageIndexOf(n: ProvJsonLdNode): number {
  const v = n["graphium:stageIndex"];
  return typeof v === "number" ? v : 0;
}

/** グラフ全体から stage 子を親 Activity の @id ごとに集める */
function collectStageChildrenByParent(graph: ProvJsonLdNode[]): Map<string, ProvJsonLdNode[]> {
  const map = new Map<string, ProvJsonLdNode[]>();
  for (const n of graph) {
    if (n["@type"] !== "prov:Activity" || !isStageActivity(n)) continue;
    const parentId = stagePartOfId(n);
    if (!parentId) continue;
    const list = map.get(parentId) ?? [];
    list.push(n);
    map.set(parentId, list);
  }
  return map;
}

/**
 * 親 Activity（raw @id）に畳み込む stage 子のパラメータを、graphium:stageIndex
 * 昇順に並べて連結する。各行は元の extractAttrs と同じ変換に stage 番号を添える。
 */
function mergeStageParams(
  parentRawId: string,
  stageChildrenByParent: Map<string, ProvJsonLdNode[]>,
): { params: ActivityParam[]; stageCount?: number } {
  const children = stageChildrenByParent.get(parentRawId);
  if (!children || children.length === 0) return { params: [] };

  // 1 つの Activity に段階を持つ [パラメータ] 表が複数あるケース（契約書
  // 「1 つの Activity に attribute 表が複数ある場合は、表ごとに上の規則を独立に
  // 適用する」）に対応するため、まず元の表（graphium:blockId）ごとにグルーピング
  // してから、表の出現順 → 各表内の stageIndex 昇順の順に連結する。
  // stageIndex だけでソートすると、表をまたいで同じ番号の行が交互に混ざる
  // （表 A 段階 1・表 B 段階 1・表 A 段階 2・表 B 段階 2…）ため、意味の異なる
  // 表の行が同じ「段階 N」として合成表示されてしまう。
  const byTable = new Map<string, ProvJsonLdNode[]>();
  for (const child of children) {
    const tableId = child["graphium:blockId"] ?? "";
    const list = byTable.get(tableId) ?? [];
    list.push(child);
    byTable.set(tableId, list);
  }

  const params: ActivityParam[] = [];
  let stageCount = 0;
  for (const group of byTable.values()) {
    const sorted = [...group].sort((a, b) => stageIndexOf(a) - stageIndexOf(b));
    for (const child of sorted) {
      const stage = stageIndexOf(child);
      for (const p of extractAttrs(child)) params.push({ ...p, stage });
    }
    stageCount += sorted.length;
  }
  return { params, stageCount };
}

/** informed_by desugar が立てる合成 output（「〜の結果」プレースホルダ）か */
const isSyntheticResult = (id: string) => id.startsWith("result_synthetic_");

/**
 * @id が「構造化テーブルの 1 行」を指すなら、その行を編集するための参照を返す。
 * material / tool は `entity_<blockId>_<行名>`、output は `result_<blockId>_<行名>`。
 * ラベル付き段落の output（`result_<blockId>`）や synthetic は表の行ではない。
 */
function tableRefOf(
  id: string,
  blockId: string | undefined,
  label: string,
): { blockId: string; rowName: string } | undefined {
  if (!blockId || isSyntheticResult(id)) return undefined;
  for (const prefix of ["entity_", "result_"]) {
    if (!id.startsWith(prefix)) continue;
    // 同名行の連番（`..._2`）も同じ行名として扱う（最初の一致行を指す既存仕様）
    const head = `${prefix}${blockId}_`;
    if (id === `${head}${label}` || id.startsWith(`${head}${label}_`)) {
      return { blockId, rowName: label };
    }
  }
  return undefined;
}

/** ノード直属の属性を表示行に展開する（graphium:* key-value + graphium:attributes） */
function extractAttrs(n: ProvJsonLdNode): ActivityParam[] {
  const out: ActivityParam[] = [];
  for (const key of Object.keys(n)) {
    if (
      key.startsWith("graphium:") &&
      !RESERVED_KEYS.has(key) &&
      typeof ownGet<any>(n, key as `graphium:${string}`) === "string"
    ) {
      out.push({ label: `${key.replace("graphium:", "")}: ${ownGet<any>(n, key as `graphium:${string}`)}` });
    }
  }
  for (const attr of (n["graphium:attributes"] ?? []) as ProvAttribute[]) {
    out.push({ label: attr["rdfs:label"], entityId: attr["graphium:entityId"] });
  }
  return out;
}

/**
 * Entity ノードの @id（`inline_<label>_<entityId>`）から entityId を復元する。
 * インライン span 以外（テーブル行 / result_* / メディア / plan phase）は null —
 * それらは本文 span の書き換えでは編集できないため。
 */
function inlineEntityIdOf(node: { "@id": string; [k: `graphium:${string}`]: any }): string | undefined {
  const id = node["@id"];
  if (id.endsWith("_plan")) return undefined;
  if (node["graphium:mediaUrl"]) return undefined; // メディアはサイドストア由来
  for (const prefix of ["inline_material_", "inline_tool_", "inline_output_"]) {
    if (id.startsWith(prefix)) return id.slice(prefix.length);
  }
  return undefined;
}

export function provDocToStepGraph(doc: ProvJsonLd | null): StepGraphData {
  if (!doc) return { activities: [], steps: [] };
  const graph = doc["@graph"];
  const nodeById = new Map(graph.map((n) => [n["@id"], n]));

  // 段階（stage）子は独立カードにせず、親の @id ごとに集めておいて後で params へ畳む
  const stageChildrenByParent = collectStageChildrenByParent(graph);

  // Activity ノード（id は blockId に正規化＝リンク書き込みでそのまま使える）
  const activityBlockId = new Map<string, string>(); // @id → blockId
  const activities: ActivityNode[] = [];
  const activityByBlockId = new Map<string, ActivityNode>();
  for (const n of graph) {
    if (n["@type"] !== "prov:Activity") continue;
    if (isStageActivity(n)) continue; // 段階は独立カードにしない（親へ畳む）
    if (isSystemActivity(n)) continue; // 文字起こし等の自動生成はステップではない
    const blockId = n["graphium:blockId"] ?? n["@id"];
    activityBlockId.set(n["@id"], blockId);

    // パラメータ: graphium:* の文字列値 + graphium:attributes 配列 + 段階の畳み込み
    const { params: stageParams } = mergeStageParams(n["@id"], stageChildrenByParent);
    const params = [...extractAttrs(n), ...stageParams];

    const node: ActivityNode = {
      id: blockId,
      name: n["rdfs:label"] || t("nav.untitled"),
      inputs: [],
      outputs: [],
      params,
    };
    activities.push(node);
    activityByBlockId.set(blockId, node);
  }

  const relations = extractRelations(doc);

  // entity @id → 生成元 activity（blockId）。ついでに明示 output をカードに載せる
  const ownerOf = new Map<string, string>();
  for (const r of relations) {
    if (r["@type"] !== "prov:wasGeneratedBy") continue;
    const ownerBlockId = activityBlockId.get(r.to);
    if (!ownerBlockId) continue;
    if (!ownerOf.has(r.from)) ownerOf.set(r.from, ownerBlockId);
    if (isSyntheticResult(r.from)) continue;
    const entity = nodeById.get(r.from);
    const owner = activityByBlockId.get(ownerBlockId);
    if (entity && owner && !owner.outputs.some((o) => o.label === entity["rdfs:label"])) {
      owner.outputs.push({
        label: entity["rdfs:label"],
        kind: "output",
        entityId: inlineEntityIdOf(entity),
      });
    }
  }

  // used(B, entity):
  // - entity が他手順の output → 手順エッジ owner(entity) → B に畳む（重複排除）
  // - それ以外（素の材料 / 道具）→ B の inputs としてカードに載せる
  const steps: StepEdge[] = [];
  const seen = new Set<string>();
  for (const r of relations) {
    if (r["@type"] !== "prov:used") continue;
    const consumer = activityBlockId.get(r.from);
    if (!consumer) continue;
    const producer = ownerOf.get(r.to);
    if (producer && producer !== consumer) {
      const key = `${producer}->${consumer}`;
      if (seen.has(key)) continue;
      seen.add(key);
      steps.push({ id: `step-${key}`, from: producer, to: consumer });
      continue;
    }
    if (producer === consumer && !isSyntheticResult(r.to)) continue; // 自己 output の再利用は既に outputs 表示済み
    if (isSyntheticResult(r.to)) continue;
    const entity = nodeById.get(r.to);
    const target = activityByBlockId.get(consumer);
    if (!entity || !target) continue;
    const kind: ActivityIoKind = entity["graphium:entityType"] === "tool" ? "tool" : "material";
    if (!target.inputs.some((i) => i.label === entity["rdfs:label"] && i.kind === kind)) {
      target.inputs.push({
        label: entity["rdfs:label"],
        kind,
        entityId: inlineEntityIdOf(entity),
      });
    }
  }

  return { activities, steps };
}

// ──────────────────────────────────────────────
// F 案フロービュー用の導出: Entity を独立ノードとして emit する。
//
// - material / tool / output の Entity がそれぞれノードになる（synthetic
//   「〜の結果」は出さない — それは orderOnly エッジに畳む）
// - パラメータはノードにしない: step / Entity 各ノードの attrs（表示行）に載せる
// - エッジ 3 種:
//     used      entity → step（フロー順。次の手順が材料・道具として使う）
//     generates step → entity（この手順が生成した）
//     orderOnly step → step（informed_by のうち物質を特定しないもの。点線描画）
// ──────────────────────────────────────────────

export type FlowStep = {
  id: string; // blockId
  name: string;
  params: ActivityParam[];
  /** 段階（stage）子が 2 つ以上あるときだけ立つ件数。カードの件数表示・小見出しに使う */
  stageCount?: number;
  /** 別ノートの output 参照から投影した、読み取り専用の上流 step */
  externalOrigin?: ExternalFlowOrigin;
  /**
   * 工程ノート由来のノード（計画ノートの「工程」フロー）。step ではなくノートを指す。
   * externalOrigin とは別物: externalOrigin は選択時の属性パネルを止めるが、
   * noteRef は属性（表の列）を表示したい。rename / delete / jump は出さず、
   * クリックはノートを開く。
   */
  noteRef?: FlowNoteRef;
  /** 計画ノートの工程フローで、この工程が属するインデックステーブル（帯）。表が 2 つ以上あるときだけ付く */
  group?: FlowGroup;
};

export type FlowGroup = {
  /** 表のブロック id。帯ノードの id にもなる（"group:" + id） */
  id: string;
  /** 表のキャプション。無ければ空文字（表示側が「表 N」に置き換える） */
  label: string;
  /** 本文での表の出現順（0 始まり）。色相と帯の並びに使う */
  index: number;
  /** 帯の枠をブランドグリーンにして印を付ける（系譜の手順の全体: focus = 押した工程 / here = 現在地）。通常は付けない */
  highlight?: "focus" | "here";
  /** 系譜の手順の全体: 工程ノートを開くボタン（帯のラベルの右に出す）。通常は付けない */
  openRef?: FlowNoteRef;
  /**
   * 外側の帯（系譜の手順の全体で、入れ子の計画の工程をその場で開いたとき）。
   * 付いていると、この帯は外側の帯の中に置かれる。外側の帯は中身が帯だけでも描く
   */
  parent?: FlowGroup;
  /** 入れ子の深さ（一番外の帯が 0）。parent があるときは parent.depth + 1。色の濃淡に使う */
  depth?: number;
  /** 系譜の手順の全体: その場で開いた帯を畳むボタン（noteRef.inline と同じ鍵を持つ）。通常は付けない */
  collapseRef?: FlowNoteRef;
};

export type FlowNoteRef = {
  /** true のとき「ノートを開く / 作る」ボタンを出さない（来歴の系譜など、読み取り専用の表示） */
  readOnly?: boolean;
  /** 参照先の工程ノート。行にまだノートが無い（未作成）ときは null */
  noteId: string | null;
  /** 計画ノートのインデックステーブルでの位置 */
  tableBlockId: string;
  rowIndex: number;
  /** 行の安定 ID（tableRowIdentity。工程グラフの線のメモの両端）。未採番の行は無い */
  rowId?: string;
  /**
   * 表示上の状態。unlinked = 行にノートが無い / duplicateName = 同名の行が先にあり
   * noteLinks のキー衝突で解決できない / trashed・archived = ノートはあるが一覧に出ない
   */
  state?: "unlinked" | "duplicateName" | "trashed" | "archived";
  /**
   * 系譜でのボタンの意味。open = ノートを開く（下に何も無い・計画の工程）/
   * expand = 下に展開（手順や派生ノートを持つ）。未指定の利用箇所は今までどおり
   */
  action?: "open" | "expand";
  /** 系譜: 派生ノートが工程の子のとき、親の工程の noteId（展開時の経路に工程を挟む） */
  via?: string;
  /**
   * 系譜の手順の全体: 入れ子の計画の工程を、下の段ではなく図の中でその場に開く鍵
   * （計画からの行のノート id の並び）。付いている札のボタンは「ここに開く」になり、
   * 帯の collapseRef に付いているときは「畳む」になる
   */
  inline?: string;
  /**
   * 系譜の工程グラフ（手順を表示オフ）で、カードの枠をブランドグリーンにして印を付ける
   * （focus = 下に開いている工程 / here = 現在地。here は「現在地」も添える）。通常は付けない
   */
  highlight?: "focus" | "here";
};

export type ExternalFlowOrigin = {
  noteId: string;
  noteTitle: string;
  stepId: string;
  stepTitle: string;
  outputLabel: string;
  broken: boolean;
  /** 参照元 output の現在の属性（読み取り専用表示用。投影時点の値） */
  attrs?: { key: string | null; value: string }[];
};

export type FlowEntity = {
  id: string; // provDoc の @id（そのままノード id に使う）
  label: string;
  /** "block" はラベル無し段落等から合成された Entity（used/generates に登場せず
   *  derived エッジの端点としてのみ現れる）。汎用の薄いノードで表示する */
  kind: ActivityIoKind | "block";
  /** インライン span 由来なら本文編集（リネーム・削除・属性追加）が可能 */
  entityId?: string;
  /** 構造化テーブルの行由来なら、ノート側テーブルのセル編集が可能 */
  tableRef?: { blockId: string; rowName: string };
  /** 構造化テーブル行の永続 identity（本文 inline の entityId とは別物） */
  rowIdentity?: string;
  /** 属性行。インラインの従属 attribute は entityId 付き、テーブル列は tableRef 経由で編集 */
  attrs: ActivityParam[];
  mediaUrl?: string;
  mediaType?: string;
  /** この入力が別ノートの output を実体参照している場合の由来 */
  externalOrigin?: ExternalFlowOrigin;
  /** 所属する帯（FlowStep.group と同じ形）。付けると材料・出力も同じ帯に入る。工程フローは、できたものに作った行の表の帯を付ける（plan-flow.ts） */
  group?: FlowGroup;
};

export type FlowEdgeKind = "used" | "generates" | "orderOnly" | "external" | "derived" | "planned";
// planned: 計画ノートの工程フロー専用。表の「入力元」列（planned-input）から作る予定の線。
//          step → step（工程ノード → 工程ノード）。実績（used）が無いときだけ描く

export type FlowEdge = {
  id: string;
  kind: FlowEdgeKind;
  /** React Flow のフロー順方向（used: entity→step / generates: step→entity / orderOnly: step→step） */
  source: string;
  target: string;
  /** orderOnly のみ: 裏に informed_by リンクがあり削除できるか（editor 側で判定して付与） */
  deletable?: boolean;
  /**
   * 工程フロー専用: 実績の線（used）と計画（入力元列）の突き合わせ。
   * asPlanned = 予定どおりの受け渡し / unplanned = 予定に無かった受け渡し。
   * 計画に予定の線が 1 本も無いときは付けない（印を出さない）
   */
  plan?: "asPlanned" | "unplanned";
  /** derived のみ: 元のブロック間リンク種別（derived_from / reproduction_of / used / generated）。
   *  無指定は derived_from 由来 — 表示側の色・ラベルの出し分けに使う */
  linkType?: string;
  /**
   * 工程フロー（plan-flow.ts）専用: cross-note 参照が解決できなかった used エッジ。
   * true のときは点線で描画する（entity ノードは targetEntityLabel 等のスナップショットから仮に作る）。
   */
  broken?: boolean;
  /**
   * 工程フロー（plan-flow.ts）専用: この線が結ぶ工程の組（渡す側 → 受け取る側の工程ノード id）。
   * 予定の線（planned）と、生成元の工程まで遡れた実績の線（used）に付く。線の名前を
   * 付ける・外す口が、どの組に書くかを知るために使う
   */
  pair?: { from: string; to: string };
  /** 工程フロー専用: 利用者が工程の組に付けた線の名前（TableMeta.edgeLabels）。無ければ付けない */
  userLabel?: string;
};

export type FlowGraphData = {
  steps: FlowStep[];
  entities: FlowEntity[];
  edges: FlowEdge[];
};

export function provDocToFlowGraph(doc: ProvJsonLd | null): FlowGraphData {
  if (!doc) return { steps: [], entities: [], edges: [] };
  const graph = doc["@graph"];
  const nodeById = new Map(graph.map((n) => [n["@id"], n]));

  // 段階（stage）子は独立カードにせず、親の @id ごとに集めておいて後で params へ畳む
  const stageChildrenByParent = collectStageChildrenByParent(graph);

  // Activity → FlowStep（@id → blockId 正規化）
  const activityBlockId = new Map<string, string>();
  const steps: FlowStep[] = [];
  for (const n of graph) {
    if (n["@type"] !== "prov:Activity") continue;
    if (isStageActivity(n)) continue; // 段階は独立カードにしない（親へ畳む）
    if (isSystemActivity(n)) continue; // 文字起こし等の自動生成はステップではない
    const blockId = n["graphium:blockId"] ?? n["@id"];
    activityBlockId.set(n["@id"], blockId);
    const { params: stageParams, stageCount } = mergeStageParams(n["@id"], stageChildrenByParent);
    steps.push({
      id: blockId,
      name: n["rdfs:label"] || t("nav.untitled"),
      params: [...extractAttrs(n), ...stageParams],
      ...(stageCount && stageCount >= 2 ? { stageCount } : {}),
    });
  }

  const relations = extractRelations(doc);

  // synthetic の生成元（orderOnly 畳み込み用）と、通常 Entity の生成有無（kind 判定用）
  const syntheticProducer = new Map<string, string>(); // synthetic @id → producer blockId
  const generatedIds = new Set<string>();
  for (const r of relations) {
    if (r["@type"] !== "prov:wasGeneratedBy") continue;
    const producer = activityBlockId.get(r.to);
    if (!producer) continue;
    if (isSyntheticResult(r.from)) {
      if (!syntheticProducer.has(r.from)) syntheticProducer.set(r.from, producer);
    } else {
      generatedIds.add(r.from);
    }
  }

  const entities = new Map<string, FlowEntity>();
  const collectEntity = (id: string): FlowEntity | null => {
    const existing = entities.get(id);
    if (existing) return existing;
    const n = nodeById.get(id);
    if (!n || n["@type"] !== "prov:Entity") return null;
    // `block_<blockId>` は「ブロックを Entity として解決できない（ラベル無し段落等）」
    // ときの合成プレースホルダ（generator.ts の ensureBlockEntity）。material/tool/output
    // どれでもないので専用の "block" kind にし、汎用の薄いスタイルで表示する。
    const kind: ActivityIoKind | "block" = id.startsWith("block_")
      ? "block"
      : generatedIds.has(id)
        ? "output"
        : n["graphium:entityType"] === "tool"
          ? "tool"
          : "material";
    const entity: FlowEntity = {
      id,
      label: n["rdfs:label"] || id,
      kind,
      entityId: inlineEntityIdOf(n),
      // 構造化テーブルの行は blockId + 行名でノート側テーブルのセルを編集できる。
      // @id は material/tool が `entity_<tableBlockId>_<行名>`、output は歴史的に
      // `result_<tableBlockId>_<行名>`。result_ を外すと出力表の行が「表に無い」
      // 扱いになり、リネームも削除も「表に追加」も効かない行として出てしまう
      // （実バグ）。ラベル付き段落の output は `result_<blockId>`（行名の節が
      // 無い）なので、行名の節まで一致するものだけを表の行とみなす。
      tableRef: tableRefOf(id, n["graphium:blockId"], n["rdfs:label"]),
      rowIdentity:
        typeof n["graphium:tableRowId"] === "string" ? n["graphium:tableRowId"] : undefined,
      attrs: extractAttrs(n),
      mediaUrl: n["graphium:mediaUrl"],
      mediaType: n["graphium:mediaType"],
    };
    entities.set(id, entity);
    return entity;
  };

  const edges: FlowEdge[] = [];
  const seen = new Set<string>();
  const pushEdge = (e: FlowEdge) => {
    const key = `${e.kind}:${e.source}->${e.target}`;
    if (seen.has(key)) return;
    seen.add(key);
    edges.push(e);
  };

  for (const r of relations) {
    if (r["@type"] === "prov:used") {
      const stepId = activityBlockId.get(r.from);
      if (!stepId) continue;
      if (isSyntheticResult(r.to)) {
        // 物質を特定しない informed_by → step 間の orderOnly に畳む
        const producer = syntheticProducer.get(r.to);
        if (producer && producer !== stepId) {
          pushEdge({ id: `order-${producer}->${stepId}`, kind: "orderOnly", source: producer, target: stepId });
        }
        continue;
      }
      if (collectEntity(r.to)) {
        pushEdge({ id: `used-${r.to}->${stepId}`, kind: "used", source: r.to, target: stepId });
      }
    } else if (r["@type"] === "prov:wasGeneratedBy") {
      if (isSyntheticResult(r.from)) continue;
      const stepId = activityBlockId.get(r.to);
      if (!stepId) continue;
      if (collectEntity(r.from)) {
        pushEdge({ id: `gen-${stepId}->${r.from}`, kind: "generates", source: stepId, target: r.from });
      }
    }
  }

  // prov:wasDerivedFrom（derived_from / reproduction_of 等のブロック間リンク由来）:
  // relation は「from（派生した側）→ to（派生元）」なので、フロー上は時間の流れに
  // 沿わせて逆向き＝ source=派生元 / target=派生した側 のエッジにする。
  // synthetic（result_synthetic_*）は他エッジと同じくノード化しない — 端点に
  // 出た場合はエッジごと出さない（producer step へ畳み替えるほどの情報を持たない）。
  // 自動生成（文字起こし等のシステム Activity）が作ったもの — 音声ノートのブロック —
  // と、そこから派生したもの（書き出した要約の項目・清書・展開した段落）は手順ではない。
  // その派生元の線はステップのフローに出さない（PROV 書き出し・全体グラフには残る）
  const systemActivityIds = new Set(
    graph.filter((n) => n["@type"] === "prov:Activity" && isSystemActivity(n)).map((n) => n["@id"]),
  );
  const systemMade = new Set<string>();
  // 派生をたどって広げる元。文字起こしが作ったブロックから書き出した要約・清書は、それ自体も
  // 自動の産物なので広げる。計算が作った値から派生したもの（書き戻し先の表・チャート）は
  // 利用者が置いたブロックで、そこへ引いたリンクは手順の線なので広げない
  const spreadFrom = new Set<string>();
  const calcActivityIds = new Set(
    graph.filter((n) => n["@type"] === "prov:Activity" && n["prov:type"] === "graphium:Calculation").map((n) => n["@id"]),
  );
  for (const r of relations) {
    if (r["@type"] === "prov:wasGeneratedBy" && systemActivityIds.has(r.to)) {
      systemMade.add(r.from);
      if (!calcActivityIds.has(r.to)) spreadFrom.add(r.from);
    }
  }
  // 派生をたどって広げる（段落 → 要約の項目のように 2 段以上になる）
  for (let changed = spreadFrom.size > 0; changed; ) {
    changed = false;
    for (const r of relations) {
      if (r["@type"] === "prov:wasDerivedFrom" && spreadFrom.has(r.to) && !spreadFrom.has(r.from)) {
        spreadFrom.add(r.from);
        systemMade.add(r.from);
        changed = true;
      }
    }
  }

  for (const r of relations) {
    if (r["@type"] !== "prov:wasDerivedFrom") continue;
    if (isSyntheticResult(r.from) || isSyntheticResult(r.to)) continue;
    if (systemMade.has(r.to)) continue;
    // 計算の来歴（書き戻したあとの表の版など）はステップのフローに出さない
    if (isCalculationNode(r.from) || isCalculationNode(r.to)) continue;
    const derived = collectEntity(r.from); // 派生した側
    const origin = collectEntity(r.to); // 派生元
    if (!derived || !origin) continue;
    pushEdge({
      id: `derived-${r.to}->${r.from}`,
      kind: "derived",
      source: r.to,
      target: r.from,
      linkType: r.linkType,
    });
  }

  return { steps, entities: Array.from(entities.values()), edges };
}

/** 数の間のコロン（比・時刻）。数の直前が英字なら名前の一部（D50: 3 など）なので数えない */
const NUMBER_COLON = /(?<![A-Za-z\d.])\d+(?:\.\d+)?\s*[:：]\s*\d/;
/** 両側が数字ではないコロン */
const WORD_COLON = /(?<![\d\s])\s*[:：]|[:：]\s*(?![\d\s])/;

/** 「Ca : Co = 3 : 4」のような仕込み比。「=」の左の名前と右の数が同じ個数で並ぶ */
function isNamedRatio(label: string): boolean {
  const sides = label.split(/[=＝]/);
  if (sides.length !== 2) return false;
  const [names, numbers] = sides.map((side) => side.split(/[:：]/));
  return (
    names.length > 1 &&
    names.length === numbers.length &&
    names.every((n) => n.trim() !== "") &&
    numbers.every((n) => /^\s*\d/.test(n))
  );
}

/**
 * /^([^:：]{1,24})[:：]\s*(.+)$/ と同じ結果（値の後ろに改行があると正規表現は長い空白で 2 乗になる）。
 * m[2] は呼び元が trim する前提の形
 */
function matchAttrLabel(label: string): [string, string, string] | null {
  const head = /^([^:：]{1,24})[:：]/.exec(label);
  if (!head) return null;
  const rest = label.slice(head[0].length);
  if (rest === "") return null;
  const value = rest.slice(Math.min(rest.length - rest.trimStart().length, rest.length - 1));
  return /[\n\r\u2028\u2029]/.test(value) ? null : [label, head[1], value];
}

/** 「key: value」形式の属性ラベルを 2 列表示用に分解する（全角コロン対応）。
 *  コロンが無い / key が長すぎる（文中コロンの誤爆）場合は value のみ扱い。
 *  比や時刻（混合比 1:3、Mg : Si = 2 : 1）は割らずに全体を値にする。 */
export function splitAttrLabel(label: string): { key: string | null; value: string } {
  const m = matchAttrLabel(label);
  if (m && !isNamedRatio(label)) {
    const colon = label.search(/[:：]/);
    // 最初のコロンが数の間にある
    const ratio = NUMBER_COLON.exec(label);
    const insideNumbers = !!ratio && ratio.index + ratio[0].search(/[:：]/) === colon;
    // 「=」より前に、数の間でないコロンがもう 1 つある（Mg : Si : Sn = …）
    const again = WORD_COLON.test(label.slice(colon + 1).split(/[=＝]/)[0]);
    if (!insideNumbers && !again) return { key: m[1].trim(), value: m[2].trim() };
  }
  return { key: null, value: label };
}

/**
 * 同名ステップを見分けるための「兄弟の間で値が違うパラメータ」を求める。
 *
 * 手順の見出しは操作名だけを持つので、1 つの操作を条件を変えて 3 回まわした
 * 論文では同じ名前のノードが 3 つ並ぶ（それが正しい記録）。ただし名前だけでは
 * どれがどれか分からないので、**兄弟の間で値が食い違うパラメータ**をカードに
 * 小さく添える。全員が同じ値を持つパラメータ（rpm: 300）は区別に効かないので
 * 出さない。同名の兄弟がいないステップは何も返さない。
 *
 * 返り値: step.id → 表示するパラメータのラベル（元の `key: value` 形式）
 */
export function computeStepDistinguishers(
  steps: Pick<FlowStep, "id" | "name" | "params">[],
  limit = 2,
): Map<string, string[]> {
  const out = new Map<string, string[]>();

  const groups = new Map<string, typeof steps>();
  for (const s of steps) {
    const key = s.name.trim().toLowerCase();
    if (!key) continue;
    const g = groups.get(key);
    if (g) g.push(s);
    else groups.set(key, [s]);
  }

  for (const group of groups.values()) {
    if (group.length < 2) continue;

    // step ごとの key → label（同じキーが複数あれば最初の 1 つ）
    const byStep = new Map<string, Map<string, string>>();
    const keyOrder: string[] = [];
    for (const s of group) {
      const map = new Map<string, string>();
      for (const p of s.params) {
        const { key } = splitAttrLabel(p.label);
        if (!key) continue;
        // 段階（stage）付きパラメータは段階ごとに別キー扱いにする。
        // stage を無視すると同じ key の 2 番目以降の段階が map 上書きされず消え、
        // 段階違いの兄弟（1 段階目は同じ値・2 段階目だけ違う等）を見分けられなくなる
        const k = p.stage !== undefined ? `${p.stage}:${key.toLowerCase()}` : key.toLowerCase();
        if (!map.has(k)) map.set(k, p.label);
        if (!keyOrder.includes(k)) keyOrder.push(k);
      }
      byStep.set(s.id, map);
    }

    // 兄弟の間で値が割れるキー（片方に無いキーも「割れている」に含める）
    const distinguishing = keyOrder.filter((k) => {
      const seen = new Set<string>();
      for (const s of group) {
        const label = byStep.get(s.id)?.get(k);
        const value = label ? splitAttrLabel(label).value.toLowerCase().replace(/\s+/g, "") : "";
        seen.add(value);
        if (seen.size > 1) return true;
      }
      return false;
    });
    if (distinguishing.length === 0) continue;

    for (const s of group) {
      const map = byStep.get(s.id);
      const labels = distinguishing
        .map((k) => map?.get(k))
        .filter((l): l is string => !!l)
        .slice(0, limit);
      if (labels.length > 0) out.set(s.id, labels);
    }
  }

  return out;
}
