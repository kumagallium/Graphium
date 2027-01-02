// 文書を読むのに要る段（試作。D-12 の案 a の下ごしらえ・まだ保存の経路にはつないでいない）
//
// 版の関所（lib/document-version-gate.ts）は、文書の version が自分の知っている番号より大きい
// ノートを読むだけにする。関所は v0.195.0 から入っている。それより後に足した「保存される形」を
// 含むノートを、足す前の版のアプリで編集して保存すると、その形は黙って消える
// （エディタの部品が、知らない props・知らない値を読み込みで落とすため）。
//
// ここでは、ノートの本文から「このノートを安全に書き換えるのに要る段」を計算する。
//   - 段 6: v0.195.0 の時点の形だけでできているノート（ほとんどのノート）
//   - 段 7: v0.195.0 より後に足した形を含むノート
// 足した形は、値が既定値と違うときだけ数える（エディタは既定値も書くので、そうしないと
// その種類のブロックを持つだけで段が上がり、版の違う 2 台で使う人のノートが必要以上に読むだけになる）。
//
// このファイルは React もエディタの部品も import しない（MCP・サーバーからも使えるように）。

/** v0.195.0 の時点の形（関所が入った版） */
export const BASE_DOCUMENT_LEVEL = 6;
/** v0.195.0 より後・段 8 より前に足した形 */
export const LEVEL_AFTER_GATE = 7;
/** v0.219.0 で足した形（python.output）。v0.214.0〜v0.218.x は段 7 を知っているが、これは知らないので別の段にする */
export const LEVEL_8 = 8;
/**
 * mcpApp.openGate（外の AI が MCP で置いたパネルの印）を足した段。v0.219.0〜v0.220.x は段 8 を知っているが
 * これは知らないので、保存で印を消し、関所が外れる。印は利用者が一度開けば消えるので、そのノートは下の段に戻る
 */
export const LEVEL_9 = 9;
/**
 * calc.scope（計算ブロックの間の変数の受け渡し）を足した段。知らない版は保存で scope を消す。
 * 消えると、上から借りた変数が未定義になって結果がエラーに書き換わり、単位の読み方も元に戻って値が変わる
 */
export const LEVEL_10 = 10;
/**
 * mcpApp.inputSources（図をどの表のどの列から描いたか）と mcpApp.serverReport（描いたサーバーの名前と版）を足した段。
 * 知らない版は保存で両方を消す。図はそのまま残るが、表が変わった印が出なくなり、どの版で描いたかも読めなくなる
 */
export const LEVEL_11 = 11;
/**
 * 手書きの欄（ink ブロック）を足した段。知らない版は、読み込みでブロックごと落とし、保存で書きかけの筆跡を消す。
 * 欄は「書き終える」で標準の画像ブロックに替わるので、書きかけの欄が無くなれば、そのノートは下の段に戻る
 */
export const LEVEL_12 = 12;
/**
 * calc.units（表の見出しの単位を計算に使う）を足した段。知らない版は保存で消し、見出しの単位を付けずに
 * 計算し直すので、値が（黙って）変わる。表へ書き戻していれば、表の値も変わる
 */
export const LEVEL_13 = 13;
/** python.caption（Python ブロックの結果の下のキャプション）を足した段。知らない版は保存でキャプションを消す */
export const LEVEL_14 = 14;
/**
 * ink.fromImage（書き直し中の画像の説明文・表示幅など）を足した段。知らない版は保存で消すので、
 * 書き終えた画像から説明文が無くなる。書き終えれば欄ごと消え、下の段に戻る
 */
export const LEVEL_15 = 15;
/** このアプリが書く、いちばん新しい段（MAX_DOCUMENT_VERSION の元） */
export const LATEST_DOCUMENT_LEVEL = LEVEL_15;

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => typeof v === "object" && v !== null && !Array.isArray(v);
const nonEmpty = (v: unknown): boolean => typeof v === "string" && v !== "";

