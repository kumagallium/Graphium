# AI モデルの選び方 <Badge type="info" text="2026-12-27 更新" />

Graphium の AI 機能を、どのモデルで動かすとどうなるか。これまでの測定を 1 枚にまとめたページです。測り直すたびに、このページの結論と表を書き換えます。何をいつ変えたかは、いちばん下の[更新の履歴](#history)に残します。

<div class="lv-scope">
<span><b>対象</b> API で使える公開モデル 7 個</span>
<span><b>測った範囲</b> アプリの AI 機能 34 作業・難しさ 3 段</span>
<span><b>時点</b> 2026-12-24〜27 の測定（v0.234.3、一部 v0.234.5。目印の一部は v0.234.10）</span>
</div>

## いまの結論 {#now}

<div class="lv-strip">
<div class="lv-col lv-col-main">
<div class="lv-col-title">結論</div>

**モデルは、大きさでは選べません。** 7 つは、平均で 3 つの組に分かれました。差がどれだけ出るかは、作業ごとに違います。

</div>
<div class="lv-col">
<div class="lv-col-title">根拠</div>

31B の `gemma` が、120B の `gpt-oss` より上でした。上の組と下の組の差は、やさしい題材では小さく、難しい題材で大きくなりました。

</div>
<div class="lv-col lv-col-gap">
<div class="lv-col-title">まだ分かっていないこと</div>

本物の録音と手書きでは測っていません。人による採点もありません。上の組の 3 つの順は決まっていません。

</div>
</div>

<figure class="lv-fig">
<svg viewBox="0 0 680 356" role="img" aria-label="7 つのモデルの平均順位と 95% 区間。上の組は DeepSeek・GLM・Kimi、中の組は gemma・Qwen、下の組は gpt-oss・MedLLM。">
<rect class="lv-band-a" x="8" y="46" width="664" height="96" rx="6"/>
<rect class="lv-band-b" x="8" y="146" width="664" height="66" rx="6"/>
<rect class="lv-band-c" x="8" y="216" width="664" height="66" rx="6"/>
<g class="lv-grid">
<line x1="170" y1="40" x2="170" y2="290"/><line x1="250" y1="40" x2="250" y2="290"/><line x1="330" y1="40" x2="330" y2="290"/><line x1="410" y1="40" x2="410" y2="290"/><line x1="490" y1="40" x2="490" y2="290"/><line x1="570" y1="40" x2="570" y2="290"/><line x1="650" y1="40" x2="650" y2="290"/>
</g>
<text class="lv-t lv-t-strong" x="20" y="68">上の組</text>
<text class="lv-t lv-t-strong" x="20" y="168">中の組</text>
<text class="lv-t lv-t-strong" x="20" y="238">下の組</text>
<g class="lv-a">
<text class="lv-t" x="152" y="68" text-anchor="end">DeepSeek</text><line x1="210" y1="64" x2="266" y2="64"/><circle cx="238" cy="64" r="6"/><text class="lv-t lv-num" x="276" y="68">1.85</text>
<text class="lv-t" x="152" y="98" text-anchor="end">GLM</text><line x1="234" y1="94" x2="298" y2="94"/><circle cx="265" cy="94" r="6"/><text class="lv-t lv-num" x="308" y="98">2.19</text>
<text class="lv-t" x="152" y="128" text-anchor="end">Kimi</text><line x1="282" y1="124" x2="330" y2="124"/><circle cx="307" cy="124" r="6"/><text class="lv-t lv-num" x="340" y="128">2.71</text>
</g>
<g class="lv-b">
<text class="lv-t" x="152" y="172" text-anchor="end">gemma</text><line x1="386" y1="168" x2="458" y2="168"/><circle cx="420" cy="168" r="6"/><text class="lv-t lv-num" x="468" y="172">4.13</text>
<text class="lv-t" x="152" y="202" text-anchor="end">Qwen</text><line x1="426" y1="198" x2="490" y2="198"/><circle cx="462" cy="198" r="6"/><text class="lv-t lv-num" x="500" y="202">4.65</text>
</g>
<g class="lv-c">
<text class="lv-t" x="152" y="242" text-anchor="end">gpt-oss</text><line x1="562" y1="238" x2="602" y2="238"/><circle cx="579" cy="238" r="6"/><text class="lv-t lv-num" x="612" y="242">6.11</text>
<text class="lv-t" x="152" y="272" text-anchor="end">MedLLM</text><line x1="570" y1="268" x2="618" y2="268"/><circle cx="598" cy="268" r="6"/><text class="lv-t lv-num" x="628" y="272">6.35</text>
</g>
<g class="lv-axis">
<text x="170" y="310" text-anchor="middle">1</text><text x="250" y="310" text-anchor="middle">2</text><text x="330" y="310" text-anchor="middle">3</text><text x="410" y="310" text-anchor="middle">4</text><text x="490" y="310" text-anchor="middle">5</text><text x="570" y="310" text-anchor="middle">6</text><text x="650" y="310" text-anchor="middle">7</text>
<text x="410" y="338" text-anchor="middle">平均順位（左ほど良い）</text>
</g>
</svg>
<figcaption>図 1: 画像を除く 31 作業の平均順位。点が平均、横線が 95% 区間です。上の組の 3 つの順は、アプリの直しの有無と数え方で入れ替わるので、決まりません。</figcaption>
</figure>

表と図では、モデル名を短く書きます。DeepSeek は `DeepSeek-V4.1-Flash`、GLM は `GLM-5.3-Flash`、Kimi は `Kimi-K2.7-Code`、gemma は `gemma-4-31B-it`、Qwen は `Qwen3.6-35B-A3B`、gpt-oss は `gpt-oss-120b`、MedLLM は `Weblab-MedLLM-gpt-oss-120b` です。

## モデルごとの姿 {#models}

点は 0〜1 で、大きいほど良い値です。速さは 1 件あたりの秒の中央値で、API の混み具合で変わります。

<div class="lv-models">

| モデル | 組 | 平均順位 | いちばん難しい段 | 速さ | 画像 | 気をつける点 |
|---|---|---|---|---|---|---|
| DeepSeek | 上 | 1.85 | .93 | 22 秒 | ○ | 会議の清書は .66 で、gemma（.79）より低い |
| GLM | 上 | 2.19 | .85 | 45 秒 | ○ | 点検は 1 件 253 秒かかる |
| Kimi | 上 | 2.71 | .88 | 42 秒 | ○ | 会議のまとめで時間切れがある（18 件中 2 件） |
| gemma | 中 | 4.13 | .72 | 10 秒 | ○ | 点検は .66。世界照合で、偽の主張 12 件のうち 6 件を支持した |
| Qwen | 中 | 4.65 | .71 | 26 秒 | ○ | ノートへの質問は .61、会議の清書は .49 |
| gpt-oss | 下 | 6.11 | .57 | 11 秒 | — | 点検で、誤った指摘が 1 回に平均 14.8 件あった |
| MedLLM | 下 | 6.35 | .53 | 22 秒 | — | チャットでノートを直す作業は .62 |

</div>

「いちばん難しい段」は、その段の点の平均です。画像の ○ は、画像を読めるモデルです。この列と速さは、後半に測った作業の値です（点は 21 作業、速さは 24 作業。gpt-oss と MedLLM の速さは画像を除く 21 作業）。

### 難しい題材ほど、差が開く {#by-difficulty}

<figure class="lv-fig">
<svg viewBox="0 0 680 290" role="img" aria-label="難しさの段ごとの平均点。やさしい段では .83 から .97 にまとまり、いちばん難しい段では .53 から .93 に広がる。">
<g class="lv-grid">
<line x1="150" y1="40" x2="540" y2="40"/><line x1="150" y1="84" x2="540" y2="84"/><line x1="150" y1="128" x2="540" y2="128"/><line x1="150" y1="172" x2="540" y2="172"/><line x1="150" y1="216" x2="540" y2="216"/><line x1="150" y1="260" x2="540" y2="260"/>
</g>
<g class="lv-axis">
<text x="140" y="44" text-anchor="end">1.0</text><text x="140" y="88" text-anchor="end">.9</text><text x="140" y="132" text-anchor="end">.8</text><text x="140" y="176" text-anchor="end">.7</text><text x="140" y="220" text-anchor="end">.6</text><text x="140" y="264" text-anchor="end">.5</text>
<text x="170" y="22" text-anchor="middle">やさしい</text><text x="350" y="22" text-anchor="middle">難しい</text><text x="530" y="22" text-anchor="middle">いちばん難しい</text>
</g>
<g class="lv-a lv-line">
<polyline points="170,62 350,57.6 530,70.8"/><circle cx="170" cy="62" r="4"/><circle cx="350" cy="57.6" r="4"/><circle cx="530" cy="70.8" r="4"/>
<polyline points="170,53.2 350,75.2 530,106"/><circle cx="170" cy="53.2" r="4"/><circle cx="350" cy="75.2" r="4"/><circle cx="530" cy="106" r="4"/>
<polyline points="170,62 350,70.8 530,92.8"/><circle cx="350" cy="70.8" r="4"/><circle cx="530" cy="92.8" r="4"/>
<text class="lv-t" x="546" y="72">DeepSeek .93</text><text class="lv-t" x="546" y="94">Kimi .88</text><text class="lv-t" x="546" y="113">GLM .85</text>
</g>
<g class="lv-b lv-line">
<polyline points="170,70.8 350,119.2 530,163.2"/><circle cx="170" cy="70.8" r="4"/><circle cx="350" cy="119.2" r="4"/><circle cx="530" cy="163.2" r="4"/>
<polyline points="170,88.4 350,114.8 530,167.6"/><circle cx="170" cy="88.4" r="4"/><circle cx="350" cy="114.8" r="4"/><circle cx="530" cy="167.6" r="4"/>
<text class="lv-t" x="546" y="160">gemma .72</text><text class="lv-t" x="546" y="179">Qwen .71</text>
</g>
<g class="lv-c lv-line">
<polyline points="170,110.4 350,189.6 530,229.2"/><circle cx="170" cy="110.4" r="4"/><circle cx="350" cy="189.6" r="4"/><circle cx="530" cy="229.2" r="4"/>
<polyline points="170,114.8 350,189.6 530,246.8"/><circle cx="170" cy="114.8" r="4"/><circle cx="530" cy="246.8" r="4"/>
<text class="lv-t" x="546" y="233">gpt-oss .57</text><text class="lv-t" x="546" y="252">MedLLM .53</text>
</g>
</svg>
<figcaption>図 2: 難しさの段ごとの平均点（後半の 21 作業）。やさしい段では .83〜.97 にまとまり、いちばん難しい段では .53〜.93 に広がります。</figcaption>
</figure>

「いちばん難しい」は、アプリが実際に受け取る大きさの題材です。難しさは差が出る向きに調整したので、ふだんの使い方での差は、これより小さいかもしれません。

### 質と速さは、別に見る {#speed}

<figure class="lv-fig">
<svg viewBox="0 0 680 350" role="img" aria-label="速さと平均順位の散布図。gemma は 10 秒で中位、DeepSeek は 22 秒で上位、GLM と Kimi は 40 秒台で上位。">
<g class="lv-grid">
<line x1="120" y1="40" x2="620" y2="40"/><line x1="120" y1="80" x2="620" y2="80"/><line x1="120" y1="120" x2="620" y2="120"/><line x1="120" y1="160" x2="620" y2="160"/><line x1="120" y1="200" x2="620" y2="200"/><line x1="120" y1="240" x2="620" y2="240"/><line x1="120" y1="280" x2="620" y2="280"/>
<line x1="120" y1="40" x2="120" y2="280"/>
</g>
<g class="lv-axis">
<text x="108" y="44" text-anchor="end">1</text><text x="108" y="84" text-anchor="end">2</text><text x="108" y="124" text-anchor="end">3</text><text x="108" y="164" text-anchor="end">4</text><text x="108" y="204" text-anchor="end">5</text><text x="108" y="244" text-anchor="end">6</text><text x="108" y="284" text-anchor="end">7</text>
<text x="120" y="302" text-anchor="middle">0</text><text x="220" y="302" text-anchor="middle">10</text><text x="320" y="302" text-anchor="middle">20</text><text x="420" y="302" text-anchor="middle">30</text><text x="520" y="302" text-anchor="middle">40</text><text x="620" y="302" text-anchor="middle">50</text>
<text x="370" y="330" text-anchor="middle">1 件あたりの秒（中央値。左ほど速い）</text>
<text x="20" y="24">平均順位（上ほど良い）</text>
</g>
<g class="lv-a"><circle cx="340" cy="75" r="7"/><text class="lv-t" x="353" y="80">DeepSeek</text><circle cx="570" cy="86" r="7"/><text class="lv-t" x="583" y="91">GLM</text><circle cx="540" cy="107" r="7"/><text class="lv-t" x="494" y="112">Kimi</text></g>
<g class="lv-b"><circle cx="220" cy="177" r="7"/><text class="lv-t" x="233" y="174">gemma</text><circle cx="380" cy="183" r="7"/><text class="lv-t" x="393" y="188">Qwen</text></g>
<g class="lv-c"><circle cx="230" cy="242" r="7"/><text class="lv-t" x="243" y="238">gpt-oss</text><circle cx="340" cy="250" r="7"/><text class="lv-t" x="353" y="255">MedLLM</text></g>
</svg>
<figcaption>図 3: 速さと平均順位（後半の作業）。gemma は中の組ですが、10 秒と速い側でした。gpt-oss と MedLLM の秒は、画像を除く 21 作業の値です。GLM と Kimi は上の組ですが、gemma の約 4 倍の時間がかかります。</figcaption>
</figure>

時間がかかる作業では、差がもっと開きます。点検は、gemma が 21 秒、GLM が 253 秒、Kimi が 256 秒でした。

## 作業で選ぶ {#by-task}

モデルによる差が大きい作業と、小さい作業があります。かっこの中は、1 位と最下位の点の差です。

| | 作業 | 測定から言えること |
|---|---|---|
| **差が大きい** | 点検（.64）、題付け（.54）、トピックの統合（.54）、関連メモ（.51）、計画の根拠の確認（.51）、手順の抽出（.50）、会議のまとめ（.47）、会議の清書（.46）、食い違う資料の併記（.44） | 点検・関連メモ・計画の根拠の確認は、上の組が目立って高い点だった |
| **差が小さい** | トピックの種類付け（.08）、声で書く（.09）、手書き 1 ページの書き起こし（.11）、MCP サーバーを言葉で探す（.12）、道具の画面を一言で頼む（.13）、録音のステップへの振り分け（.14） | 差が小さい結果だった。差が無いという意味ではない |
| **どれでも難しい** | 長く込み入った会議のまとめ | いちばん難しい段は、いちばん高いモデルで .55。誤りと抜けが残る |
| **画像が要る** | 手書きの書き起こし、印刷した計画への書き込み、書き起こした行の位置 | 画像を読める 5 つだけ。gpt-oss と MedLLM では動かない |

- **3 つの組は、平均で見たときの分け方です。** 計画の根拠の確認・世界照合・翻訳の専門語の一覧の 3 作業だけを見ると、この組は崩れます。
- **会議の清書は、上の組がそろって高いわけではありません。** Kimi（.81）と gemma（.79）が高く、DeepSeek（.66）と GLM（.64）を上回りました。GLM の .64 は、上限切れの 4 件を差し替えると .71 です。
- **翻訳は、差がほとんど見えません。** MedLLM を除く 6 つが .95 以上でした。
- 題付けは、正解か不正解かの 2 つで採点したので、点が粗く出ます。

### 34 作業すべての点 {#all-tasks}

点は 0〜1 の平均で、失敗は 0 点です。かっこの中は件数です。¹ は前半（12-24〜25）に測った作業、² は既定でオフの機能、³ は AI への指示を直したあとに測り直した作業です。⁴ は目印の `claude-opus-5-6` で、段をそろえて、およそ 3 件に 1 件（1 作業 6〜12 件）だけ流した値で、順位には入れていません（[目印との差](#landmark)）。「要約」は、会議のまとめのことです。

<div class="lv-all">

| 作業（件数） | DeepSeek | GLM | Kimi | gemma | Qwen | gpt-oss | MedLLM | Opus 5.6 ⁴<br>（目印） |
|---|---|---|---|---|---|---|---|---|
| **チャット** | | | | | | | | |
| ノートへの質問 ¹（36） | 1.00 | .94 | .89 | .75 | .61 | .64 | .64 | 1.00 |
| ノートの経緯や理由の説明 ¹（18） | .84 | .88 | .78 | .69 | .63 | .47 | .45 | 1.00 |
| じっくり調べてから答える ¹ ²（36） | .81 | .83 | .69 | .69 | .69 | .53 | .50 | 1.00 |
| チャットでノートを直す（24） | .99 | .99 | .96 | .89 | .83 | .95 | .62 | 1.00 |
| 回答をページに書き起こす（24） | .98 | .99 | .96 | .98 | .93 | .68 | .67 | .99 |
| **音声ノート** | | | | | | | | |
| 清書 ¹（36） | .66 | .64 | .81 | .79 | .49 | .35 | .37 | .99 |
| 要約 ¹ ³（18） | .71 | .73 | .69 | .64 | .52 | .33 | .26 | 1.00 |
| 要約のまとめ直し（24） | .92 | .73 | .87 | .70 | .58 | .60 | .61 | 1.00 |
| 声で書く（24） | .95 | .97 | .94 | .91 | .91 | .89 | .88 | .99 |
| 録音のステップへの振り分け（24） | .99 | 1.00 | .98 | .97 | .91 | .85 | .89 | 1.00 |
| 関連メモ（24） | .91 | .91 | .87 | .80 | .67 | .40 | .52 | 1.00 |
| **ナレッジ** | | | | | | | | |
| 資料からトピックのページを書く ¹（18） | .75 | .88 | .88 | .76 | .71 | .64 | .54 | 1.00 |
| トピックの改訂（24） | .95 | .89 | .95 | .87 | .67 | .61 | .60 | 1.00 |
| トピックの統合 ³（24） | .98 | .90 | .91 | .83 | .72 | .54 | .44 | 1.00 |
| 食い違う資料の併記（24） | .98 | .88 | .86 | .83 | .72 | .54 | .66 | .99 |
| 長い資料の下見（24） | .93 | .92 | .94 | .89 | .74 | .58 | .54 | 1.00 |
| トピックの種類付け（24） | .98 | .97 | .96 | .95 | .93 | .90 | .90 | 1.00 |
| **資料から作る** | | | | | | | | |
| 翻訳 ¹（36） | 1.00 | .99 | .99 | .99 | .98 | .95 | .86 | .99 |
| 翻訳の専門語の一覧（24） | .82 | .84 | .78 | .92 | .83 | .71 | .72 | .90 |
| 手順の抽出 ¹（36） | .94 | .90 | .85 | .76 | .61 | .44 | .48 | 1.00 |
| 回答からの実験計画 ¹（18） | .87 | .72 | .72 | .75 | .66 | .55 | .61 | 1.00 |
| 計画の根拠の確認（24） | 1.00 | .98 | .95 | .81 | .81 | .51 | .49 | 1.00 |
| 名寄せ（24） | .99 | 1.00 | .98 | .78 | .95 | .90 | .87 | 1.00 |
| **いつも基本のモデルで動くもの** | | | | | | | | |
| 出典照合 ¹（36） | .97 | .91 | .89 | .84 | .94 | .80 | .74 | 1.00 |
| 点検（24） | .99 | .90 | .95 | .66 | .76 | .37 | .35 | 1.00 |
| トピックの振り分け（24） | .98 | .98 | .95 | .81 | .77 | .68 | .70 | .99 |
| トピックの整理（24） | .99 | .99 | .97 | .96 | .93 | .84 | .82 | 1.00 |
| 題付け（24） | .75 | .46 | .58 | .38 | .50 | .25 | .21 | .67 |
| 世界照合 ²（24） | .92 | 1.00 | .96 | .62 | .96 | .92 | .96 | .78 |
| 道具の画面を一言で頼む（24） | .99 | .99 | .98 | .94 | .94 | .90 | .87 | 1.00 |
| MCP サーバーを言葉で探す（24） | .92 | .88 | .98 | .86 | .97 | .90 | .90 | 1.00 |
| **画像を読む作業（画像を読める 5 つ）** | | | | | | | | |
| 手書き 1 ページの書き起こし（24） | .97 | .98 | 1.00 | .89 | .99 | — | — | 1.00 |
| 印刷した計画への書き込み（24） | .82 | .86 | .86 | .64 | .74 | — | — | .96 |
| 書き起こした行の位置（24） | .95 | .96 | .86 | .91 | .82 | — | — | 1.00 |

</div>


## フロンティアモデルを目印に置く {#landmark}

公開モデルの点が、どのくらいの位置にあるのか。それを見るために、`claude-opus-5-6` を同じ 34 作業で流しました。段をそろえて、およそ 3 件に 1 件（1 作業 6〜12 件、計 312 件）です。**順位と組分けには入れていません。** 提供の形と料金が違い、題材を書いた AI と採点役が、目印と同じ Claude の系統だからです。作業ごとの点は、上の[34 作業すべての点](#all-tasks)のいちばん右の列にあります。

<figure class="lv-fig">
<svg viewBox="0 0 680 330" role="img" aria-label="Opus 5.6 と公開モデル 7 つの、同じ件での平均の点。Opus 5.6 は .98、上の組は .89〜.92、中の組は .78〜.81、下の組は .63〜.66。">
<g class="lv-grid">
<line x1="170" y1="30" x2="170" y2="270"/><line x1="266" y1="30" x2="266" y2="270"/><line x1="362" y1="30" x2="362" y2="270"/><line x1="458" y1="30" x2="458" y2="270"/><line x1="554" y1="30" x2="554" y2="270"/><line x1="650" y1="30" x2="650" y2="270"/>
</g>
<g class="lv-m"><text class="lv-t lv-t-strong" x="152" y="52" text-anchor="end">Opus 5.6</text><circle cx="628" cy="48" r="6"/><text class="lv-t lv-num" x="598" y="52" text-anchor="end">.98</text></g>
<g class="lv-a">
<text class="lv-t" x="152" y="82" text-anchor="end">DeepSeek</text><circle cx="574" cy="78" r="6"/><text class="lv-t lv-num" x="588" y="82">.92</text>
<text class="lv-t" x="152" y="112" text-anchor="end">GLM</text><circle cx="553" cy="108" r="6"/><text class="lv-t lv-num" x="567" y="112">.90</text>
<text class="lv-t" x="152" y="142" text-anchor="end">Kimi</text><circle cx="547" cy="138" r="6"/><text class="lv-t lv-num" x="561" y="142">.89</text>
</g>
<g class="lv-b">
<text class="lv-t" x="152" y="172" text-anchor="end">gemma</text><circle cx="470" cy="168" r="6"/><text class="lv-t lv-num" x="484" y="172">.81</text>
<text class="lv-t" x="152" y="202" text-anchor="end">Qwen</text><circle cx="442" cy="198" r="6"/><text class="lv-t lv-num" x="456" y="202">.78</text>
</g>
<g class="lv-c">
<text class="lv-t" x="152" y="232" text-anchor="end">gpt-oss</text><circle cx="327" cy="228" r="6"/><text class="lv-t lv-num" x="341" y="232">.66</text>
<text class="lv-t" x="152" y="262" text-anchor="end">MedLLM</text><circle cx="292" cy="258" r="6"/><text class="lv-t lv-num" x="306" y="262">.63</text>
</g>
<g class="lv-axis">
<text x="170" y="290" text-anchor="middle">.50</text><text x="266" y="290" text-anchor="middle">.60</text><text x="362" y="290" text-anchor="middle">.70</text><text x="458" y="290" text-anchor="middle">.80</text><text x="554" y="290" text-anchor="middle">.90</text><text x="650" y="290" text-anchor="middle">1.00</text>
<text x="410" y="316" text-anchor="middle">同じ件での平均の点（右ほど良い）</text>
</g>
</svg>
<figcaption>図 4: 画像を除く 31 作業の、同じ件での平均です。Opus 5.6 は目印で、順位には入れていません。</figcaption>
</figure>

| モデル | 同じ件での平均（画像を除く 31 作業） | Opus 5.6 以上だった作業（同じ件で） | Opus 5.6 より .10 以上低い作業（同じ件で） |
|---|---|---|---|
| Opus 5.6（目印） | .98 | — | — |
| DeepSeek | .92 | 6 | 7 |
| GLM | .90 | 6 | 8 |
| Kimi | .89 | 3 | 12 |
| gemma | .81 | 2 | 21 |
| Qwen | .78 | 2 | 19 |
| gpt-oss | .66 | 1 | 27 |
| MedLLM | .63 | 2 | 27 |

- **Opus 5.6 は、34 作業のうち 30 で、表の値が .99 以上でした。** この題材は Opus 5.6 には易しく、これより強いモデルどうしの差は、その 30 の作業では見えません。
- **上の組との差は、作業によります。** DeepSeek は 31 作業のうち 6 つで Opus 5.6 と並ぶか、上回りました。.10 以上離れたのは、会議の清書（.33）・会議のまとめ（.28）・資料からトピックのページを書く（.22）・ノートの経緯や理由の説明（.19）・じっくり調べてから答える（.17）・関連メモ（.11）・回答からの実験計画（.10）の 7 つです。差は、同じ件どうしで比べた値です。上の表の公開モデルの点は全件の値なので、引き算すると少し違います。
- **「どれでも難しい」は、公開モデルの中での話です。** 会議のまとめのいちばん難しい段は、公開モデルの最高が .55（6 件）でした。Opus 5.6 は、この段で流した 2 件とも要点を全部拾いました（同じ 2 件での公開モデルの最高は .60）。根拠の無い文や食い違う文は、2 件の 224 文のうち 4 文でした。2 件だけなので、目安です。
- **Opus 5.6 が落とした作業もあります。** 題付けは .67（いちばん難しい段の 3 件すべてが不正解）、世界照合は .78、翻訳の専門語の一覧は .90 でした。世界照合の 1 件は返事が空で、3 回流し直しても同じでした。食品の殺菌についての主張で、モデルの側が答えなかったと見ていますが、終わり方は記録していません。
- **画像の 3 作業**では、印刷した計画への書き込みが .96（同じ件での公開モデルの最高は .87）、ほかの 2 つは 1.00 でした。

読むときに気をつけること：

- **題材を書いたのも、文章の採点役も Claude です。** Opus 5.6 に甘く出るおそれがあります。機械で採点した 19 作業（画像を除く）だけで比べると、Opus 5.6 は .96、DeepSeek は .93 でした。採点役が見た 12 作業では 1.00 と .91 で、差が開きます。機械の採点で外れるのは採点役の偏りだけで、題材を書いた偏りは残ります。後半の文章の 6 作業（54 件）を別の会社の AI にも採点させると、点は平均で .01 低いだけでした。食い違う資料の併記だけは .10 低く出ました。前半の 6 作業は、2 人目では確かめていません。
- **およそ 3 件に 1 件です。** 1 作業あたり 6〜12 件なので、作業ごとの小さな差は言えません。
- **流した日が 2 つあります。** 前半の 9 作業は 12-24 に流した結果です。会議のまとめと後半の 24 作業は、12-27 に v0.234.10 で流しました。公開モデルを流した版とは違います。版の違いが点に効くかは、確かめていません。

## 設定では、どう選ぶか {#in-settings}

設定 → **AI** では、**基本のモデル** を 1 つ決め、変えたい機能だけを見出しの中で選びます。欄と、その欄で動く機能は[設定のページ](/ja/settings#model-by-feature)にあります。

| 見出し | この見出しの作業で、測定から言えること |
|---|---|
| **基本のモデル** | 点検（差 .64）とトピックの振り分け（差 .30）は、いつもこのモデルで動く |
| **チャット** | ノートへの質問は、上の組が .89〜1.00、ほかは .61〜.75 |
| **音声ノート** | 声で書く・ステップへの振り分けは差が小さい。清書とまとめは差が大きく、上の組でも清書が低いモデルがある |
| **ナレッジ** | 統合・改訂・食い違う資料の併記は、上の組が .86〜.98、下の組が .44〜.66 |
| **資料から作る** | 翻訳は差が小さい。手順の抽出と計画の根拠の確認は差が大きい |

以前は、AI の仕事を「軽い・標準・高度」の 3 段に分け、段ごとにモデルを選ぶ形でした。測ってみると、段をまたいで強いモデルも、段の中で作業ごとに差が出るモデルもあったので、2026-12-24 にやめました。

## ここに無いモデル {#others}

| モデル | 分かっていること | 測った日 |
|---|---|---|
| `Qwen3-VL-30B-A3B-Instruct` | つなぎ方を合わせる前は、32 作業のうち 13 が合格線以上。チャットでツールを受け付けない。合わせると、ノートへの質問は届いた | 2026-12-23 |
| `llm-jp-3.1-8x13b-instruct4`・`Phi-4-mini-instruct`・`Qwen3-0.6B` | ほぼすべての作業で、合格線に届かなかった。つなぎ方を合わせると、`llm-jp-3.1` の題付けだけ届いた | 2026-12-23 |
| 研究室のワークステーション（GPU 1 枚）に載せた `gemma-4-31B-it` の 4 ビット版 | API 経由の gemma とほぼ同じ結果だった。長い作業は 1 回 4 分を超える | 2026-11-20 |
| パソコン上で動かす 30B 級 | 軽い処理の 6 作業のうち、測った 2 つのモデルで 3 つと 4 つだけ、基準点に近かった | 2026-11-14 |
| 手元の小さなモデル | 出力 9 件のうち、そのまま見せてよい品質は 1〜2 件。既定の AI にはしていない | 2026-10-20 |

この表は、測った日が古いものを含みます。題材も採点も上の 7 つとは違うので、点をそのまま比べることはできません。

## 測り方と限界 {#method}

| | |
|---|---|
| 題材 | 架空の研究室の記録（ノート・会議・手書き風の画像など）。実際のノートは使っていない |
| 難しさ | やさしい・難しい・いちばん難しい（アプリが実際に受け取る大きさ）の 3 段 |
| 採点 | 機械で比べられる作業は機械。文章を書く作業は、作る前に決めた正解を渡した採点役の AI |
| 失敗の扱い | 書式の崩れ・出力の上限切れ・時間切れは 0 点。待ち時間はアプリと同じ 30 分 |
| 採点役の確かめ | わざと誤りを入れた例で確かめた。後半の 72 件は別の会社の AI にも採点させ、要点の一致は .98、誤りの有無の一致は .92。前半の 6 作業の点と、測り直した 2 作業は、2 人目では確かめていない |

読むときに気をつけること：

- **利益相反の開示。** 公開モデル 7 つの測定に使った API の提供元は、私の勤め先です。
- **1 件 1 回です。** 作業ごとの小さな差は言えません。
- **直した後の値は、流し直しを含みます。** 切れた件にだけ効く直しなので、答える前に考えるモデルほど得をします。
- **題材も、主な採点役も AI です。** 人の採点はありません。
- **本物の手書きと録音では測っていません。** 手書きは手書き風のフォントの画像で、音声の作業は文字起こしから始めています。
- **公開モデルは、1 つの API での、数日間の結果です。** モデルは予告なく変わることがあります。

::: details 1 回に使うトークン数の目安（2026-12-23 の測定）

入力 / 出力の平均です。出力には、答える前に考えた分も入ります。この後の直し（考える量を抑えるやり直しなど）の前の値です。

| 操作 | 呼び出し | gemma | gpt-oss | Qwen | DeepSeek |
|---|---|---|---|---|---|
| 短いノートに短く聞く | 1 | 9,700 / 4 | 9,100 / 120 | 10,100 / 170 | 10,200 / 58 |
| 3,000 字のノートの説明を頼む | 1 | 11,800 / 710 | 11,200 / 2,100 | 12,300 / 1,700 | 12,200 / 3,600 |
| 短いノートをチャットで直す | 1 | 33,000 / 190 | 26,800 / 380 | 29,200 / 430 | 32,600 / 460 |
| 資料 4,000 字からトピック（3 つ改訂） | 4 | 25,000 / 1,900 | 25,000 / 4,800 | 25,000 / 19,600 | 23,400 / 5,500 |
| 3 万字の文書から手順ノート | 2 | 39,100 / 3,400 | 37,200 / 5,200 | 38,300 / 12,700 | 38,200 / 17,300 |
| 2,400 字の回答から計画ノート | 4 | 38,200 / 6,700 | 34,500 / 14,100 | 38,100 / 35,700 | 37,600 / 24,300 |
| 10 ページの翻訳（3 万字） | 11 | 24,800 / 10,900 | 24,300 / 40,300 | 25,200 / 75,700 | 23,600 / 34,100 |
| 声で書く 10 発話 | 10 | 17,500 / 140 | 18,800 / 2,200 | 17,400 / 8,300 | 17,800 / 940 |
| 出典との照合 1 件 | 1 | 2,400 / 340 | 2,700 / 990 | 2,300 / 3,200 | 2,500 / 540 |

すべての行は[元の記録](/ja/evaluations/hosted-models-by-name#_1-回に使うトークン数)にあります。

:::

## 更新の履歴 {#history}

新しい順です。それぞれの回の題材・件数・細かい結果は、リンク先の記録にあります。

| 日付 | 何が変わったか | そのときの記録 |
|---|---|---|
| 2026-12-27 | 目印として `claude-opus-5-6` を同じ 34 作業で流した（およそ 3 件に 1 件）。34 作業のうち 30 で、表の値が .99 以上。上の組との差は作業によって違う。順位と組分けには入れていない | [目印との差](#landmark) |
| 2026-12-27 | 会議のまとめとトピックの統合を、直した指示で測り直した。7 モデルの平均は .47 → .56、.53 → .76。組の分け方は変わらない | [差し替えた 2 作業](/ja/evaluations/hosted-models-differences#remeasured)・[頼み方の直し](/ja/evaluations/summary-and-merge-prompts) |
| 2026-12-24〜26 | 難しさ 3 段の 34 作業で測り直した。合格が並んでいた 7 つが、3 つの組に分かれた。途中でアプリの不具合を 3 つ直し、GLM の順位が上がった | [差が見える題材で測り直す](/ja/evaluations/hosted-models-differences) |
| 2026-12-24 | 設定の 3 段（軽い・標準・高度）をやめ、基本のモデルと機能ごとの欄にした。「じっくり調べてから答える」と、書き起こした行の位置を直した | [設定の 3 段をやめた](/ja/evaluations/hosted-models-by-name#settings-by-feature) |
| 2026-12-23 | 11 モデルを 32 作業で、合格線と比べた。大きさでは選べないと分かった。音声ノートの目安で、オープンな大型モデルを「向かない」から「条件つき」にした | [モデル名ごとに測る](/ja/evaluations/hosted-models-by-name) |
| 2026-11-20 | 研究室のワークステーションに載せるモデルを、`gemma-4-31B-it` の 4 ビット版のままにした | [ワークステーションの gemma](/ja/evaluations/workstation-gemma) |
| 2026-11-14 | パソコン上の 30B 級を測った。差は、難しさの段ではなく、照らし合わせる仕事と書く仕事の違いに出た | [クラウド・手元のモデル](/ja/evaluations/cloud-and-local-models-by-feature) |
| 2026-11-12 | オープンな大型モデルを、高度な処理の段で「条件つき」にした | [公開モデルと AI 機能](/ja/evaluations/open-models-by-feature) |
| 2026-11-11 | オープンな大型モデルを、標準の段で「条件つき」にした | [知見の範囲](/ja/evaluations/claim-scope) |
| 2026-11-07 | AI の仕事を 3 段に分け、段ごとにモデルを選ぶ形にした（12-24 にやめた） | [AI 機能とモデルの大きさ](/ja/evaluations/model-tiers-by-feature) |
| 2026-10-20 | 手元の小さなモデルを、既定の AI にしないと決めた | [手元のモデルを既定に](/ja/evaluations/local-models-as-default) |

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
.lv-m circle { fill: var(--vp-c-text-1); }
.lv-all table { font-variant-numeric: tabular-nums; }
.lv-all td:nth-child(n+2), .lv-all th:nth-child(n+2) { text-align: right; white-space: nowrap; }
.lv-all th, .lv-all td { padding: 6px 7px; font-size: 14px; }
.lv-all td:first-child { min-width: 11em; }
.lv-all td:last-child, .lv-all th:last-child { border-left: 2px solid var(--vp-c-divider); font-weight: 600; }
.lv-all tr:has(td:first-child > strong:only-child) td { background: var(--vp-c-bg-soft); }
.lv-fig line, .lv-fig polyline { stroke-width: 2.5; stroke-linecap: round; fill: none; }
.lv-fig .lv-grid line { stroke-width: 1; }
.lv-line polyline { stroke-width: 2; }
</style>
