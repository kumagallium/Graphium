# 論文から手順と計画を作る <Badge type="info" text="2026-12-27 更新" />

論文や文書から手順を取り出し、計画ノートにするまでの動きと、その根拠をまとめたページです。測り直すたびに、このページの結論と表を書き換えます。何をいつ変えたかは、いちばん下の[更新の履歴](#history)に残します。

<div class="lv-scope">
<span><b>対象</b> 手順の抽出、値の付き先、名寄せ、分野のスキル、計画の根拠の照合</span>
<span><b>測った範囲</b> 手順の抽出は、材料合成の論文。値の付き先は、AI が作った短い文。どれも小さな規模</span>
<span><b>時点</b> 2026-11-06〜12-25 の測定（いちばん新しいものは 12-25、v0.233）</span>
</div>

## いまの結論 {#now}

<div class="lv-strip">
<div class="lv-col lv-col-main">
<div class="lv-col-title">結論</div>

**弱いのは、操作や材料の取りこぼしより、つながりと条件でした。** 受け渡しに名前を付けさせ、値の付き先は言い回しで決めます。計画には、項目が何に基づくかを照らし合わせた節を足します。

</div>
<div class="lv-col">
<div class="lv-col-title">根拠</div>

指示を直すと、直す材料にした論文（PDF 7 本）で、つながりの F1 は `Claude Opus 5` が 0.71 → 0.84、`gpt-5.6-luna` が 0.68 → 0.79 になりました。`gpt-oss-120b` は変わりませんでした。

</div>
<div class="lv-col lv-col-gap">
<div class="lv-col-title">まだ分かっていないこと</div>

日本語の出力で抽出したときの精度は測っていません。値の付き先は、実際のノートの文では測っていません。計画が良い案かどうかは、この測定では分かりません。

</div>
</div>

モデルごとの手順の抽出と、計画の根拠の確認の点は、[AI モデルの選び方](/ja/evaluations/choosing-a-model#by-task)にまとめています。

## 手順の抽出で、何が取れるか {#extraction}

**手順を抽出してノート化** は、後の手順が使う成果物に、作った手順で印を付け、使う側と同じ名前で書かせます。一度だけ書かれた純度や形状は、原料ごとに書き分けさせます。組成だけを変えたシリーズは、1 本の手順にまとめさせます。

意味で照合する採点で、直す前と後を比べました。題材は公開論文の PDF 7 本と、短い文章 5 本（確認用）です。数字は範囲内 F1 で、測定や評価の手順を適合率の分母から外した値です。つながりが弱い主な原因は、途中の成果物に名前が無いことだと考えています。

::: details 項目ごとの前後と、受け渡しに名前が付く割合

| モデル（PDF 7 本・直す前 → 後） | 操作 | 材料 | 装置 | つながり | 条件 |
|---|---|---|---|---|---|
| `Claude Opus 5` | 0.88 → 0.88 | 0.93 → 0.92 | 0.82 → 0.93 | 0.71 → 0.84 | 0.67 → 0.71 |
| `gpt-5.6-luna` | 0.93 → 0.87 | 0.95 → 0.90 | 0.75 → 0.83 | 0.68 → 0.79 | 0.59 → 0.69 |
| `gpt-oss-120b` | 0.78 → 0.70 | 0.74 → 0.75 | 0.44 → 0.42 | 0.52 → 0.51 | 0.51 → 0.54 |

| 受け渡しに名前が付く割合 | 直す前（PDF 7 本／確認用 5 本） | 直したあと（12 本） |
|---|---|---|
| `Claude Opus 5` | 40% ／ 33% | 100% |
| `gpt-5.6-luna` | 4% ／ 11% | 99% |
| `gpt-oss-120b` | 79% ／ 96% | 97% |

:::

下がった項目もあります。主なものは、`gpt-5.6-luna` の操作（0.93 → 0.87）と材料（0.95 → 0.90）、`gpt-oss-120b` の操作（0.78 → 0.70）、確認用の `gpt-5.6-luna` の装置（0.78 → 0.62）と条件（0.69 → 0.64）、確認用の `gpt-oss-120b` の材料（0.79 → 0.74）と条件（0.60 → 0.55）です。

<figure class="lv-fig">
<svg viewBox="0 0 680 230" role="img" aria-label="つながりの F1 の直す前と直したあと。Claude Opus 5 は 0.71 から 0.84、gpt-5.6-luna は 0.68 から 0.79、gpt-oss-120b は 0.52 から 0.51。">
<g class="lv-grid"><line x1="170" y1="44" x2="170" y2="170"/><line x1="260" y1="44" x2="260" y2="170"/><line x1="350" y1="44" x2="350" y2="170"/><line x1="440" y1="44" x2="440" y2="170"/><line x1="530" y1="44" x2="530" y2="170"/><line x1="620" y1="44" x2="620" y2="170"/></g><g class="lv-c"><circle cx="178" cy="20" r="6"/></g><text x="192" y="25">直す前</text><g class="lv-a"><circle cx="268" cy="20" r="6"/></g><text x="282" y="25">直したあと</text><text class="lv-t" x="152" y="71" text-anchor="end">Claude Opus 5</text><g class="lv-c"><line x1="449" y1="66" x2="566" y2="66"/><circle cx="449" cy="66" r="7"/></g><g class="lv-a"><circle cx="566" cy="66" r="7"/></g><text class="lv-t lv-num" x="580" y="71">0.71 → 0.84</text><text class="lv-t" x="152" y="111" text-anchor="end">gpt-5.6-luna</text><g class="lv-c"><line x1="422" y1="106" x2="521" y2="106"/><circle cx="422" cy="106" r="7"/></g><g class="lv-a"><circle cx="521" cy="106" r="7"/></g><text class="lv-t lv-num" x="535" y="111">0.68 → 0.79</text><text class="lv-t" x="152" y="151" text-anchor="end">gpt-oss-120b</text><g class="lv-c"><circle cx="278" cy="146" r="8"/></g><g class="lv-a"><circle cx="269" cy="146" r="5"/></g><text class="lv-t lv-num" x="294" y="151">0.52 → 0.51</text><g class="lv-axis"><text x="170" y="190" text-anchor="middle">0.4</text><text x="260" y="190" text-anchor="middle">0.5</text><text x="350" y="190" text-anchor="middle">0.6</text><text x="440" y="190" text-anchor="middle">0.7</text><text x="530" y="190" text-anchor="middle">0.8</text><text x="620" y="190" text-anchor="middle">0.9</text><text x="395" y="216" text-anchor="middle">つながりの範囲内 F1（右ほど良い）</text></g>
</svg>
<figcaption>図 1: つながりの F1（PDF 7 本、各 2 回）。Claude と gpt-5.6-luna は上がり、gpt-oss-120b は変わりませんでした。</figcaption>
</figure>

純度は、PDF 7 本の正解 9 件を 2 回ずつ抽出した 18 件で数えました。`Claude Opus 5` は 9 件 → 18 件、`gpt-5.6-luna` は 1 件 → 11 件、`gpt-oss-120b` は 5 件 → 0 件です。

気をつける点:

- **測定や評価の手順も拾います。** ノートには残したい手順ですが、合成だけを正解にした採点では適合率が下がります。合成だけにしたいときは、[分野のスキル](#skills)を使う方法があります。
- **直した指示の効果は、モデルで違います。** `gpt-oss-120b` はつながりが伸びず、純度はほとんど書かなくなりました。理由は確かめていません。
- **組成の違う手順を複製することがあります。** 手順が 12 以上あり、見出しの種類の 3 倍以上あるときは、1 回だけ書き直させます。
- **新しい指示で取り込んだノートのグラフは、この測定ではアプリの画面で確かめていません。**

## 値の付き先は、言い回しで決める {#value-owner}

量・温度・時間などに **パラメータ** の印を付けると、付き先は、いちばん近い項目ではなく、文の言い回しで決まります。はっきりしないときは、ステップの **条件** に入ります。温度・時間・回転数・圧力は条件に付けます。

初めて見る 60 文・値 131 個で、直した後の決まりを 1 回だけ採点しました。

| 付け方 | 正しい | 別の項目に付いた | 項目に付かず条件に入った |
|---|---|---|---|
| いちばん近い項目 | 71 | 60 | 0 |
| 言い回し | 100 | 3 | 28 |

<figure class="lv-fig">
<svg viewBox="0 0 680 270" role="img" aria-label="値 131 個の付き先。正しいものは 71 から 100 に増え、別の項目に付いたものは 60 から 3 に減り、項目に付かず条件に入ったものは 0 から 28 になった。">
<g class="lv-c"><line x1="176" y1="20" x2="200" y2="20"/></g><text x="210" y="25">いちばん近い項目</text><g class="lv-a"><line x1="356" y1="20" x2="380" y2="20"/></g><text x="390" y="25">言い回し</text><text class="lv-t lv-t-strong" x="160" y="74" text-anchor="end">正しい</text><g class="lv-c"><line x1="175" y1="60" x2="530" y2="60"/></g><text class="lv-t lv-num" x="542" y="65">71</text><g class="lv-a"><line x1="175" y1="82" x2="675" y2="82"/></g><text class="lv-t lv-num" x="650" y="73">100</text><text class="lv-t lv-t-strong" x="160" y="144" text-anchor="end">別の項目に付いた</text><g class="lv-c"><line x1="175" y1="130" x2="475" y2="130"/></g><text class="lv-t lv-num" x="487" y="135">60</text><g class="lv-a"><line x1="175" y1="152" x2="190" y2="152"/></g><text class="lv-t lv-num" x="202" y="157">3</text><text class="lv-t lv-t-strong" x="160" y="207" text-anchor="end">項目に付かず</text><text class="lv-t lv-t-strong" x="160" y="225" text-anchor="end">条件に入った</text><text class="lv-t lv-num" x="175" y="205">0</text><g class="lv-a"><line x1="175" y1="222" x2="315" y2="222"/></g><text class="lv-t lv-num" x="327" y="227">28</text>
</svg>
<figcaption>図 2: 値 131 個の付き先（2 組目、AI が作った文）。条件に入った値は、値を押して選び直せます。</figcaption>
</figure>

気をつける点:

- **条件に入る値は増えます。** 多かったのは、複数の項目に掛かる値、性質の名前が決まりに無い値、項目と値のあいだにほかの言葉が長く入る文です。
- **すでに付いている印は変わりません。** 書き換えると、前に読んだグラフが黙って変わるためです。
- **日本語と英語で測りました。** 韓国語は基本の言い回しの決まりだけを入れてあり、精度は確かめていません。

詳しい使い方は[値の付き先](/ja/labels-and-provenance#value-owner)にあります。

## 名前を揃える {#names}

取り込んだ名前は、書庫の名前に[揃えます](/ja/materials-and-citations#aligning-extracted-names)。迷ったら寄せない側に倒します。手順・パラメータ・材料・成果物では、限定する語を落とすだけの寄せを規則で止めます。

公開論文 7 本を 1 本ずつ取り込み、2 本以上の論文に出てくる名前を数えました。抽出の指示を直す前（v0.120.8）の抽出で測りました。正誤の判定は AI です。

::: details 名寄せの件数

| | 共通の名前（名寄せ前 → 後） | 寄せの件数 | 同じもの | 文脈次第 | 違うもの |
|---|---|---|---|---|---|
| 寄せを控えめにした今の版 | Claude 37 → 41〜44、luna 21〜22 → 24〜25、gpt-oss 13〜16 → 16〜18 | 72 | 66 | 4 | 2 |

:::

共通の名前の増え方は 1〜2 割で、誤りは 3% でした。F1 の変化は、どのモデルでも ±0.03 以内です。

気をつける点:

- **汎用の名前を、特定の機種の名前に寄せた例が 2 件残りました。** 機種の書かれていない X 線回折装置の例です。この向きは、まだ止めていません。
- **装置は、規則では止めていません。** メーカー名や型番を落として一般名に寄せたいためです。AI への指示に任せています。
- **同じ回に取り込んだ 7 本の間でだけ測っています。** すでに大きな書庫に足したときの寄せ方は測っていません。

## 分野のスキルを足す {#skills}

手順の抽出には、[スキル](/ja/ai-chat-and-ask#skill-where-to-use)を足せます。本文は内部の指示の末尾に足され、出力の形式は変わりません。既定はスキルなしで、分野の決まりごとはアプリに入れません。

PDF 7 本と短い文章 5 本（計 12 本）で、測定や評価を手順にしないと書いた材料のスキルを測りました。表は、測定・評価の手順の割合です。見出しの語で数えた下限です。

| モデル | スキルなし | 材料のスキル | 分野違い（パン作り）のスキル |
|---|---|---|---|
| `Claude Opus 4.7` | 26% | 0% | 28% |
| `gpt-oss-120b` | 25% | 1% | 23% |

- **適合率は上がりました。** 手順の適合率は `Claude Opus 4.7` が 0.54 → 0.88、`gpt-oss-120b` が 0.63 → 0.89 です。出力が正解の範囲に寄った結果で、抽出が賢くなったわけではありません。
- **再現率と範囲内 F1 に、目立った低下は見えませんでした。** 12 本では、±0.1 ほどの差は見分けられません。
- **分野違いのスキルは、目に見える影響が出ませんでした。** 24 回の出力に、パン作りの語は 0 回でした。`gpt-oss-120b` の手順の数と属性の数は動きましたが、1 回だけなので揺れと見分けられません。

気をつける点:

- **測定も手順にしたい研究室には、このスキルは合いません。**
- **測ったのは、材料の英語のスキル 1 本です。** 長いスキル、複数のスキル、日本語のスキル、矛盾する指示は測っていません。
- **`gpt-oss-120b` では、手順を丸ごと複製する回がありました。** 材料のスキルで 24 回中 2 回、スキルなしでも 24 回中 1 回です。スキルが増やしたかは、この回数では言えません。書き直した後も残ったのか、書き直しが走らなかったのかは、確かめていません。
- **`gpt-oss-120b` は、材料・装置の印が 1 つも無い出力が 60 回中 7 回ありました。スキルなしでも起きていて（スキルなし 3・材料のスキル 3・パンのスキル 1）、スキルが増やしたとは言えません。**

::: details 測った材料のスキル（写して出発点に使えます）

```
This vault records inorganic materials synthesis in our lab. Follow these conventions when the source is a materials paper or protocol.

Scope
- Make steps only for sample preparation: from weighing the raw materials to the final sample that is measured (powder, pellet, ingot, film, crystal).
- Do not make steps for characterization or property measurement (diffraction, microscopy, spectroscopy, transport, magnetic or thermal measurements). If the source reports them, leave them out.

Conditions
- For every heating step, record temperature, holding time, atmosphere and heating or cooling rate as attributes when the source states them. Keep the unit exactly as written.
- For every milling, mixing or pressing step, record time, speed, pressure and the medium (for example the solvent or ball material) when stated.
- Record the nominal composition and the purity of each raw material when stated.

Names
- Name a step by the operation alone (for example "Ball milling", "Calcination", "Sintering", "Annealing", "Quenching"), not by the sample.
- Name an intermediate by what it is after the step (for example "calcined powder", "green pellet", "sintered pellet").
```

:::

## 計画の出どころを照らし合わせる {#grounding}

計画ノートを作ると、AI が条件・材料・装置・手順を、参考ノートと回答に照らし合わせます。結果は、ノートの最後の[この計画の出どころ](/ja/ai-chat-and-ask#where-the-plan-comes-from)の節に足します。計画の良し悪しは判定しません。

照合は、設定の **翻訳・手順・計画のモデル** の欄（空欄なら **基本のモデル**）で[動きます](/ja/settings#model-by-feature)。

5 本の計画から作った、わざと誤りを仕込んだ 15 版と、元の計画 6 本を、それぞれ 1 回ずつ照合しました。

| 照合役 | 仕込んだ 15 版のうち拾えた数 | 仕込んでいない計画で挙げた項目 | そのうち誤警報 |
|---|---|---|---|
| `Claude Opus 5` | 15 | 6 | 0 |
| `gpt-5.6-luna` | 15 | 6 | 0 |
| `gpt-oss-120b` | 13 | 9 | 8 |

- **`gpt-oss-120b` の、仕込んだ誤りの見逃しは 2 件でした。** 書き換えた予備加熱の温度を「回答の提案」としました。仕込んでいない元の計画でも、ほかの 2 つが挙げた補われた細部の多くは挙げませんでした。
- **雰囲気の書き換えを拾った 3 件は、「根拠なし」でした。** `gpt-oss-120b` は、正しい理由で拾えたとは限りません。元の計画でも同じ条件を「根拠なし」としていた例があるためです。
- **挙がらなくても、根拠があるとは限りません。** 照合が挙げなかった本当の誤りは、数えていません。
- **仕込まなくても、根拠の無い項目はありました。** 撹拌の有無や焼成の雰囲気などを、AI が計画を組み立てるときに補っていました。
- **`gpt-oss-120b` の誤警報 8 件は、すべて 1 回の照合から出ました。** 回答に書いてある条件の読み落としでした。このモデルで挙がった項目は、回答と見比べてください。
- **照合には時間がかかります。** 時間の中央値は 25〜41 秒でした（最長は 94 秒）。

気をつける点:

- **仕込みの型は実質 3 つです。** 書き換えた温度と足した材料は、5 本とも同じでした。
- **根拠のある計画でも、実験として悪い案のことはあります。**

### 行ごとの工程ノートの値 {#row-values}

これは照合とは別の、計画を作るときの動きです。行ごとの工程ノートでは、1 行目の値そのものを探して置き換えます。名前で探すと、同じ「温度」と呼ばれる別の工程の値まで変わるためです。共通の手順は、どの行の値でも成り立つ書き方にさせています。

## 試して、採らなかったこと {#not-adopted}

| 試したこと | 分かったこと | そのときの記録 |
|---|---|---|
| 値を、いちばん近い項目に付ける | 初めて見る 131 個のうち 60 個が、別の項目に付いた（AI が作った文） | [量や時間の付き先](/ja/evaluations/value-owner-wording) |
| 受け渡しの名前だけを足した指示 | 確認用の短い文章で、操作と材料の数字が下がった。名前のためだけの手順と、手順の複製が出た | [意味で測り直した抽出の精度](/ja/evaluations/extraction-accuracy-by-meaning) |
| 最初の版の名寄せ | 共通の名前は 2〜6 割増えたが、寄せの 1 割近くが誤りだった | [論文から手順を取る](/ja/evaluations/papers-to-procedures) |
| 計画を、後知恵で検証する | 手順ノートを見せても題と要旨だけでも、3 つのどれかが当たる割合は 0.90 で差が出なかった。正解を作り直すまで保留 | [計画の根拠の照合](/ja/evaluations/plan-grounding-check) |

## 測り方と限界 {#method}

| | |
|---|---|
| 抽出の題材 | 公開データセット [MatPROV](https://huggingface.co/datasets/MatPROV-project/MatPROV) の論文。正解は合成の手順だけ。抽出は CC-BY の PDF 7 本＋短い文章 5 本（確認用）で各 2 回。名寄せは PDF 7 本。スキルの測定も同じ 12 本（PDF 7 本と短い文章 5 本。見本の 1 本を除く） |
| 抽出の採点 | 予測と正解の対応表を判定役の AI が作り、つながりはコードで数える。出力は英語 |
| 値の付き先の題材 | 決まりを知らない別の AI が、文と正しい付き先を作った。各組 60 文（日本語 40・英語 20） |
| 計画の照合の題材 | 論文の手順ノートを参考にした回答 2 本から、3 つのモデルで作った計画 6 本 |

読むときに気をつけること：

- **測定は小さな規模です。** 1 本の論文で、抽出の数字は大きく動きます。
- **判定役は AI です。** `Claude Opus 5` や `Claude Opus 4.7` を使いました。Claude の出力に甘い可能性は確かめていません。
- **測定の間で、判定役が違います。** スキルの測定の点は、直す前後を比べた測定の点と比べられません。
- **値の付き先の文は、AI が作ったものです。** 実際のノートの書き方では、割合が変わります。
- **日本語の出力での抽出の精度は測っていません。** 正解が英語のためです。
- **指示の例の 1 つ（原料と純度の書き方）が、確認用の 1 本の文言と同じです。** 以前からある例です。
- **手つかずの確認用データはありません。** 直す材料にした PDF 7 本で測り直しました。確認用の 5 本も、途中の版の副作用探しに使いました。スキルの測定の題材も、抽出の指示を直す材料にした題材と同じです。
- **値の付き先の 2 組は、同じ AI が作りました。**
- **つながりの採点は、アプリの規則の近似です。**
- **範囲内 F1 には、複製が見えません。**

## 更新の履歴 {#history}

新しい順です。それぞれの回の題材・件数・細かい結果は、リンク先の記録にあります。

| 日付 | 何が変わったか | そのときの記録 |
|---|---|---|
| 2026-12-27 | これまでの 5 つの測定を、このページにまとめた | — |
| 2026-12-25 | 値の付き先を、いちばん近い項目から、言い回しで決める形にした。はっきりしないときは条件に入れる | [量や時間の付き先](/ja/evaluations/value-owner-wording) |
| 2026-12-21 | 手順の抽出に足せるようにしたスキルを測った。渡し方も既定も変えなかった | [分野のスキルは手順の抽出に効くか](/ja/evaluations/skills-in-procedure-extraction) |
| 2026-11-06 | 計画の根拠の照合を、仕込んだ誤りで測った。後知恵の検証は保留にした | [計画の根拠の照合](/ja/evaluations/plan-grounding-check) |
| 2026-11-06 | 意味で照合する採点で測り直した。弱いのはつながりと条件と分かり、受け渡しの名前などの指示を直した。完全一致の F1 は、この採点に置き換えた | [意味で測り直した抽出の精度](/ja/evaluations/extraction-accuracy-by-meaning) |
| 2026-11-06 | 名前の完全一致で抽出を測った（操作の再現率 0.6〜0.8）。名寄せを、迷ったら寄せない側に倒した | [論文から手順を取る](/ja/evaluations/papers-to-procedures) |

<style scoped>
.lv-scope {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 20px;
  margin: 16px 0 8px;
  padding: 10px 14px;
  border: 1px solid var(--vp-c-divider);
  border-radius: 8px;
  background: var(--vp-c-bg-soft);
  font-size: 14px;
  line-height: 1.7;
}
.lv-scope b { margin-right: 6px; color: var(--vp-c-text-2); font-weight: 600; }
.lv-strip {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 12px;
  margin: 16px 0;
}
@media (max-width: 720px) { .lv-strip { grid-template-columns: 1fr; } }
.lv-col {
  padding: 12px 16px 4px;
  border: 1px solid var(--vp-c-divider);
  border-top: 3px solid var(--vp-c-divider);
  border-radius: 8px;
  font-size: 15px;
}
.lv-col-main { border-top-color: var(--lv-a); }
.lv-col-gap { border-top-color: var(--lv-b); }
.lv-col-title { font-size: 13px; font-weight: 600; color: var(--vp-c-text-2); }
.lv-col p { margin: 8px 0; line-height: 1.8; }
.lv-models td:nth-child(-n+6), .lv-models th:nth-child(-n+6) { white-space: nowrap; }
.lv-fig { margin: 20px 0; }
.lv-fig svg {
  --lv-a: #2f8f5b; --lv-b: #b7791f; --lv-c: #7d838c;
  display: block; width: 100%; height: auto;
  border: 1px solid var(--vp-c-divider); border-radius: 8px;
  background: var(--vp-c-bg);
}
.lv-strip { --lv-a: #2f8f5b; --lv-b: #b7791f; }
.dark .lv-fig svg { --lv-a: #5fc08a; --lv-b: #e0a83e; --lv-c: #a3a9b2; }
.dark .lv-strip { --lv-a: #5fc08a; --lv-b: #e0a83e; }
.lv-fig figcaption { margin-top: 8px; font-size: 14px; color: var(--vp-c-text-2); line-height: 1.7; }
.lv-fig text { font-size: 13px; fill: var(--vp-c-text-2); }
.lv-fig .lv-t { font-size: 14px; fill: var(--vp-c-text-1); }
.lv-fig .lv-t-strong { font-weight: 600; }
.lv-fig .lv-num { font-variant-numeric: tabular-nums; }
.lv-grid line { stroke: var(--vp-c-divider); stroke-width: 1; }
.lv-band-a { fill: var(--lv-a); opacity: .10; }
.lv-band-b { fill: var(--lv-b); opacity: .10; }
.lv-band-c { fill: var(--lv-c); opacity: .12; }
.lv-a line, .lv-a polyline { stroke: var(--lv-a); }
.lv-b line, .lv-b polyline { stroke: var(--lv-b); }
.lv-c line, .lv-c polyline { stroke: var(--lv-c); }
.lv-a circle { fill: var(--lv-a); }
.lv-b circle { fill: var(--lv-b); }
.lv-c circle { fill: var(--lv-c); }
.lv-fig line, .lv-fig polyline { stroke-width: 2.5; stroke-linecap: round; fill: none; }
.lv-fig .lv-grid line { stroke-width: 1; }
.lv-line polyline { stroke-width: 2; }
</style>
