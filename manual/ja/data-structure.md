# データの形

Graphium は、記録をどんな形で持つかを、いちばん大事にして作っています。このページでは、その形を一通り説明します。自分の記録がどう残っているかを確かめるときや、ほかの人に Graphium の考え方を説明するときに使ってください。

型の定義やフィールドの一覧まで知りたい場合は、開発者向けの [DATA_MODEL.md](https://github.com/kumagallium/Graphium/blob/main/docs/DATA_MODEL.md)（英語）を見てください。このページは、その要点を、画面の呼び名で説明したものです。

## 4 つの考え方

| 考え方 | 具体的には |
|---|---|
| **手元のふつうのファイルに置く** | デスクトップ版では、ノートは 1 件が 1 つの JSON ファイルです。素材は、PDF や画像の元の形式のまま置きます。Graphium が無くても、読む・比べる・検索することができます |
| **来歴は、中身の隣に置く** | インプットやツールの印は、本文そのものに付きます。来歴グラフの正本は本文の印で、グラフは開くたびにそこから作ります。グラフを直接書き換えた記録は持ちません |
| **AI が作るものは別の層に置く** | トピックや知見などのナレッジは、ノートとは別のファイルです。元のノートを書き換えません。どの資料から作ったかを持っているので、元へたどれます |
| **作り直せるものと、戻らないものを分ける** | 検索用の索引などは、ノートから作り直せる控えです。作り直せるものと、守るべきものを分けて置いています |

## 全体像

<figure>
<svg viewBox="0 0 720 360" role="img" aria-label="Graphium のデータの全体像。いちばん下に、自分で書いた一次の記録（ノート・素材・メモ）がある。ノートの本文に付けた印から、開くたびに来歴グラフが作られる。AI は一次の記録を読んで、ナレッジ層（トピック・要約・問答・知見・洞察）を作る。ナレッジの各文は出典として元の記録を指す。右側には、一覧の索引・全文の索引・埋め込みといった、作り直せる控えがある。" style="width:100%;height:auto;font-family:inherit">
  <defs><marker id="ds-arrow-1" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z" style="fill:var(--vp-c-text-3)"/></marker></defs>
  <g style="font-size:13px">
    <rect x="20" y="20" width="470" height="80" rx="8" style="fill:var(--vp-c-bg-soft);stroke:var(--vp-c-divider)"/>
    <text x="255" y="46" text-anchor="middle" style="fill:var(--vp-c-text-1);font-weight:600">ナレッジ層（AI が作る・作り直せる）</text>
    <text x="255" y="70" text-anchor="middle" style="fill:var(--vp-c-text-2);font-size:12px">トピック・要約・問答（Q&amp;A）・知見・洞察</text>
    <text x="255" y="88" text-anchor="middle" style="fill:var(--vp-c-text-3);font-size:11px">知見には、判断・規則・観察の構造が付く</text>
    <rect x="150" y="140" width="310" height="70" rx="8" style="fill:var(--vp-c-bg-soft);stroke:var(--vp-c-divider);stroke-dasharray:5 4"/>
    <text x="305" y="168" text-anchor="middle" style="fill:var(--vp-c-text-1);font-weight:600">来歴グラフ（W3C PROV-DM）</text>
    <text x="305" y="190" text-anchor="middle" style="fill:var(--vp-c-text-2);font-size:12px">開くたびに、本文の印から作る</text>
    <rect x="20" y="250" width="470" height="90" rx="8" style="fill:var(--vp-c-bg);stroke:var(--vp-c-brand-1);stroke-width:2"/>
    <text x="255" y="278" text-anchor="middle" style="fill:var(--vp-c-text-1);font-weight:600">一次の記録（自分のもの・戻らない）</text>
    <text x="255" y="302" text-anchor="middle" style="fill:var(--vp-c-text-2);font-size:12px">ノート（ステップと印つきの本文）・素材・メモ</text>
    <text x="255" y="322" text-anchor="middle" style="fill:var(--vp-c-text-3);font-size:11px">編集の履歴と、固定したバージョンもここに入る</text>
    <rect x="530" y="20" width="170" height="320" rx="8" style="fill:var(--vp-c-bg);stroke:var(--vp-c-divider);stroke-dasharray:5 4"/>
    <text x="615" y="46" text-anchor="middle" style="fill:var(--vp-c-text-1);font-weight:600">作り直せる控え</text>
    <text x="615" y="80" text-anchor="middle" style="fill:var(--vp-c-text-2);font-size:12px">ノート一覧の索引</text>
    <text x="615" y="104" text-anchor="middle" style="fill:var(--vp-c-text-2);font-size:12px">全文の索引</text>
    <text x="615" y="128" text-anchor="middle" style="fill:var(--vp-c-text-2);font-size:12px">埋め込み（意味の検索）</text>
    <text x="615" y="152" text-anchor="middle" style="fill:var(--vp-c-text-2);font-size:12px">ノートをまたぐ手順の控え</text>
    <text x="615" y="300" text-anchor="middle" style="fill:var(--vp-c-text-3);font-size:11px">消えても、ノートから</text>
    <text x="615" y="316" text-anchor="middle" style="fill:var(--vp-c-text-3);font-size:11px">作り直される</text>
  </g>
  <g style="stroke:var(--vp-c-text-3);fill:none;stroke-width:1.2" marker-end="url(#ds-arrow-1)">
    <path d="M305 250 L305 212"/>
    <path d="M80 250 L80 102"/>
    <path d="M490 295 L528 295"/>
  </g>
  <g style="stroke:var(--vp-c-brand-1);fill:none;stroke-width:1.2;stroke-dasharray:3 3" marker-end="url(#ds-arrow-1)">
    <path d="M470 102 C 500 160, 500 200, 470 248"/>
  </g>
  <g style="font-size:11px">
    <text x="313" y="236" style="fill:var(--vp-c-text-3)">印から作る</text>
    <text x="88" y="180" style="fill:var(--vp-c-text-3)">AI が読む</text>
    <text x="484" y="150" style="fill:var(--vp-c-brand-1)">出典</text>
  </g>
</svg>
</figure>

下から順に説明します。

## ノート

ノートは、1 件が 1 つの JSON ファイルです。デスクトップ版では、`Graphium` フォルダの中の `notes` フォルダに置かれます（[データの保存場所](/ja/storage-and-sync#データの保存場所)）。ブラウザ版では、ブラウザの中のデータベースに、1 件ずつ入ります。

1 つのファイルに入っているものは、次のとおりです。

| 中身 | 説明 |
|---|---|
| 題名・作った日時・変えた日時 | ノートの基本の情報 |
| 本文 | エディタのブロックの並び。表も、画像の置き場所も含む |
| 印 | ステップ・インプット・ツール・パラメータ・アウトプットの印。本文のどの部分に付いたかを持つ |
| つながり | ほかのノートへのリンク、元にしたノート、使っている素材やナレッジ |
| 誰が書いたか | 人が書いたノートか、AI が作ったページか |
| 編集の履歴 | 下の[編集の履歴](#edit-history)を参照 |
| 形のバージョンの番号 | ファイルの形のバージョン。古い形のノートは、読み込むときに今の形へ移す |

使っている Graphium より新しいバージョンの Graphium で保存されたページ（たとえば、先に更新した別の端末で保存したもの）は、上に帯が出て、読むだけで開きます。このバージョンでは保存・作り直し・共有をしないので、新しいバージョンが足した内容を消してしまうことはありません。Graphium を更新してから開き直すと、編集できます。

素材（PDF・画像・音声など）は、ノートの中に埋め込みません。`media` フォルダに元の形式のまま置き、ノートからは ID で指します。そのため、`media` フォルダの中身は Graphium の外でもそのまま開けます。

## 印と来歴グラフ {#labels-and-graph}

Graphium の中心は、ノートの本文に付ける印です。印の付け方は [ラベルと来歴](/ja/labels-and-provenance) で説明しています。ここでは、印がどんな形で残るかを説明します。

<figure>
<svg viewBox="0 0 720 230" role="img" aria-label="ステップ「こねる」の例。インプットの強力粉、ツールのボウル、パラメータの水温 30 ℃ が、こねるという行為に使われる。アウトプットの生地は、こねるから生まれ、次のステップの発酵に使われる。" style="width:100%;height:auto;font-family:inherit">
  <defs><marker id="ds-arrow-2" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z" style="fill:var(--vp-c-text-3)"/></marker></defs>
  <g style="font-size:13px">
    <rect x="20" y="20" width="150" height="40" rx="20" style="fill:var(--vp-c-bg);stroke:var(--vp-c-divider)"/>
    <text x="95" y="45" text-anchor="middle" style="fill:var(--vp-c-text-1)">強力粉</text>
    <rect x="20" y="90" width="150" height="40" rx="20" style="fill:var(--vp-c-bg);stroke:var(--vp-c-divider)"/>
    <text x="95" y="115" text-anchor="middle" style="fill:var(--vp-c-text-1)">ボウル</text>
    <text x="95" y="175" text-anchor="middle" style="fill:var(--vp-c-text-2);font-size:12px">水温 30 ℃（パラメータ）</text>
    <rect x="260" y="70" width="140" height="60" rx="6" style="fill:var(--vp-c-bg-soft);stroke:var(--vp-c-brand-1)"/>
    <text x="330" y="105" text-anchor="middle" style="fill:var(--vp-c-text-1);font-weight:600">こねる</text>
    <rect x="460" y="80" width="110" height="40" rx="20" style="fill:var(--vp-c-bg);stroke:var(--vp-c-divider)"/>
    <text x="515" y="105" text-anchor="middle" style="fill:var(--vp-c-text-1)">生地</text>
    <rect x="610" y="70" width="90" height="60" rx="6" style="fill:var(--vp-c-bg-soft);stroke:var(--vp-c-brand-1)"/>
    <text x="655" y="105" text-anchor="middle" style="fill:var(--vp-c-text-1);font-weight:600">発酵</text>
  </g>
  <g style="stroke:var(--vp-c-text-3);fill:none;stroke-width:1.2" marker-end="url(#ds-arrow-2)">
    <path d="M260 90 L172 42"/>
    <path d="M260 104 L172 110"/>
    <path d="M460 100 L402 100"/>
    <path d="M610 100 L572 100"/>
  </g>
  <path d="M210 165 L280 132" style="stroke:var(--vp-c-text-3);fill:none;stroke-width:1;stroke-dasharray:3 3"/>
  <g style="font-size:11px;fill:var(--vp-c-text-3)">
    <text x="200" y="58">used</text>
    <text x="200" y="124">used</text>
    <text x="431" y="62" text-anchor="middle">wasGeneratedBy</text>
    <text x="575" y="92">used</text>
    <text x="20" y="215">楕円は Entity（もの）、四角は Activity（ステップ）。矢印の向きは PROV-DM の書き方に合わせています。</text>
  </g>
</svg>
</figure>

| ノートに書くもの | 来歴グラフでの形（W3C PROV-DM） |
|---|---|
| ステップブロック | Activity（行為）。ステップの題名が、その名前になる |
| **インプット** | そのステップが使った Entity（`used`） |
| **ツール** | そのステップが使った Entity（`used`）。インプットとは区別して持つ |
| **パラメータ** | そのステップの属性（温度・時間など） |
| **アウトプット** | そのステップが生んだ Entity（`wasGeneratedBy`） |
| 前のステップのアウトプットを選ぶ | 次のステップが、同じ Entity を使う。これで手順の順番がつながる |

ここで大事な点が 2 つあります。

- **グラフの正本は本文です。** ノートに保存しているのは、本文と、本文のどこに何の印が付いたかだけです。グラフは開くたびに、そこから作り直します。本文を直せば、グラフも追従します。ノートをまたいで手順をたどるために、グラフの控えを別のファイルに持っていますが、これは作り直せる控えです。
- **グラフは、自分で付けた印から作ります。** AI が中身を推し量ってノードを足すことはありません。前のステップのアウトプットに印が無いときだけ、つなぎ目として「〜の結果」というノードを置きます。

同じノートの中で、別々のステップに出てくる同じ名前のインプットやツールは、1 つのものとしてまとめます。ただし、情報を失わないよう、次のものは別々に残します。

- 値が食い違うもの（量 1 g と 2 g など）
- 同じ表の中で、わざと 2 行に分けて書いたもの

## 編集の履歴 {#edit-history}

来歴グラフとは別に、**ノート自身の履歴** も残ります。来歴グラフが「ノートに書かれた世界で何が起きたか」を表すのに対し、こちらは「ノートという記録が、いつ・誰に・どう変えられたか」を表します。2 つは混ぜません。

- 中身が変わった保存のたびに、変わったブロックの前後の文と、誰が変えたか（人か AI か）を残します。前後の文は、1 ブロックにつき 2,000 字までです。
- 履歴に上限はありません。古いバージョンを黙って捨てると、来歴を残すという約束と食い違うためです。
- 手で **バージョンを保存** したものは、ノート全体のコピーとして別に残ります。
- 手で保存したバージョンは、**証拠として固定** することもできます。そのときは、外部のタイムスタンプの受領書と、素材の SHA-256 ハッシュを持ちます（50 MB を超える素材は除きます）（[証拠として固定する](/ja/notes-and-editor#seal-as-evidence)）。

## ナレッジ層 {#knowledge-layer}

AI が記録を読んで作るページは、ナレッジ層に置かれます（[ナレッジ層](/ja/knowledge-layer)）。中身は、ノートと同じ形の JSON ファイルに、ナレッジ用の情報を足したものです。`wiki` フォルダに置かれ、同じエディタで開いて直せます。

| 画面の呼び名 | ファイル上の名前 | 何のページか |
|---|---|---|
| トピック | `topic` | 1 つの概念について、資料全体が言っていること |
| 要約 | `summary` | 取り込んだ PDF・URL 1 本ごとのまとめ（既定はオフ） |
| 問答（Q&A） | `answer` | AI チャットの回答を 1 件残したもの |
| 知見 | `claim` | 記録や資料から取り出した命題。1 件に 1 つ |
| 洞察 | `atom` | 複数の知見に共通する、関係の型 |

ファイル上の名前は、初期の呼び名のまま残っています。ファイルの形の一部なので、既存のデータを壊さないよう、変えていません。

ナレッジのページは、次のものを持っています。

- **出典**: どのノート・資料から作ったか。トピック・要約・問答（Q&A）は、文ごとに拠っている資料を指す印を持ち、原文の一節を添えることもできます。知見と洞察は、ページ単位で出典を持ちます。
- **自分で直した箇所**: 人が直したブロックは、資料を取り込み直しても書き換えません。
- **照合の記録**: 出典照合（引用した資料が本当にそう言っているか）の判定と、その根拠の一節。世界照合（記録の外の知識に照らしてどうか）の判定。どちらもページに添えるだけで、本文は変えません。

## 知見の構造 {#claim-frames}

知見には、文章とは別に、比べられる形の **構造** が付きます。形は 3 つです。

| 形 | 中身 | 例（パン作り） |
|---|---|---|
| **判断** | きっかけ・行動・理由・結果 | 行動「発酵を 30 分延ばした」、理由「室温が低かったため」 |
| **規則** | 条件 → 帰結 | 条件「室温 20 ℃ 未満」→ 帰結「発酵時間が延びる」 |
| **観察** | 条件 → 結果（1 回の実験で起きたこと） | 条件「水温 30 ℃」→ 結果「こね上げ温度 27 ℃」 |

規則の条件・帰結と、観察の条件・結果は、**項目・比べ方・値・単位** の組で持ちます（例: 項目「室温」、比べ方「未満」、値「20」、単位「℃」）。数値と単位は、AI ではなく決まった規則で分けます。判断の行動と理由は、原文の一節そのものです。

組の 1 つ 1 つと、判断の行動・理由には、根拠となる原文の一節が付きます。Graphium は、その一節が資料の中に本当にあるかを文字で照合し、見つからないものは捨てます（理由だけが見つからないときは「理由の記載なし」とします）。構造は AI が書くので、作り話が入り込まないようにするための守りです。ただし、増える・減るといった変化の向きは文字で照合できないので、確かめるのは人です。基準の数字は [FAQ](/ja/faq) の表にあります。

判断のきっかけなど、原文に直接は書かれていないつながりを AI が推し量った構造には、**確認待ち** の印が付きます。**確認** を押すと、印が外れます。

構造は知見の側にだけ付きます。元のノートは、自由に書いた文章のままです。記録するときに型を意識しなくても、あとから比べられる形になる、というのがこの設計の狙いです。

## 素材とリンクしたファイル

- **素材**: `media` フォルダに、元の形式のまま置きます。元の名前や種類は、隣の小さな JSON に持ちます。出典の情報（著者・年・DOI など）や、Web クリップの URL も、素材の記録に持ちます。
- **リンクしたファイル**（デスクトップ版のみ）: 大きなデータは、Graphium のフォルダにコピーせず、置き場の場所だけを指せます。Graphium が持つのは、置き場の中の相対パスと、大きさ・更新時刻の記録です。変わったかどうかは大きさと更新時刻で見分け、中身は読みません（[コピーせずにリンクする](/ja/materials-and-citations#linked-files)）。

## 戻らないものと、作り直せるもの {#primary-and-derived}

バックアップや移行で何を守ればよいかは、次の表のとおりです。

| 区分 | もの | 失ったとき |
|---|---|---|
| **戻らない** | ノート、素材、メモ、編集の履歴、手で保存したバージョンと固定の記録 | 戻せません。バックアップで守る対象です |
| **作り直せるが、同じにはならない** | ナレッジ層のページ | 記録から作り直せます。ただし AI が書くので、文面は前と同じにはなりません。自分で直した箇所や確認した印は戻らないので、バックアップに入れておくと安心です |
| **作り直せる** | 全文の索引、埋め込み、ノートをまたぐ手順の控え、来歴グラフ | ノートから自動で作り直されます |
| **ほぼ作り直せる** | ノート一覧の索引 | ノートから作り直されます。ただし、ゴミ箱とアーカイブの印はこの索引にだけあるので、索引が失われると、そのノートは一覧に戻ります |
| **作り直せないが、困らない** | グラフを手で並べた位置 | 並びだけが既定に戻ります |

ゴミ箱とアーカイブは、ファイルを動かしたり消したりしません。一覧の索引（素材は素材の索引）に印を付けるだけです。完全に消えるのは、ゴミ箱から削除したときです。

リンクしたファイルの置き場の登録は、データのフォルダの外にあり、端末ごとに持ちます。別の端末では、同じフォルダを置き場として登録すると、リンクがつながり直します。

## 標準との対応と書き出し

| 何を | どの形で |
|---|---|
| ノートの来歴 | [PROV-JSON-LD](/ja/labels-and-provenance#prov-json-ld-で書き出す)（W3C PROV）。編集の履歴は、別の束（`prov:Bundle`）として入る |
| 計画ノート | PROV に加えて P-Plan（ステップ・変数・順番） |
| 素材の出典の情報 | Dublin Core（作者・日付・発行元・識別子） |
| 出典照合の判定 | 事実確認の研究で使われる FEVER の 3 区分（支持・反証・情報不足）に対応させた 5 区分 |
| まとめての持ち出し | Markdown・素材のファイル・来歴をまとめて書き出せる（[入れるものを選ぶ](/ja/storage-and-sync#bulk-prov-export)） |

書き出しに人のメールアドレスを入れるときは、そのままではなく、ハッシュにした形で入れます。

## もっと詳しく

- [DATA_MODEL.md](https://github.com/kumagallium/Graphium/blob/main/docs/DATA_MODEL.md)（英語）: すべての型とフィールド、形のバージョンの変遷
- [ARCHITECTURE.md](https://github.com/kumagallium/Graphium/blob/main/docs/ARCHITECTURE.md)（英語）: 来歴グラフの作り方、ナレッジを作る流れ
- [CONCEPT.md](https://github.com/kumagallium/Graphium/blob/main/docs/CONCEPT.ja.md): なぜこの形にしたか