/**
 * 入れないもの: mcpApp.panelHeight（利用者が取っ手で決めたパネルの高さ）。古い版が保存で失っても
 * 高さが "" に戻る（画面に任せる）だけで、ノートの中身は壊れない。入れると、高さを動かしただけで
 * 古い版が読み取り専用になるので割に合わない。level7FeaturesOfBlock のテストで「入らない」ことを固定している
 * meetingTranscript.summaryShape（書き出したまとめの形の指紋）も入れない。失っても、手で直したかの見分けが
 * 本文の文字だけ（summaryHash）に戻るだけ。入れると、録音のあるノートが古い版で読み取り専用になる
 */
/** 段 7・段 8 の形（足した版・段・何が消えるか）。PR と DATA_MODEL の表の元。名前は段 7 のときのまま */
export const LEVEL_7_FEATURES = [
  { id: "mcpApp.source=html", since: "v0.203.0", level: 7, loss: "自作の HTML のブロックが空の枠になる" },
  { id: "mcpApp.htmlFileId", since: "v0.203.0", level: 7, loss: "HTML の実体への参照が失われる" },
  { id: "mcpApp.htmlSha256", since: "v0.203.0", level: 7, loss: "素材の書き換えの検知ができなくなる" },
  { id: "mcpApp.aiFill", since: "v0.199.2", level: 7, loss: "「AI に頼む」で入力を埋めた記録が消える" },
  { id: "mcpApp.htmlTables", since: "v0.212.1", level: 7, loss: "自作の HTML に渡す表の選びが消える" },
  { id: "mcpApp.openGate", since: "v0.220.0 の次", level: 9, loss: "外の AI が置いたパネルの印が消え、開くだけで読み込まれるようになる" },
  { id: "mcpApp.inputSources", since: "v0.222.0 の次", level: 11, loss: "図をどの表のどの列から描いたかの記録が消え、表が変わった印が出なくなる" },
  { id: "mcpApp.serverReport", since: "v0.222.0 の次", level: 11, loss: "図を描いたサーバーの名前と版の記録が消える" },
  { id: "block.python", since: "v0.213.0", level: 7, loss: "Python のブロックが丸ごと消える（古い版は種類を知らない）" },
  { id: "python.output", since: "v0.219.0", level: 8, loss: "Python ブロックに残した実行結果（出力・図の参照）が消える" },
  { id: "python.caption", since: "v0.234.11", level: 14, loss: "Python ブロックの結果に書いたキャプションが消える" },
  { id: "calc.scope", since: "v0.221.7 の次", level: 10, loss: "計算ブロックの間の変数の受け渡しが切れ、下の計算がエラーになる" },
  { id: "calc.units", since: "v0.232.2", level: 13, loss: "表の見出しの単位を付けずに計算し直され、値が変わる" },
  { id: "block.pageBreak", since: "v0.214.2", level: 7, loss: "改ページが消える（古い版は種類を知らない）" },
  { id: "block.ink", since: "v0.224.1 の次", level: 12, loss: "書きかけの手書きの欄が丸ごと消える（古い版は種類を知らない）" },
  { id: "ink.fromImage", since: "v0.234.44 の次", level: 15, loss: "書き直し中の画像の説明文と表示幅が消える" },
  { id: "chart.chartType=box", since: "v0.197.0", level: 7, loss: "箱ひげ図が折れ線に読み替えられ、保存で種類が消える" },
  { id: "chart.series.groupColumn", since: "v0.198.2", level: 7, loss: "箱を分ける列の指定が消える" },
] as const;
export type Level7FeatureId = (typeof LEVEL_7_FEATURES)[number]["id"];

/**
 * v0.195.0 より後に足したブロックの種類（その種類のブロックがあるだけで段 7）。
 * 古い版はこの種類を知らないので、読み込みでブロックごと落とす。
 * 種類を足したら、ここと LEVEL_7_FEATURES に足す（blocks/unknown-block-types.test.ts が落ちて知らせる）
 */
export const LEVEL_7_BLOCK_TYPES: ReadonlyMap<string, Level7FeatureId> = new Map<string, Level7FeatureId>([
  ["python", "block.python"],
  ["pageBreak", "block.pageBreak"],
  ["ink", "block.ink"],
]);

