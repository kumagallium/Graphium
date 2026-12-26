// Markdown 書き出し用ブロックの型と組み立てヘルパー（純ロジック）
//
// Markdown 変換は BlockNote 標準スキーマのヘッドレスエディタに食わせるため、
// カスタムブロックは事前に標準ブロック（paragraph / heading / codeBlock 等）へ
// 落とし込む必要がある。その落とし込みを書くときの共通部品。
//
// このファイルは葉に保つ（ブロック実装を import しない）。各ブロックの
// to-markdown.ts がここを読み、markdown.ts が各 to-markdown.ts を集約する。

/** 標準スキーマで表現したブロック 1 個（構造だけ見るので any ベース） */
export type MarkdownBlock = Record<string, any>;

/** ブロック変換に渡す文脈 */
export type MarkdownBlockContext = {
  /** 変換済みの子ブロック。children に載せるか、持ち上げて使う */
  children: MarkdownBlock[];
  /**
   * ブロック本文の inline content をサニタイズしたもの
   * （content: "inline" のブロック用。未知 style やメンションは処理済み）
   */
  inlines: MarkdownBlock[];
  /**
   * table ブロック id → 表示名（キャプション、または「表 N」の自動名）。
   * 他のブロックを参照するブロック（チャート）が、参照先を名前で書くために使う。
   * 呼び出し元が tableMeta を渡さなかった場合は undefined。
   */
  tableNames?: ReadonlyMap<string, string>;
  /**
   * 中身を書かない素材か（fileId で聞く）。AI に渡す本文を作る側と、「参照しない」を含めない書き出しが渡す。
   * 素材の中身を読んで書くブロック（データ表・会議の文字起こし）は、true ならまだ読めていないときと同じ形で書く
   */
  hideMedia?: (fileId: string) => boolean;
  /**
   * 共有フォルダに置く写しを作るときは true。録音の発言は、ノートではなく録音の素材の側にあり、
   * 共有の本文には入らない。写しにだけ出ないように、読めていても書かない（会議の文字起こし）
   */
  forShare?: boolean;
  /**
   * 計算が表へ書き戻す宣言（tableMetaStore.calcWritebacks）。データ表に計算で足した列は
   * ブロックにも素材にも無く、この宣言にだけある。画面を開いていない経路では undefined。
   */
  calcWritebacks?: Record<string, unknown[]>;
};

/**
 * カスタムブロック 1 個を標準ブロックの配列に落とす。
 * 空配列を返せばそのブロックは Markdown に出ない。
 */
export type BlockToMarkdown = (
  block: MarkdownBlock,
  ctx: MarkdownBlockContext,
) => MarkdownBlock[];

/** プレーンテキスト 1 行の paragraph */
export function textParagraph(
  text: string,
  styles: Record<string, unknown> = {},
  children: MarkdownBlock[] = [],
): MarkdownBlock {
  return {
    type: "paragraph",
    props: {},
    content: text ? [{ type: "text", text, styles }] : [],
    children,
  };
}

/** サニタイズ済み inline をそのまま持つ paragraph */
export function inlineParagraph(
  inlines: MarkdownBlock[],
  children: MarkdownBlock[] = [],
): MarkdownBlock {
  return { type: "paragraph", props: {}, content: inlines, children };
}

/** テキスト + リンク 1 本のシンプルな paragraph（href が無ければただのテキスト） */
export function linkParagraph(
  text: string,
  href: string | undefined,
  children: MarkdownBlock[] = [],
): MarkdownBlock {
  const label = text.trim() || href || "";
  const content = href
    ? [{ type: "link", href, content: [{ type: "text", text: label, styles: {} }] }]
    : [{ type: "text", text: label, styles: {} }];
  return { type: "paragraph", props: {}, content, children };
}

/**
 * コードブロック。language は指定しない（標準スキーマの既定に任せる）。
 * propSchema に無いキーを渡すと BlockNote が変換時に throw するため、
 * 標準ブロックの props には触らないのが安全。
 */
export function codeBlock(code: string, children: MarkdownBlock[] = []): MarkdownBlock {
  return {
    type: "codeBlock",
    props: {},
    content: code ? [{ type: "text", text: code, styles: {} }] : [],
    children,
  };
}
