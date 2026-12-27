# 見本集

Graphium で作れるノートを 8 本、見本にしました。うち 7 本は、ボタンを押すと、ブラウザの中だけの見本が開きます。触って確かめられます。見本は専用の保存領域にあるので、自分のノートには混ざりません。画像と数値は、見本用に作ったものです。

見本から出るときは、上の帯の **自分のノートへ** を押します。**最初から** を押すと、見本が元の姿に戻ります。

## 自分のノートの横に開く {#in-the-app}

<Badge type="tip" text="v0.234.1 (2026-12-25) で追加" /> アプリの中では、うち 7 本を、書いているノートの横に開けます。見本を見ながら書けます。

- **空のノート**: 始め方のボタンの下に、見本が 3 つ出ます。書き始めると消えます。**✕** を押すと、次から出ません。
- **ホーム**: 記録がまだ無いあいだ、同じ 3 つが出ます。
- **あとから見たいとき**: 左ナビの **テンプレート** を開き、**見本** を選ぶと、7 本すべてが並びます。

![左に空のノート、右に見本「実験手順の記録：MS-3 を作る」を開いた画面。最初のステップ「秤量」の、使ったもの・条件・できたものが見えている（画面は英語表示）](/screenshots/example-beside-note.png)

こうして開いた見本は、読むだけです。自分のノートには入らず、一覧や検索にも出ません。**触って試す** を押すと、書き換えられる見本がブラウザで開きます。

## 用途から探す