/** ブロック 1 つが含む段 7 の形（子は見ない） */
export function level7FeaturesOfBlock(block: unknown): Level7FeatureId[] {
  if (!isRec(block)) return [];
  const props = isRec(block.props) ? block.props : {};
  const out: Level7FeatureId[] = [];
  const typeFeature = typeof block.type === "string" ? LEVEL_7_BLOCK_TYPES.get(block.type) : undefined;
  if (typeFeature) out.push(typeFeature);
  if (block.type === "mcpApp") {
    if (props.source === "html") out.push("mcpApp.source=html");
    if (nonEmpty(props.htmlFileId)) out.push("mcpApp.htmlFileId");
    if (nonEmpty(props.htmlSha256)) out.push("mcpApp.htmlSha256");
    if (nonEmpty(props.aiFill)) out.push("mcpApp.aiFill");
    if (nonEmpty(props.htmlTables)) out.push("mcpApp.htmlTables");
    if (nonEmpty(props.openGate)) out.push("mcpApp.openGate");
    if (nonEmpty(props.inputSources)) out.push("mcpApp.inputSources");
    if (nonEmpty(props.serverReport)) out.push("mcpApp.serverReport");
  } else if (block.type === "python") {
    if (nonEmpty(props.output)) out.push("python.output");
    if (nonEmpty(props.caption)) out.push("python.caption");
  } else if (block.type === "ink") {
    if (nonEmpty(props.fromImage)) out.push("ink.fromImage");
  } else if (block.type === "calc") {
    if (nonEmpty(props.scope)) out.push("calc.scope");
    if (nonEmpty(props.units)) out.push("calc.units");
  } else if (block.type === "chart" && typeof props.config === "string" && props.config !== "") {
    // 設定は JSON の文字列。読めない設定は、古い版でも読めないまま持ち越されるので数えない
    let config: unknown;
    try {
      config = JSON.parse(props.config);
    } catch {
      config = null;
    }
    if (isRec(config)) {
      if (config.chartType === "box") out.push("chart.chartType=box");
      const series = Array.isArray(config.series) ? config.series : [];
      // アプリが読む系列（sourceBlockId と yColumn が文字列）のものだけ数える（chart-config.ts の parseSeries と同じ）
      const readable = (s: unknown): s is Rec => isRec(s) && typeof s.sourceBlockId === "string" && typeof s.yColumn === "string";
      if (series.some((s) => readable(s) && typeof s.groupColumn === "string" && s.groupColumn.trim() !== "")) {
        out.push("chart.series.groupColumn");
      }
    }
  }
  return out;
}

/** 文書が含む段 7 の形（全ページ・子のブロックも歩く。重複は 1 つにまとめる） */
export function level7FeaturesOf(doc: unknown): Level7FeatureId[] {
  const found = new Set<Level7FeatureId>();
  const walk = (blocks: unknown) => {
    if (!Array.isArray(blocks)) return;
    for (const b of blocks) {
      for (const f of level7FeaturesOfBlock(b)) found.add(f);
      if (isRec(b)) walk(b.children);
    }
  };
  const pages = isRec(doc) && Array.isArray(doc.pages) ? doc.pages : [];
  for (const page of pages) if (isRec(page)) walk(page.blocks);
  return LEVEL_7_FEATURES.map((f) => f.id).filter((id) => found.has(id));
}

/** この文書を安全に書き換えるのに要る段（毎回、本文から計算する。形を消せば 6 に戻る） */
export function requiredDocumentLevel(doc: unknown): number {
  // 含む形のうち、いちばん新しい段（段 7 の形だけなら 7、段 8 の形があれば 8）
  const levels = level7FeaturesOf(doc).map((id) => LEVEL_7_FEATURES.find((f) => f.id === id)?.level ?? LEVEL_AFTER_GATE);
  return levels.length > 0 ? Math.max(...levels) : BASE_DOCUMENT_LEVEL;
}
