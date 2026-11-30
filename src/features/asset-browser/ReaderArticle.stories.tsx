// URL 素材の Reader 本文の組み方（app.css の .graphium-reader-article）のストーリー
// Readability が抜き出した記事の HTML を、見出し・段落・リスト・引用・コード・表として読める形にする。
// UrlReaderView はサーバーから本文を取るので、ここでは同じクラスを付けた枠に見本の HTML を流す。

import type { Meta, StoryObj } from "@storybook/react-vite";
import "../../app.css";

const SAMPLE_HTML = `
<div id="readability-page-1" class="page"><div>
<p>こんにちは。週末にパンを焼いている者です。</p>
<p>「高加水のパンは難しい」とよく言われます。水が多い生地は手に付き、形も決まりにくいからです。この記事では、加水率を 3 段階に分けて、何が変わるのかを整理します。</p>
<h2>そもそも加水率とは</h2>
<p>加水率は、<strong>粉の重さに対する水の重さの割合</strong>です。粉 300 g に水 210 g なら 70% になります。詳しくは<a href="https://example.com/bakers-percent">ベーカーズパーセントの解説</a>を見てください。</p>
<ul>
  <li>65% 前後: 扱いやすく、形が決まる</li>
  <li>75% 前後: 気泡が大きくなり、皮が薄くなる
    <ul><li>折りたたみを 2 回足すと扱える</li></ul>
  </li>
  <li>85% 以上: 型か、打ち粉を多めに使う</li>
</ul>
<h3>手順</h3>
<ol>
  <li>粉と水を混ぜ、30 分おく</li>
  <li>塩と酵母を足し、<code>24℃</code> で 4 時間発酵させる</li>
  <li>成形して、230℃ で 25 分焼く</li>
</ol>
<blockquote><p>水を増やすほど、時間に仕事をさせることになる。</p></blockquote>
<h3>配合の比較</h3>
<table>
  <thead><tr><th>加水率</th><th>粉</th><th>水</th><th>焼き上がり</th></tr></thead>
  <tbody>
    <tr><td>65%</td><td>300 g</td><td>195 g</td><td>目が詰まり、切りやすい</td></tr>
    <tr><td>75%</td><td>300 g</td><td>225 g</td><td>気泡が大きく、しっとり</td></tr>
    <tr><td>85%</td><td>300 g</td><td>255 g</td><td>平たく広がりやすい</td></tr>
  </tbody>
</table>
<h3>計算</h3>
<pre><code>water = flour * hydration
# 300 g の粉、75% なら
water = 300 * 0.75  # 225 g</code></pre>
<figure>
  <svg viewBox="0 0 640 200" role="img" aria-label="焼き上がりの断面の図"><rect width="640" height="200" fill="#e8dcc6"/><ellipse cx="320" cy="110" rx="220" ry="70" fill="#c9995a"/></svg>
  <figcaption>75% で焼いた断面</figcaption>
</figure>
<hr>
<h4>まとめ</h4>
<p>まずは 70% から始め、扱えるようになったら 5% ずつ増やすのが近道です。</p>
</div></div>
`;

function ReaderArticleSample({ title, html }: { title: string; html: string }) {
  return (
    <div style={{ padding: 24, background: "var(--color-background)", minHeight: "100vh" }}>
      <article className="graphium-reader-article" lang="ja">
        <h1 className="graphium-reader-title">{title}</h1>
        <div className="graphium-reader-body" dangerouslySetInnerHTML={{ __html: html }} />
      </article>
    </div>
  );
}

const meta: Meta<typeof ReaderArticleSample> = {
  title: "Asset Browser / ReaderArticle",
  component: ReaderArticleSample,
  parameters: {
    layout: "fullscreen",
    docs: {
      description: {
        component:
          "URL 素材の Reader 本文の組み方。段落の間・見出しの大きさ・リストの記号・引用・コード・表を app.css の .graphium-reader-article が決める。",
      },
    },
  },
};
export default meta;
type Story = StoryObj<typeof ReaderArticleSample>;

/** 記事に出てくる要素をひととおり並べた見本 */
export const Article: Story = {
  args: { title: "高加水のパンは何が違うのか — 加水率を 3 段階で整理する", html: SAMPLE_HTML },
};

/** 段落だけの記事。段落の間が空くことを確かめる */
export const ParagraphsOnly: Story = {
  args: {
    title: "発酵の見きわめ",
    html: "<div><p>生地が 2 倍になったら、指に粉を付けて押します。</p><p>跡がゆっくり戻れば、ちょうどよい状態です。</p><p>すぐ戻るなら、もう少し待ちます。</p></div>",
  },
};
