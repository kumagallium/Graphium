// ほかのアプリへ貼る形（text/html・text/plain）で、ブロックをコードとして出す部品。
//
// 自作ブロックの toExternalHTML が使う。出す形は Markdown の書き出し（各ブロックの to-markdown.ts）と
// 同じにそろえる。画面の部品（ボタン・入力欄・欄の名前）は出さない —— 出すと、Word やメールに貼ったときに
// ボタンの名前が文字として混ざり、別の端末から貼り直したときも同じ文字が本文に入る。
//
// 先頭の改行について: BlockNote が text/plain を作る変換（HTML → Markdown）は、ブロックの前に改行を
// 足さない（前のブロックが改行で終わっている前提）。前のブロックが段落の形で終わらない場合（画面の部品を
// そのまま出す自作ブロックなど）、コードの囲み（```）や見出し（##）が前の文字の行末につながり、
// 囲みが壊れて後ろの文までコードに巻き込まれる。先頭に改行だけの文字を置いて、必ず行頭から始める。
// HTML としては空白なので、貼った先の見た目には出ない。

/** ブロックの前に置く、改行だけの文字（Markdown への変換で行頭から始めるため） */
export const EXTERNAL_BLOCK_BREAK = "\n\n";

/** コード 1 つ分。language があれば ```language の囲みになる */
export function ExternalCodeBlock({ language, text }: { language?: string; text: string }) {
  return (
    <pre>
      <code className={language ? `language-${language}` : undefined}>{text}</code>
    </pre>
  );
}

/** ほかのアプリへ貼る形のコード（前の文字につながらない） */
export function ExternalCode({ language, text }: { language?: string; text: string }) {
  return (
    <div>
      {EXTERNAL_BLOCK_BREAK}
      <ExternalCodeBlock language={language} text={text} />
    </div>
  );
}
