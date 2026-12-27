# 速さ・メモリ・大きなデータ <Badge type="info" text="2026-12-27 更新" />

Graphium が重くなった原因と直し、大きなデータを扱うときの上限の決め方をまとめたページです。測り直すたびに、このページの結論と表を書き換えます。何をいつ変えたかは、いちばん下の[更新の履歴](#history)に残します。

<div class="lv-scope">
<span><b>対象</b> 全文の索引、端末内の埋め込み、データ表の取り込みと検索</span>
<span><b>測った範囲</b> デスクトップアプリと Web 版。合成のデータと、実際の書庫 1 つ。検索の上限は Node.js で測った</span>
<span><b>時点</b> いちばん新しい測定は 2026-12-21（v0.225）</span>
</div>

## いまの結論 {#now}

<div class="lv-strip">
<div class="lv-col lv-col-main">
<div class="lv-col-title">結論</div>

**重さの原因を直し、上限は場所ごとに決めました。** データ表の行数に上限は設けません。検索に載せるのは、1 つの表につき、省く行を除いて上から 20 万字までです。

</div>
<div class="lv-col">
<div class="lv-col-title">根拠</div>

埋め込みと表の固まりの原因は、埋め込みエンジンの版と、全行を一息で処理する作りでした。索引は、読み戻し方がいちばん疑わしい原因でした。直したあとの計測では、メモリや固まる時間が小さくなりました。埋め込みは、人工の文をループで流して確かめました。

</div>
<div class="lv-col lv-col-gap">
<div class="lv-col-title">まだ分かっていないこと</div>

索引と埋め込みのメモリは、Windows で測っていません。使い込んだあとのメモリも測っていません。検索の上限は、実際の研究室のファイルでは測っていません。

</div>
</div>

| 起きていたこと | 原因 | 直したこと |
|---|---|---|
| 起動して約 20 分で、画面を描くプロセスが約 5 GB を使っていた | 全文の索引の読み戻し方（いちばん疑わしい原因） | 索引の保存形を詰めた形に変えた |
| **おまかせで整える** で、本体が 11〜12 GB に膨らんだ（起きた Mac からの報告値） | 端末内の埋め込みエンジンが同梱するランタイム | ライブラリの版を固定し、1 回に 8 文ずつ渡す |
| 23 万行の CSV を落とすと、画面が最大 16 秒ほど固まった（Web 版・開発用サーバー・合成の CSV） | 全行を一息で処理していた | 取り込みと表示を小分けにした |

## 全文の索引を起動時に読み戻す {#search-index}

いまの索引は、型付き配列に詰めた形で保存し、そこから最終の形を直接組み立てます。前の形の保存は、一度だけ今までの方法で読み込んで書き直します。PDF の本文の読み直しは起きません。

標準の保存形では、読み戻しの途中で大量の使い捨ての割り当てが出ました。再現では、その分は索引を手放しても戻りませんでした。

<figure class="lv-fig">
<svg viewBox="0 0 680 310" role="img" aria-label="再現でのプロセスの使用量。前は読み戻しで 3,823 MB に増え、検索 200 回のあとは 4,570 MB。後は 688 MB と 1,376 MB。">
<g class="lv-a"><line x1="150" y1="20" x2="178" y2="20"/></g><text class="lv-t" x="186" y="25">後（詰めた保存形）</text><g class="lv-c"><line x1="370" y1="20" x2="398" y2="20"/></g><text class="lv-t" x="406" y="25">前（標準の保存形）</text><g class="lv-grid">
<line x1="90" y1="50" x2="640" y2="50"/><line x1="90" y1="94" x2="640" y2="94"/><line x1="90" y1="138" x2="640" y2="138"/><line x1="90" y1="182" x2="640" y2="182"/><line x1="90" y1="226" x2="640" y2="226"/><line x1="90" y1="270" x2="640" y2="270"/></g><g class="lv-axis">
<text x="80" y="54" text-anchor="end">5,000</text><text x="80" y="98" text-anchor="end">4,000</text><text x="80" y="142" text-anchor="end">3,000</text><text x="80" y="186" text-anchor="end">2,000</text><text x="80" y="230" text-anchor="end">1,000</text><text x="80" y="274" text-anchor="end">0 MB</text>
<text x="150" y="296" text-anchor="middle">保存形を読んだ</text><text x="290" y="296" text-anchor="middle">読み戻した</text><text x="430" y="296" text-anchor="middle">保存 3 回のあと</text><text x="570" y="296" text-anchor="middle">検索 200 回のあと</text></g><g class="lv-c lv-line">
<polyline points="150,242.1 290,101.8 430,95.8 570,68.9"/><circle cx="150" cy="242.1" r="4"/><circle cx="290" cy="101.8" r="4"/><circle cx="430" cy="95.8" r="4"/><circle cx="570" cy="68.9" r="4"/></g><g class="lv-a lv-line">
<polyline points="150,261.4 290,239.7 430,232.1 570,209.5"/><circle cx="150" cy="261.4" r="4"/><circle cx="290" cy="239.7" r="4"/><circle cx="430" cy="232.1" r="4"/><circle cx="570" cy="209.5" r="4"/></g>
<text class="lv-t lv-num" x="140" y="242" text-anchor="end">633</text><text class="lv-t lv-num" x="290" y="90" text-anchor="middle">3,823</text><text class="lv-t lv-num" x="430" y="84" text-anchor="middle">3,960</text><text class="lv-t lv-num" x="570" y="62" text-anchor="middle">4,570</text>
<text class="lv-t lv-num" x="140" y="266" text-anchor="end">195</text><text class="lv-t lv-num" x="290" y="261" text-anchor="middle">688</text><text class="lv-t lv-num" x="430" y="254" text-anchor="middle">862</text><text class="lv-t lv-num" x="570" y="200" text-anchor="middle">1,376</text>
</svg>
<figcaption>図 1: 再現でのプロセスの使用量（MB）。M1 Max の Mac の JavaScriptCore のシェルで、実際の書庫から作った 39,358 断片を読ませた結果です。条件ごとに 1 回です。PDF の本文は <code>pdftotext</code> で抜いた近似です。シェルは手放したメモリを OS にほとんど返さなかったので、値は広がった高さです。実アプリではこれより下がることがあります。</figcaption>
</figure>

生きているヒープは、読み戻し後で前が 487 MB、後が 518 MB でした。重いのは索引そのものではなく、読み戻し方でした。

実際のアプリでも、同じ書庫（ナレッジ約 2,700 ページ・PDF 627 本）で確かめました。M1 Max の Mac で、画面を描くプロセスを外から読んだ値です。前はリリース版 v0.129.8、後は直したブランチの debug ビルドです。

| | 前（v0.129.8） | 後・1 回目（書き直す回） | 後・2 回目 |
|---|---|---|---|
| 起動 1 分以降 | 5.0〜5.6 GB（起動 22 分以降） | 5.0〜6.4 GB（起動 5 分以降） | 1.0〜2.6 GB |
| 記録された山 | 7.1 GB | 6.4 GB | 4.6 GB |

気をつける点は次のとおりです。

- 前は 20 分ほどふだんどおり使っている最中、後は起動して置いただけの 6 分です。使い方が同じではありません。
- 更新して最初の起動は、今までの読み戻しを通るので、重さは今までと同じでした。
- 2 回目でも、起動 35 秒で 4.2 GB まで上がってから下がりました。内訳は確かめていません。
- 前の実アプリには小さなブロックが 3.6 GB ありました。そのうち何割が戻っていない分かは、直接は確かめていません。
- 意味で探すたびの埋め込みの全件読み（87 MB）と、索引に変更があるたびの全体の書き直しは、この測定では変えていません。

## 端末内の埋め込み {#embedding}

いまは `fastembed` を 5.13.0（ONNX Runtime 1.23.2）に固定し、1 回に 8 文ずつ埋め込みます。あなたの側の設定は何も変わりません。

次の表は、約 3,000 字の人工的な文 32 個（各 512 トークン）を既定の `bge-m3` で埋め込んだ結果です。M1 Max の Mac の debug ビルドで、人工の文をループで流す計測で確かめました。

| 版 | 1 回に渡す文の数 | 結果 |
|---|---|---|
| `fastembed` 7.5（ONNX Runtime 1.31、前） | 32 | 40 秒たっても終わらない。大きな確保が 39 GB でまだ増えていた |
| `fastembed` 5.13（ONNX Runtime 1.23） | 32 | 6.5 秒。大きな確保のピークは 3.2 GB |
| `fastembed` 5.13（ONNX Runtime 1.23） | 8（採った） | 6.5 秒。大きな確保のピークは 1.4 GB |

2 つのビルドで変わったのは、同梱のランタイムです。モデルファイル・トークナイザの設定・呼び出しは同じです。

- 600 MB のモデルを載せた状態で、プロセス全体は約 2.4 GB でした。
- ピークは推論のあとも残ります。アプリは最後に使ってから 10 分でモデルを降ろすので、それまで約 2.4 GB が見える見込みです。10 分はアプリの決まりで、ここで測ったものではありません。
- 負荷の文は打ち切りに当てるための人工的なものです。表は 32 節のページの最悪値で、平均ではありません。
- 整える最中に Web ビュー側が PDF の原文を読み直して使うメモリ（約 2,300 ページのナレッジで 2〜4 GB）は、別の話です。この測定では変えていません。

## 大きなデータ表の取り込みと表示 {#large-tables}

データ表の行数に、上限は設けません。2 万行を超えるファイルは、取り込み画面では先頭 2,000 行だけ変換します。全行の変換は、データ表が表示するときに小分けで行います。

<figure class="lv-fig">
<svg viewBox="0 0 680 290" role="img" aria-label="Web 版の固まった時間の最大。取り込み画面が開くまでは 16.3〜17.1 秒が 0.50〜0.55 秒に、ほかの 3 場面も短くなった。">
<g class="lv-c"><circle cx="216" cy="18" r="5"/></g><text class="lv-t" x="228" y="23">前</text><g class="lv-a"><circle cx="276" cy="18" r="5"/></g><text class="lv-t" x="288" y="23">後</text><g class="lv-grid"><line x1="210" y1="36" x2="210" y2="244"/><line x1="310" y1="36" x2="310" y2="244"/><line x1="410" y1="36" x2="410" y2="244"/><line x1="510" y1="36" x2="510" y2="244"/><line x1="610" y1="36" x2="610" y2="244"/>
</g><g class="lv-axis"><text x="210" y="262" text-anchor="middle">0</text><text x="310" y="262" text-anchor="middle">5</text><text x="410" y="262" text-anchor="middle">10</text><text x="510" y="262" text-anchor="middle">15</text><text x="610" y="262" text-anchor="middle">20</text><text x="410" y="282" text-anchor="middle">固まった時間の最大（秒）</text></g><text class="lv-t" x="196" y="64" text-anchor="end">取り込み画面が開く</text>
<text class="lv-t" x="196" y="116" text-anchor="end">確定して表が出る</text><text class="lv-t" x="196" y="168" text-anchor="end">本文に 31 文字打つ</text><text class="lv-t" x="196" y="220" text-anchor="end">開き直して表が出る</text><g class="lv-c"><line x1="536" y1="50" x2="552" y2="50"/><circle cx="536" cy="50" r="5"/><circle cx="552" cy="50" r="5"/><text class="lv-t lv-num" x="560" y="40" text-anchor="middle">16.3〜17.1</text>
<line x1="246" y1="102" x2="248" y2="102"/><circle cx="246" cy="102" r="5"/><circle cx="248" cy="102" r="5"/><text class="lv-t lv-num" x="260" y="92" text-anchor="middle">1.8〜1.9</text><line x1="240" y1="154" x2="242" y2="154"/><circle cx="240" cy="154" r="5"/><circle cx="242" cy="154" r="5"/><text class="lv-t lv-num" x="260" y="144" text-anchor="middle">1.5〜1.6</text>
<line x1="362" y1="206" x2="364" y2="206"/><circle cx="362" cy="206" r="5"/><circle cx="364" cy="206" r="5"/><text class="lv-t lv-num" x="360" y="196" text-anchor="middle">7.6〜7.7</text></g><g class="lv-a"><circle cx="220" cy="70" r="5"/><circle cx="221" cy="70" r="5"/><text class="lv-t lv-num" x="233" y="75">0.50〜0.55</text>
<circle cx="211.2" cy="122" r="5"/><circle cx="214" cy="122" r="5"/><text class="lv-t lv-num" x="226" y="127">0.06〜0.20</text><circle cx="210.6" cy="174" r="5"/><text class="lv-t lv-num" x="223" y="179">0.03 以下</text><circle cx="213" cy="226" r="5"/><circle cx="214.4" cy="226" r="5"/><text class="lv-t lv-num" x="226" y="231">0.15〜0.22</text></g>
</svg>
<figcaption>図 2: 固まった時間の最大の 1 回（秒）。Web 版（開発用サーバー・ヘッドレスの Chromium）で、合成の CSV（23 万行 × 16 列・188 MB）を流しました。前は 2 回、後は 5 回の幅です。</figcaption>
</figure>

固まりは短くなりましたが、確定してから表が出るまでは 2.3〜2.6 秒から 4.1〜4.3 秒に長くなりました。取り込み画面が開くまでは、16.7〜17.6 秒から 0.8 秒前後になりました。

### デスクトップアプリ {#desktop}

同じ合成データを、直しをすべて入れ、リリースと同じ最適化でビルドしたものに 1 回流しました。M1 Max の Mac です。直す前のデスクトップアプリは測っていません。

確定してからデータ表が出るまでは 6.1 秒、固まりは最大 1.0 秒でした。

::: details 場面ごとの時間を見る

| 場面 | かかった時間 | 固まった時間（最大の 1 回） |
|---|---|---|
| ファイルを落として取り込み画面が開くまで | 0.7 秒 | 0.5 秒 |
| 確定してデータ表が出るまで | 6.1 秒 | 1.0 秒 |
| 本文に 31 文字打つ | — | 0.01 秒 |
| 再読み込みしてデータ表が出るまで | 6.0 秒 | 1.1 秒 |

:::

- 画面を描くプロセスのメモリは、取り込みの最中に最大 3.2 GB、開き直した後は 2.1 GB でした。
- Web 版より確定と開き直しが遅いのは、測定の時点では、素材をファイル全体の base64 の文字列にして受け渡していたためでした。復号や符号化の間は画面が止まりました。その後、保存の受け渡し（v0.232.0）と大きなファイルの読み出しを変えましたが、測り直していません。

### 絞り込み・チャート・プレビュー {#large-views}

- **一部だけを取り込む。** v0.144.0 の[絞り込む段](/ja/notes-and-editor#bringing-in-part-of-a-file)では、同じ合成データで、段を開いてから、全体の行と列の中身を読み終えるまで 3.6 秒、固まりは最大 0.09 秒でした（Web 版・開発用サーバー・ヘッドレスの Chromium・1 回。デスクトップアプリでは未確認）。段を閉じたままなら全体は読みません。ただし、条件や列の選択を残して畳んだときと、絞り込んだ表から取り込み直すときは読みます。
- **チャート。** 1 系列あたり 4,000 点を超えたら、描画用の点だけを間引きます。同じ合成データの 4 列版で、確定から描画までが 45.3〜50.0 秒から 1.2 秒になりました。積み上げや規格化は全点で計算します。
- **素材のプレビュー。** 先頭 1,000 行・200 列までを描画し、全体の行数と列数を添えます。並べ替えは全行が対象です。
- チャートとプレビューの数値は、上のデスクトップアプリの表とは別の測定のものです。測定環境は記録に明記がありません。

気をつける点は次のとおりです。

- 固まった時間は、23 万行 × 16 列の 1 種類の形が中心です。列の多い表や、もっと大きなファイルは測っていません。
- データ表のスクロールと並べ替えは測っていません。
- ファイルの本文と変換後の行は、どちらもメモリに持ちます。
- 区切りと終了行は、先頭 5,000 行とファイルの末尾から推定します。前置きが 5,000 行を超えるファイルなどでは外れます。どちらも手で直せます。
- データ表に計算した列を足しているときは、編集のたびに列を読み直します。
- チャートが大きな素材を直接読む経路は、全行を一息で変換します。
- 128 MB を超える素材は、重複の検出を行いません。

## 表を検索に載せる量 {#table-search}

1 つの表から検索に載せるのは、省く行を除いて、上から 20 万字までです。1 行 30 字なら約 6,000 行です。`.xlsx` のシートと古い `.xls` にも同じ上限を使います。アプリが中身を読むのは、40 MB（約 4,194 万バイト）より小さいファイルです。

数値だけの行は省きます。言葉が同じで数値だけが違う行は、最初の 1 行だけ残します。

次の表は、プログラムで作った CSV を Node.js で通した結果です（各条件 1 回）。

| 作った CSV | 大きさ | メモリの増え方（上限 200 万字 / 20 万字） |
|---|---|---|
| 数値だけの行 180 万行 | 41.9 MB | 0 MB / 1 MB |
| 数値と「正常」「警告」の 100 万行 | 38.7 MB | 1 MB / 0 MB |
| 全行に別の試料名・ロット番号が入った 70 万行 | 39.6 MB | **79 MB / 8 MB** |
| 同じ形の 5,000 行 | 0.3 MB | 6 MB / 7 MB |

上限が効くのは、行ごとに違う言葉が続く大きな表だけです。5,000 行の表は、20 万字でも全部載りました。

- 上限より先にしか無い言葉では、その表は見つかりません。何が載るかは[表を中の言葉で探す](/ja/materials-and-citations#searching-tables)にあります。
- メモリの増え方は、索引に入れたあとに残る量です。読み取り中に一時的に使う量は測っていません。
- 測ったのは CSV だけです。`.xlsx` と `.xls` を開くためのメモリは測っていません。
- 比べた上限は 2 つだけです。20 万字がいちばん良い値だと確かめたわけではありません。
- 表 1 つずつの値です。シートの多いブックではその分増えます。大きな表が何百もある書庫では測っていません。

## 試して、採らなかったこと {#not-adopted}

| 試したこと | 分かったこと | そのときの記録 |
|---|---|---|
| 1 つの表から 200 万字まで検索に載せる | 作った約 40 MB の CSV 1 つで、メモリが 79 MB 増えた | [表を検索に載せる量](/ja/evaluations/table-search-limit) |
| 埋め込みで、推論スレッドを 1 本にする・KleidiAI を切る・事前パックを切る・memory pattern を切る | ONNX Runtime 1.31 では、どれも結果が変わらなかった（arena を切った実行に重ねて試した） | [整える最中のメモリ](/ja/evaluations/embedding-memory) |
| 原因の候補として、ネイティブの橋を渡るファイル読みを調べる | 10 MB のファイルを 180 回読んでも、本体は 170〜260 MB のままだった。原因ではなかった | [整える最中のメモリ](/ja/evaluations/embedding-memory) |
| 小分けの処理の譲り方に `scheduler.yield` を使う | 変換の間じゅう描画フレームが出なかった（約 1.6 秒）。`MessageChannel` に変えた | [大きなデータ表](/ja/evaluations/large-data-tables) |

## 測り方と限界 {#method}

| | |
|---|---|
| 機材 | Apple M1 Max・64 GB の Mac。チャート・プレビュー・絞り込み・検索の上限の測定は、機種の記録がありません |
| データ | 索引は実際の書庫 1 つ。埋め込み・データ表・検索の上限は合成のデータ |
| 固まった時間 | 10 ミリ秒ごとのタイマーの遅れ。最大の 1 回を見た（データ表の Web 版） |
| 回数 | 索引の再現と埋め込みは各条件 1 回。データ表は Web 版が前 2 回・後 5 回、デスクトップ版が 1 回 |

読むときに気をつけること：

- **機種の記録がある測定は、どれも M1 Max・64 GB の Mac です。** ほかの機材の値は分かりません。
- **索引と埋め込みは、Windows では測っていません。** 索引は Web 版（Chrome）でも測っていません。
- **合成のデータは、実際のファイルと違います。**
- **メモリの種類が測定ごとに違います。** プロセス全体、大きな確保、ヒープの値があります。そのまま比べられません。
- **検索の上限のメモリは、Node.js のヒープです。** アプリの画面の実際のメモリではありません。索引の測定では、エンジンによって生きている量がおよそ 2 倍違いました。

## 更新の履歴 {#history}

新しい順です。それぞれの回の条件と細かい結果は、リンク先の記録にあります。

| 日付 | 何が変わったか | そのときの記録 |
|---|---|---|
| 2026-12-27 | これまでの 4 つの測定を、このページにまとめた | — |
| 2026-12-21 | 表を検索に載せる量を、1 つの表につき 20 万字までにした | [表を検索に載せる量](/ja/evaluations/table-search-limit) |
| 2026-11-18 | 大きなデータ表の取り込みと表示を小分けにした。行数の上限は設けないと決めた。その後、チャートとプレビューを直し、デスクトップアプリと絞り込み（v0.144.0）も測った | [大きなデータ表](/ja/evaluations/large-data-tables) |
| 2026-11-11 | 全文の索引の保存形を、型付き配列に詰めた形にした | [検索インデックスのメモリ](/ja/evaluations/search-index-memory) |
| 2026-11-05 | 埋め込みエンジンを `fastembed` 5.13.0 に固定し、1 回に 8 文ずつ渡すようにした | [整える最中のメモリ](/ja/evaluations/embedding-memory) |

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