| やりたいこと | 見本 |
|---|---|
| 画像つきで観察を報告する | [SEM / EDS の観察報告](#sem-eds) |
| 測定データをグラフで見せる | [走査測定（XRD）の報告](#xrd-scan) |
| 実験のやり方を記録する | [実験手順と来歴](#procedure) |
| ノートの中で計算する | [計算ノート](#calc) |
| コードでデータを解析する | [解析ノート](#python) |
| 式を書き、図を描く | [式と図](#math-diagram) |
| 読んだ論文のメモを残す | [論文の読書メモ](#reading) |
| 分野に特有の表示を足す | [結晶構造と理論密度（カスタムブロック）](#custom-block) |

## ブロックから探す

| ブロック・機能 | 使っている見本 | マニュアル |
|---|---|---|
| 画像と注釈 | [SEM / EDS](#sem-eds) | [画像に注釈を描く](/ja/notes-and-editor#annotating-an-image) |
| 表 | [SEM / EDS](#sem-eds)、[計算](#calc)、[解析](#python) | [表を扱う](/ja/notes-and-editor#tables) |
| チャート・注釈・目印 | [XRD](#xrd-scan) | [日時の列とチャート](/ja/notes-and-editor#the-log-table-and-charts) |
| ステップ | [手順と来歴](#procedure) | [ステップブロック](/ja/labels-and-provenance#step-blocks) |
| インラインラベル | [手順と来歴](#procedure) | [インラインラベル](/ja/labels-and-provenance#インラインラベル) |
| 来歴グラフ | [手順と来歴](#procedure) | [来歴グラフパネル](/ja/labels-and-provenance#来歴グラフパネル) |
| 計算 | [計算](#calc) | [計算](/ja/notes-and-editor#calculations) |
| Python | [解析](#python) | [Python](/ja/notes-and-editor#python) |
| 数式 | [式と図](#math-diagram) | [数式](/ja/notes-and-editor#数式) |
| 図 | [式と図](#math-diagram) | [図](/ja/notes-and-editor#diagrams) |
| カラム | [式と図](#math-diagram) | [カラム](/ja/notes-and-editor#columns) |
| 引用・コールアウト | [読書メモ](#reading) | [コールアウト・ブックマーク・PDF](/ja/notes-and-editor#コールアウト・ブックマーク・pdf) |
| チェックリスト | [読書メモ](#reading) | [スラッシュメニュー リファレンス](/ja/notes-and-editor#スラッシュメニュー-リファレンス) |
| 見出しの折りたたみ | [読書メモ](#reading) | [見出しを折りたたむ](/ja/notes-and-editor#collapsing-headings) |
| カスタムブロック | [結晶構造](#custom-block) | [自作の HTML を使う](/ja/notes-and-editor#your-own-html) |

## 見本

### SEM / EDS の観察報告 {#sem-eds}

![見本ノートの SEM 像。粒子に矢印と白い箱のラベル（粒子 B・粒子 C）、左下にスケールバーと 500 nm の文字](/screenshots/example-sem-eds.png)

電子顕微鏡で見た試料の報告です。矢印やラベルを画像の上に直接描き、組成は隣の表に置いています。

- 使っている機能: [画像に注釈を描く](/ja/notes-and-editor#annotating-an-image)、[表](/ja/notes-and-editor#tables)
- [見本で開く](https://kumagallium.github.io/Graphium/app/?demo=examples-ja#note/776fb5ce-a415-45c0-adf5-470adf652280)

### 走査測定（XRD）の報告 {#xrd-scan}

![見本ノートの XRD のチャート。ピークに矢印と白い箱のラベル（(111)・(220)・(311)・MgO）、38〜50° に範囲の帯](/screenshots/example-xrd-scan.png)

回折データをチャートにした報告です。装置の CSV から取り込んだ表を読んで描き、ピークを矢印で指して、比べる範囲を帯で示しています。

- 使っている機能: 注釈と目印つきの[チャート](/ja/notes-and-editor#the-log-table-and-charts)、ファイルから取り込んだ[表](/ja/notes-and-editor#tables)
- [見本で開く](https://kumagallium.github.io/Graphium/app/?demo=examples-ja#note/16c6d62f-8ccf-415a-ace1-b66e0093eada)

### 実験手順と来歴 {#procedure}

![見本ノートの手順。文章で印を付けた材料・道具・条件・結果が、ステップの題の下の欄にも出ている。右に工程グラフ](/screenshots/example-procedure.png)

実験をステップで書いた記録です。印を付けた入力・道具・出力は、ステップの題の下の欄にも出て、ノートが来歴の図になります。

- 使っている機能: [ステップブロック](/ja/labels-and-provenance#step-blocks)、[インラインラベル](/ja/labels-and-provenance#インラインラベル)、[来歴グラフパネル](/ja/labels-and-provenance#来歴グラフパネル)
- [見本で開く](https://kumagallium.github.io/Graphium/app/?demo=examples-ja#note/472087fa-46bc-4231-8826-c2c70c6a9fb2)

### 計算ノート {#calc}

![見本ノートの計算ブロック。合計の質量と、原料ごとにモル比から質量までを並べた表が出ている](/screenshots/example-calc.png)

表の値と、それを使う計算を 1 か所にまとめたノートです。数値を変えると、結果もついてきます。

- 使っている機能: [計算](/ja/notes-and-editor#calculations)、[表](/ja/notes-and-editor#tables)
- [見本で開く](https://kumagallium.github.io/Graphium/app/?demo=examples-ja#note/6d12d5fd-14aa-44b0-9e52-1493afa88b3d)

### 解析ノート {#python}

![見本ノートの Python ブロック。ピーク位置から格子定数を求めるコード](/screenshots/example-python.png)

ノートの中に、表の隣に置いた短い Python の解析です（Python のブロックは表を読めないので、値はコードに書いてあります）。隔離した枠で動き、パソコンのファイルや外のネットワークには届きません（[Python](/ja/notes-and-editor#python)）。この見本は公開 Web のデモで開くため、Python は動かせず、届かない旨の表示になります。動かすには、デスクトップ版か自分で動かしているサーバーで開いてください。

- 使っている機能: Python ブロック、[表](/ja/notes-and-editor#tables)
- [見本で開く](https://kumagallium.github.io/Graphium/app/?demo=examples-ja#note/3de56495-837e-43c0-b29d-6da350d04fe6)

### 式と図 {#math-diagram}

![見本ノートの数式。性能指数 ZT の式と、2 段組の記号の一覧・関連する式](/screenshots/example-math-diagram.png)

文中の式と独立した式、描いた図、それを並べる 2 つのカラムです。

- 使っている機能: [数式](/ja/notes-and-editor#数式)、[図](/ja/notes-and-editor#diagrams)、[カラム](/ja/notes-and-editor#columns)
- [見本で開く](https://kumagallium.github.io/Graphium/app/?demo=examples-ja#note/4bfd65b5-6093-40a1-8f1e-4bff0b65d438)

### 論文の読書メモ {#reading}

![見本ノートの読書メモ。引用、箇条書き、コールアウト、チェックリスト](/screenshots/example-reading.png)

1 本の論文のメモです。引用、覚えておくことのコールアウト、あとで確かめることのチェックリスト、たためる見出しを使っています。

- 使っている機能: [コールアウト・ブックマーク・PDF](/ja/notes-and-editor#コールアウト・ブックマーク・pdf)、[見出しを折りたたむ](/ja/notes-and-editor#collapsing-headings)、[スラッシュメニュー リファレンス](/ja/notes-and-editor#スラッシュメニュー-リファレンス)
- [見本で開く](https://kumagallium.github.io/Graphium/app/?demo=examples-ja#note/a1d9f0b0-2926-4e70-926a-d71da917d21a)

### 結晶構造と理論密度（カスタムブロック） {#custom-block}

![ノートに置いたカスタムブロック。左に Mg と Si / Sn の原子が並ぶ逆蛍石型の単位胞（ドラッグで回せる）、右に格子定数 6.349 Å と Sn の置換量 0.02、その下に単位胞の体積 255.93 Å³・式量 78.507 g/mol・理論密度 2.038 g/cm³（画面は英語表示）](/screenshots/example-custom-block.png)

逆蛍石型の単位胞をドラッグで回しながら、格子定数から理論密度を出す画面です。1 枚の HTML ファイルで作ったカスタムブロックで、分野に特有の表示をノートに足せます。格子定数は、解析ノートで求めた値です。

- 使っている機能: [カスタムブロック（自作の HTML）](/ja/notes-and-editor#your-own-html)
- この見本にはボタンがありません。カスタムブロックの枠を描くページはデスクトップ版が配るもので、ブラウザの見本では開けません。デスクトップ版では、HTML ファイルから作ったカスタムブロックが図のように動きます

1 本の研究を通して見たいときは、[はじめる](/ja/getting-started)にある見本のノートを開いてください。
