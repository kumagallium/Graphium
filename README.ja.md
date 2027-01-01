<p align="center">
  <img src="public/app-icon.png" alt="Graphium" width="96" />
</p>
<h1 align="center">Graphium</h1>
<p align="center">
  <sub>Graphium · 記録を 1 か所に、人にも AI にも読める形で</sub>
</p>
<p align="center">
  <b>眠っている記録を、人にも AI にも読める形に。</b>
</p>
<p align="center">
  実験ノートの写真、打ち合わせの録音、読んだ論文や Web ページ、昔の測定データ。1 か所に入れると文字になって、あとで探せます。これから残す記録も同じ場所に入るので、眠らせずに済みます。ここまでは AI なしで動きます。AI を使い始めたら、同じ記録を AI がそのまま読んで、出どころつきで答えます。
</p>
<p align="center">
  <a href="README.md">English</a> | <b>日本語</b>
</p>

<p align="center">
  <a href="https://github.com/kumagallium/Graphium/releases/latest"><img alt="デスクトップ版を入手" src="https://img.shields.io/badge/%E3%83%87%E3%82%B9%E3%82%AF%E3%83%88%E3%83%83%E3%83%97%E7%89%88%E3%82%92%E5%85%A5%E6%89%8B-2ea44f?style=for-the-badge"></a>
  <a href="https://kumagallium.github.io/Graphium/"><img alt="ブラウザで試す" src="https://img.shields.io/badge/%E3%83%96%E3%83%A9%E3%82%A6%E3%82%B6%E3%81%A7%E8%A9%A6%E3%81%99-24292f?style=for-the-badge"></a>
</p>

<p align="center">
  まず見てみたい方へ。<a href="https://youtu.be/L6bSov87eYo">1 分の動画</a>（音なし）: 記録のフォルダを入れると、トピックが立ち上がり、AI が自分の記録から答えます。<br />
  <a href="https://kumagallium.github.io/Graphium/app/?demo=thermo-ja">実験ノートの見本</a>をブラウザで開くこともできます。架空の熱電材料の研究の記録 12 本と、AI がそこから作ったトピック、記録したチャット。AI の接続は要りません。<a href="https://kumagallium.github.io/Graphium/app/?demo=curry-ja">カレー作りの見本</a>もあります。
</p>

<p align="center">
  <a href="https://github.com/kumagallium/Graphium/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/kumagallium/Graphium?display_name=tag&sort=semver"></a>
  <a href="https://github.com/kumagallium/Graphium/releases"><img alt="Weekly updaters" src="https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/kumagallium/Graphium/badges/badges/weekly-updaters.json"></a>
  <a href="https://github.com/kumagallium/Graphium/actions/workflows/test.yml"><img alt="CI" src="https://github.com/kumagallium/Graphium/actions/workflows/test.yml/badge.svg?branch=main"></a>
  <a href="LICENSE"><img alt="License" src="https://img.shields.io/github/license/kumagallium/Graphium?cacheSeconds=3600"></a>
  <a href="https://github.com/kumagallium/Graphium/stargazers"><img alt="Stars" src="https://img.shields.io/github/stars/kumagallium/Graphium?style=flat"></a>
  <img alt="Last commit" src="https://img.shields.io/github/last-commit/kumagallium/Graphium/main">
</p>

<p align="center">
  <a href="https://kumagallium.github.io/Graphium/"><img src="public/landing/hero.png" alt="ノート・知見・洞察が繋がった Graphium のグラフビュー" width="880" /></a>
</p>

Graphium は、ばらばらの記録を 1 か所に入れて文字にし、探せるようにする、個人開発のオープンソースプロジェクトです。[Zettelkasten](https://ja.wikipedia.org/wiki/%E3%83%84%E3%82%A7%E3%83%86%E3%83%AB%E3%82%AB%E3%82%B9%E3%83%86%E3%83%B3) スタイルの小さなノート術と、W3C の来歴標準 [PROV-DM](https://www.w3.org/TR/prov-dm/) を組み合わせています。AI が手渡してくれた一文も含めて、すべての主張をその根拠となるノートまで辿れる状態を目指しています。

## 仕組み（入れる、探す、AI とつながる）

### 1. 入れる
Web のクリップ、録音の文字起こし、写真や PDF から読み取った文字、思いついたメモ、スマホで撮った写真や声のメモ、昔のファイルのまとめての取り込み。入口がいくつもあるので、昔の記録も今日の記録も同じ場所に入ります。Web のクリップ、録音の文字起こし、スマホからの受け取りは、デスクトップ版で動きます。

<p align="center"><img src="public/landing/screen-editor.png" alt="他のノートへの @ 参照を含むノートを開いた Graphium エディタ" width="760" /></p>

### 2. 探す
入れた記録は文字になっているので、言葉で探せます。ノート同士は `@` でつなげて、つながりをグラフで見渡せます。ここまでは AI なしで動きます。

<p align="center"><img src="docs/screenshots/network-graph.png" alt="ノート同士のつながりを見渡すネットワークグラフ" width="760" /></p>

### 3. AI とつながる
AI を使い始めたら、同じ記録がそのまま AI の読むものになります。Graphium の中の AI（API キー、GitHub Copilot のサブスク、ChatGPT Plus / Pro のプラン）が記録をトピックに束ね、「知見」や「洞察」を拾い上げます。Claude や ChatGPT のデスクトップアプリ、Codex など MCP に対応した AI とも、設定画面のボタン 1 つでつながります（デスクトップ版）。毎回説明し直さなくても、AI は同じ記録から答えられます。AI の答えは、出どころのノートまでワンクリックで辿れます。外の AI が書き込んだノートにはその印が残ります。

<p align="center"><img src="public/landing/screen-trace.png" alt="来歴パネル（洞察・知見・元ノート）を開いた洞察ページ" width="760" /></p>

## まず、実験の記録を溜めてきた研究者へ

試料をどう作ったか、どの条件で測ったか、うまくいかなかった回。試したことを、あとから辿れる形で残します。同じ使い方は、台所でも、工房でも、コードベースでも、教室でもできます。

- **研究者** — 手順・材料・条件・結果がつながったまま残る実験ノート。条件を変えた回どうしを @ でつなぎ、前の回から何を変えたかを辿れます。
- **料理人・つくる人** — 今回のパンが上手くいった理由を覚えているレシピ。上手くいかなかった 4 回も一緒に。
- **エンジニア** — 次のポストモーテムまで生き残る調査ノート。
- **学生・書き手** — 授業・本・会話を繋ぐ「第二の脳」。戻ってきたとき、自分で説明してくれます。

**「いつ・何が」を、第三者が確かめられる。** 残した時点を「証拠として固定」すると、内容のハッシュ（32 バイト）だけを外部の時刻証明サービスに預けます。「この時刻より前に、この内容があった」ことを、書き出した zip から Graphium なしで確かめられます。証明するのはそこまでで、誰が書いたかは証明しません。時刻の証明はデスクトップ版で付きます。くわしくは[実験ノートとして使う](https://kumagallium.github.io/Graphium/manual/ja/lab-notebook)へ。

### もっと知りたい人へ（任意）

はじめるのに読む必要はありません。設計に興味がある人・コントリビューター向けです。

- 📘 [**CONCEPT**](docs/CONCEPT.ja.md)（[English](docs/CONCEPT.md)）: Graphium の背後にある考え方（なぜ来歴か、二つの脳、砂時計）
- 🏗️ [**ARCHITECTURE**](docs/ARCHITECTURE.md): レイヤー、配布形態、Wiki パイプライン、既知の継ぎ目（英語）
- 🗂️ [**DATA_MODEL**](docs/DATA_MODEL.md): JSON 形式、スキーマ、互換性ルール（英語）
- 🔒 [**セキュリティのしくみ**](https://kumagallium.github.io/Graphium/manual/ja/security)（[English](https://kumagallium.github.io/Graphium/manual/security)）: ノートを守るためにしていること、守れないもの、あなたにできることを図つきでまとめています。弱点の報告は [SECURITY.md](SECURITY.md) へ

## このプロジェクトの位置づけ

Graphium は個人開発のオープンソースで、完成した製品ではありません。次の 3 つを確かめるために作っています。

- 眠っている記録を、あとから探せる形に戻せるか
- 自分で書いたことも、AI が手渡した一文も、出どころまで辿れる形で残し続けられるか
- その記録を、チームの人や AI が同じように読んで使えるか

**あてにしてよいこと**

- デスクトップ版では、ノートは 1 件ずつ JSON のファイルとして、素材は元の形式のまま、あなたのパソコンに残ります。ブラウザ版はブラウザの中に保存するので、外へ持ち出すときは書き出します。くわしくは[保存と同期](https://kumagallium.github.io/Graphium/manual/ja/storage-and-sync)へ。
- 新しい版のアプリは、前の版で保存したノートを読めます。逆は約束しません。古い版のアプリは、新しい版のノートを読み取り専用で開くことがあります。
- セキュリティの修正は、最新版で配ります。デスクトップ版では、更新に修正が含まれるとき、更新の知らせにそう出ます。

**約束しないこと**

- 機能がこの先も増え続けること。「予定」と書いている項目も、約束ではありません。
- 個別のサポートや、返事の期限
- いつまで開発が続くか

測って決めたことは、[検証の記録](https://kumagallium.github.io/Graphium/manual/ja/evaluations/)に残しています。このプロジェクトが何に賭けているかは、[CONCEPT の「スタンス」](docs/CONCEPT.ja.md)にあります。

## 必要な分だけラベルを付ける

Graphium は、ラベルを一切付けなくても、ふつうのリンクノートアプリとして使えます。構造を残す価値があるノートだけ、見出しブロックに `[ステップ]` を付けたり、テキスト範囲を `[材料]` / `[道具]` / `[できたもの]` でハイライトしたりすると、来歴グラフが——あなたがラベルを付けた範囲だけ——立ち上がります。ノート・ブロックラベル・インラインの詳細は、同じ文章を独立になぞる別々の層で、全か無かではありません。

各ラベルが何に対応するかは下の [PROV-DM 準拠](#prov-dm-準拠)、設計の根拠は [CONCEPT §6](docs/CONCEPT.ja.md#6-段階的な開示必要な分だけ使う) を参照してください。

## すぐに試す

**[→ ブラウザでプレビュー（GitHub Pages）](https://kumagallium.github.io/Graphium/)**

ブラウザ版は **プレビュー** です。エディタの感触と PROV-DM ラベリングをお試しいただけます。ノートはこのブラウザの IndexedDB に保存されるため、お試しには十分ですが、AI 機能（Knowledge Layer・AI チャット）や永続的な保存、複数端末同期がほしい場合はデスクトップアプリか Docker セルフホストをご利用ください。

### デスクトップアプリ

デスクトップアプリをダウンロードすると、ノートはあなたのファイルシステム上に JSON ファイルとして保存されます。保存先を Google Drive / iCloud / Dropbox の同期フォルダに指定すれば、追加の OAuth 連携なしでクラウド同期できます。

| プラットフォーム | ファイル | 確認方法 |
|----------------|---------|---------|
| **macOS** (Apple Silicon — M1/M2/M3/M4) | `Graphium_x.x.x_aarch64.dmg` | Apple メニュー → このMacについて → 「Apple M...」|
| **Windows** (x64) | `Graphium_x.x.x_x64-setup.exe`（または `Graphium_x.x.x_x64_en-US.msi`） | 設定 → システム → バージョン情報 → システムの種類「x64 ベース」|

**[→ Releases からダウンロード](https://github.com/kumagallium/Graphium/releases/latest)**

> **Windows での初回起動時の警告について**
> Windows 版はまだコード署名していないため、初回起動時に SmartScreen が「Windows によって PC が保護されました」と警告します。「**詳細情報** → **実行**」で起動できます。コード署名はロードマップに含まれています。

> **その他のプラットフォーム**
> Linux / Intel macOS 向けデスクトップ版は提供していません。これらをお使いの場合は、[GitHub Pages のブラウザ版](https://kumagallium.github.io/Graphium/)（インストール不要）をご利用いただくか、下記の [Docker セットアップ](#option-2-run-with-docker--editor-only) でセルフホストしてください。これらのプラットフォームへの対応はロードマップに含まれています。テスト協力者を歓迎します ([Issues](https://github.com/kumagallium/Graphium/issues))。

### スマホ（記録専用）

スマホでは、[ブラウザ版](https://kumagallium.github.io/Graphium/app/)が記録用の画面として開きます。メモを書く、リンクを保存する、写真や動画を撮る、音声を録る、の入口があります。PWA として iOS / Android のホーム画面に追加できます。記録したものは、自分のクラウドストレージを通ってデスクトップアプリの受信箱に届き、整理はデスクトップで行います。スマホだけで完結するノートアプリにはしていません。くわしくはマニュアルの[スマホでの記録](https://kumagallium.github.io/Graphium/manual/ja/mobile)をご覧ください。

## ナレッジ層

LLM を接続すると、Graphium はノートの上に **もう一層** を作ります。あなたが書いた内容から自動生成される、編集可能なナレッジ層です。*LLM で拡張された Zettelkasten* と捉えてください。AI がノートを読み取り、安定したアイデアを抽出し、相互にリンクし、元のブロックへ引用を張ります。エディタの他の要素と同じ PROV-DM 来歴を保ったまま。

Zettelkasten との対応は意図的なものです。**洞察** が permanent notes（1 ページ 1 主張・文脈に依存しない・出典付き）の役割を、メモが fleeting notes（走り書き）の役割を担い、Cmd-K Composer で編む引用ノートが構造ノート（MOC）に当たります。ただしここでは、その「地図」がそのまま AI の探索空間としても働くのです。AI は候補を下書きし、残すかどうかはあなたが決めます。洞察を編んで発想にする工程は、人間の仕事のままです。対応関係の全体は [CONCEPT（砂時計を Zettelkasten として読む）](docs/CONCEPT.ja.md#砂時計を-zettelkasten-として読む) を参照してください。

ナレッジ層には 4 つのドキュメント種別があり、それぞれ役割が異なります。

| 種別 | 役割 |
|------|------|
| **要約 (Summaries)** | 1 つのノートに対する内部向け要約 |
| **知見 (Claims)** | 複数ノート横断の発見。要素を抽出しつつ文脈は残す。`level`（principle / finding / bridge）と `status`（candidate / verified）で品質を表現 |
| **洞察 (Insights)** | 文脈を消した「ひとつの主張」+ 引用。プロジェクトを跨いで持ち運べる単位 |
| **発想 (Ideas)** | 複数の洞察を編んで生まれる新しい考え。Cmd-K Composer フローで作る — 編みたい洞察を選び、引用ノートを書き、その文脈で LLM に問う |

| 機能 | 内容 |
|------|------|
| **パイプライン** | Ingest → Atomize → Cross-update → Lint。すべてコンパニオンサーバ上で動作し、ノート保存をトリガーに動きます。発想はパイプライン段ではなく、Cmd-K Composer フローで別途作ります |
| **ノートから Ingest** | AI が知識価値のあるセクションを抽出し、ナレッジページに書き込みます。元ブロックへの引用付き |
| **URL・チャットから Ingest** | URL を貼ったり、AI チャットの応答を保存すると、同じ来歴でナレッジページに変換されます |
| **Cross-update** | あるナレッジページが変わると、依存するページがフラグ付けまたは書き直されます |
| **Lint** | 孤立した洞察、壊れた引用、冗長な知見を検出します |
| **編集の保護** | 手動で編集したセクションは再 Ingest 時にスキップされます。修正が AI に上書きされません |
| **AI チャット用 Retriever** | AI 応答にナレッジコンテキストが注入されます。アシスタントは先週書いた内容を、毎回ノートを読み直さずに覚えています |
| **渡す範囲（grounding scope）** | AI が読む範囲を、入力欄の横で切り替えます。**このノート**（引用したものだけ。引用や数値を要約ではなく原文から引くための範囲で、ノートの横のチャットの既定）、**Graphium の記録**（ノート・素材・ナレッジも探す。ノートを開かないチャットの既定）、**Web**（それに加えて Web を検索し、実際に見つかった出典だけを引くよう指示）。ノートを開かないチャットでは、マニュアルから答える **使い方** も選べます。 |
| **回答の自動ラベル付け** | AI 回答は PROV-DM 構造が付いた状態で挿入されます。Activity の見出しに `[ステップ]` ラベル、Entity には `[材料]` / `[道具]` / `[条件]` / `[できたもの]` のインラインハイライト、連続する手順には `informed_by` リンクが自動で付きます。チャットそのものから来歴グラフが立ち上がります |

ナレッジページはノートと同じストレージ（Web は IndexedDB、Tauri / Docker はファイルシステム）に保存され、手動で自由に編集できます。ナレッジの編集はすべて PROV-DM のリビジョンとして記録されるため、**いつ** 生成され、**どのエージェント**（人 or AI）が書き、**どこから** 派生したかを常に追跡できます。

ナレッジ層は **オプトイン** です。**⚙ 設定 → AI** で LLM を設定すると有効になります。LLM を設定しなくても、記録を入れて、言葉で探し、`@` でつなぐところまでは動きます。

## Composer（⌘K）

書いたものを探す動作と、次に書くことを尋ねる動作を、ひとつのパレットにまとめました。Graphium のどこからでも `⌘K`（または `Ctrl+K`）で開きます。

| 入力 | 動作 |
|------|------|
| タイトル・見出しの一部 | 該当ノートにジャンプ（Wiki エントリも表示） |
| `#ラベル` | コンテキストラベルでフィルタ — `#procedure` / `#step` / `#手順` はすべて同じものを指す |
| `@作者` | 誰が書いたかでフィルタ — 人間はユーザー名、AI はモデル名 |
| 空 | 直近のノート + *発見カード* — 開いているノートと直近 1 週間の Wiki アクティビティ（ingest / cross-update / regenerate / merge）から導出された即時プロンプト |
| `Cmd+Enter` | 入力をジャンプではなく AI アシスタントに送信 |

エディタ・AI ナレッジレイヤー・あなたの過去の作業を、ひとつの動作で結びつける入り口です。

## テンプレート

`/template` スラッシュコマンドで再利用可能な雛形を呼び出せます。

- **Plan テンプレート** — H1 タイトル、背景 / 目的、リファレンステーブル（項目 × 条件）、期待する成果。テーブルの各行はそのまま派生ノートになります。
- **Run テンプレート** — 個別記録用の雛形。ブロックは最初からラベル付けされており（Activity は `[ステップ]`、Entity はインラインの `[材料]` / `[道具]` / `[条件]` / `[できたもの]`）、連続する手順は `informed_by` で繋がっています。「ちゃんとラベルが付いたノート」の見本として活用できます。

語彙は汎用的で、実験ノート、料理、製造、プロジェクト管理など幅広く使えます。ユーザー定義のテンプレートはプログラム的に登録可能（`registerUserTemplate()`）。

## 読みやすさ

ディスレクシア（識字障害）に配慮した字形のほうが読みやすい人がいます。Graphium には **[Atkinson Hyperlegible Next](https://www.brailleinstitute.org/freefont/)** と **[Lexend](https://www.lexend.com/)** が Inter と並ぶ標準選択肢として組み込まれており、**⚙ 設定 → 表示・言語** から切り替えられます。エディタの他の挙動は変わらないので、自分の目に合うものを選んでください。

## 相互運用性

Graphium はプロヴェナンスを **[PROV-JSON-LD](https://www.w3.org/submissions/2024/SUBM-prov-jsonld-20240825/)** としてエクスポートします。これは Linked Data 上に構築された W3C 標準であり、独自形式ではありません。PROV-DM や JSON-LD を理解するあらゆるツールが Graphium の出力を利用できます。プロヴェナンスデータは設計上ポータブルです。

Graphium は **[MCP](https://modelcontextprotocol.io) サーバー** としても動きます。デスクトップ版の **⚙ 設定 → 連携 → 外の AI からノートを使う** から、Claude Desktop・Claude Code・Codex・ChatGPT のデスクトップアプリにボタン 1 つで登録できます（ChatGPT では Work モードの会話から使えます）。ノートの検索・読み込み・手順のたどり・新しいノートの保存ができます。ノートの置き場所は、あなたのパソコンのままです。使い方は [ユーザーマニュアル](https://kumagallium.github.io/Graphium/manual/ja/mcp-server) にあります。

## 使い方

### 方法 1: オンラインで使う（セットアップ不要）

**https://kumagallium.github.io/Graphium/** にアクセスして書き始めるだけ。ノートはこのブラウザの IndexedDB に保存されます。

> **複数の端末で同じノートを使いたい場合**: [デスクトップアプリ](#デスクトップアプリ)を使い、保存先を Google Drive / iCloud / Dropbox の同期フォルダに指定してください。

### 方法 2: Docker で起動 — エディタのみ

Graphium をスタンドアロンのエディタとして起動します。AI や外部サービスは不要で、ノートエディタだけが動作します。

```bash
git clone https://github.com/kumagallium/Graphium.git
cd Graphium
docker compose -f docker-compose.standalone.yml up -d
```

**http://localhost:5174/Graphium/** を開いて書き始められます。

### 方法 3: Docker で起動 — AI バックエンド付き

ビルトイン AI バックエンド付きで Graphium を起動します。AI アシスタント・ナレッジ層・MCP サーバーへの直接接続はすべて単体で動作し、外部サービスは不要です。

```bash
git clone https://github.com/kumagallium/Graphium.git
cd Graphium
docker compose up -d
```

| URL | 内容 |
|-----|------|
| http://localhost:5174/Graphium/ | Graphium エディタ（AI セットアップ含む） |

> **上級者向け:** MCP サーバーをコンテナとして配置するダッシュボード [Crucible Registry](https://github.com/kumagallium/Crucible) は、2 つ目の compose ファイルを足したときだけ使えます: `docker compose -f docker-compose.yml -f docker-compose.registry.yml up -d`（[UI](http://localhost:8081)）。必須ではなく（下の「MCP ツールの追加」を参照）、既定では起動しません。起動する前に `docker-compose.registry.yml` の冒頭の注意を読んでください。以前の版の `docker-compose.yml` で Registry が起動していた場合は、`docker compose up -d --remove-orphans` を 1 回実行するとそのコンテナが削除されます（データのボリュームは残ります）。

#### AI モデルの設定

1. **http://localhost:5174/Graphium/** を開く
2. **⚙ 設定 → AI** から LLM モデルと API キーを追加
3. AI アシスタント機能を利用開始

> **API キーの保存先:** macOS のデスクトップ版はキーチェーンに保存します。Windows / Linux のデスクトップ版と、Web 版・セルフホスト版は平文で保存します（`models.json` / ブラウザの `localStorage`）。権限を絞り、利用額の上限を設定したキーを使うことをおすすめします。詳しくは [SECURITY.md](SECURITY.md#key-storage--threat-model) を参照してください。

#### MCP ツールの追加（オプション）

Graphium は MCP サーバーに直接接続します — レジストリは不要です。**⚙ 設定 → 連携 → MCP サーバー** を開いてソースを追加してください。すべてのエントリが 1 つのリストに並び、それぞれ有効/無効の切り替え・編集・削除ができます:

- **ローカル** — Claude Desktop と同じ方式で、Graphium がサーバーを起動・管理します。コマンドと引数（例: `npx` / `-y @modelcontextprotocol/server-filesystem ~/notes`）を入力すると、Graphium が stdio 経由でプロセスを起動します。プロセスを自分で起動・停止する必要はありません。デスクトップアプリまたはセルフホストのバックエンドが必要です（ブラウザはローカルプロセスを起動できません）。
- **リモート** — 稼働中のサーバーにエンドポイント URL（例: `http://localhost:8100/sse`）で接続します。必要に応じて API キーも指定できます。
- **レジストリから** — [Crucible Registry](https://github.com/kumagallium/Crucible) の URL を入力して MCP サーバーの一覧を取得し、使いたいものを選ぶと、それぞれが個別のリモートエントリになります。レジストリ URL は記憶されるので、あとから再閲覧できます。オプションであり、Crucible はあくまで発見用のソースで、依存関係ではありません。

いちばん手早いのは **JSON 貼り付け** です。サーバーの README にある `mcpServers` ブロック（Claude Desktop / Cursor 形式）をそのままコピーすると、Graphium がインポートします — ローカル（`command`/`args`/`env`）もリモート（`url`/`type`/`headers`）も、1 件でも複数件でもまとめて取り込めます。

`.env` の編集は不要 — すべてブラウザから設定できます。

> **セルフホスト時のストレージ**
> Docker（または任意の Node.js バックエンド）で動かすと、ノートはサーバーのファイルシステム `/app/data` に保存され、同じ URL に接続するすべてのブラウザ・端末で共有されます。フロントエンドが起動時に自動検知します。
> - **クラウドバックアップ**: `volumes: - "~/Google Drive/Graphium:/app/data"` のように同期フォルダを `/app/data` にマウントすれば、OS が複製を担当します。
> - **root では動かない**: コンテナは、サーバーを起動する前に root 以外のユーザーに切り替わります。以前の版（root で動作）が書いた名前付きボリュームは、更新後の初回起動で 1 回だけ所有者が `node` ユーザーに直されます。`/app/data` にマウントしたホストのフォルダは、手元のコンピュータ上の所有者が変わりません。Linux ではサーバーがフォルダの所有者として動きます。ただし、中のファイルが以前の版（root）で作られたものなら、ノートに書き込めるように root のまま起動し、切り替えるには `chown -R <uid>:<gid> <フォルダ>` を 1 回実行するようログで案内します。Docker Desktop（macOS / Windows）ではコンテナ内の所有者は仮想的なものなので、初回起動でフォルダに `node` 用の印が付き、手元の所有者は変わりません。rootless の Docker / Podman では、コンテナの root はもともとホストの非特権ユーザーなので、何も変えません。所有者を直せない場合（読み取り専用のマウント、NFS の `root_squash` など）は、従来どおり警告を出して root で起動します。compose に `user:` を指定した場合はそのまま従い、`GRAPHIUM_RUN_AS_ROOT=1` なら以前と同じ動きになります。ケーパビリティを落とす場合（`cap_drop: [ALL]`）は、ユーザーを切り替えられるように `SETUID` と `SETGID` を残すか、自分で `user:` を指定してください。
> - **リモート VPS**: [rclone](https://rclone.org/) などで `/app/data` を S3 / B2 等にバックアップ。
> - **認証**: `GRAPHIUM_AUTH_TOKEN=<secret>`（`openssl rand -hex 32` などで作った長いランダム値）を設定すると、ストレージだけでなく **すべての `/api` リクエスト**（ストレージ・モデル・ツール・MCP・AI）に `X-Graphium-Token` ヘッダーが必要になります。開いたままなのは、ヘルスチェック、「このサーバーはトークンが要るか」の確認、Chrome 拡張機能専用の口（専用のトークンで守られています）だけです。UI を初めて開くとトークンの入力を求められます（あとから **⚙ 設定 → ストレージ** で変更できます）。未設定だと URL に到達できる人が誰でもノートを読み書きでき、**コンテナ内でコマンドを実行することもできます**（MCP の接続テストがローカルのコマンドを起動するため）。`localhost` 限定なら問題ありませんが、LAN に出す場合は必須です。トークン未設定のままループバック以外で待ち受けると、起動時にサーバーが警告を表示します。
> - **ほかの端末から使う**: compose ファイルは `127.0.0.1` にだけ公開するので、既定ではホストの外から接続できません。開く場合は、`ports` の先頭の `127.0.0.1:` を外し、**あわせて** `GRAPHIUM_AUTH_TOKEN`（これですべての API がトークン必須になります）と `GRAPHIUM_ALLOWED_HOSTS=<ホスト名 または ホスト名:ポート>`（知らない `Host` のリクエストを拒否します）の両方を設定してください。ほかの人を締め出すのはトークンです。`Host` の検査は、誰かのブラウザで開いたページが別の名前でサーバーに届くのを防ぐだけで、ネットワーク上のプログラムは `Host` を自由に付けられます。トークンなしで公開範囲を広げないでください。

> **注意:** 既定では、コンテナはトークンなしで、`127.0.0.1` にだけ公開されます。自分だけが使うマシンを想定した設定です。マシンのほかの利用者、ほかのコンテナ、LAN など、自分以外がポートに届く場合は、必ず `GRAPHIUM_AUTH_TOKEN` を設定してください。

#### 最新バージョンへの更新

```bash
git pull        # 最新の Graphium コードを取得
./update.sh     # Graphium をリビルドして再起動
```

または手動で：

```bash
git pull                                        # 最新の Graphium コードを取得
docker compose up -d --build --remove-orphans   # Graphium をリビルドして再起動
```

`docker-compose.yml` を書き換えていて `git pull` が止まったときは、そのファイルを別の場所に控え、`git checkout docker-compose.yml` で元に戻してから、もう一度 `git pull` してください。`./update.sh` を実行する前に、自分で変えた行（`ports` や `volumes` など）を入れ直します。`volumes` を入れ忘れると、ノートが 1 件も無い状態で開きます（ノートは元のフォルダに残っています）。

オプションの Crucible Registry を使っている場合は、`GRAPHIUM_WITH_REGISTRY=1 ./update.sh` で更新するか、`pull` と `up` の両方に 2 つの compose ファイル（`-f docker-compose.yml -f docker-compose.registry.yml`）を指定してください。

### 方法 4: 開発用に起動

```bash
git clone https://github.com/kumagallium/Graphium.git
cd Graphium
pnpm install
pnpm dev --port 5174   # → http://localhost:5174/Graphium/
```

ノートはブラウザの IndexedDB に保存されます。AI 機能を使うにはバックエンドサーバーが必要です。`pnpm dev` でフロントエンドとバックエンドが同時に起動します。**⚙ 設定 → AI** から LLM モデルを追加してください。

## 機能一覧

- **ブロックレベルのコンテキストラベル** — `[ステップ]`（PROV *Activity*）、Phase 用の `[計画]` / `[結果]`
- **インラインのエンティティハイライト** — ブロック内のテキスト範囲を `[材料]` / `[道具]` / `[条件]` / `[できたもの]` としてハイライト。前 3 つは PROV-DM の *Entity* ノード（内部的に `material` / `tool` サブタイプ）になり、`[条件]` は親 Activity または親 Entity に *Property* として紐づく。同一の指示対象を指す複数のハイライトは同じ `entityId` を共有し、グラフ上で 1 ノードに集約される
- **メディアのインラインラベル** — 画像 / 動画 / 音声 / PDF ブロックも、サイドストア経由で同じ `[材料]` / `[道具]` / `[条件]` / `[できたもの]` ラベルを持てる（BlockNote のインラインスタイルが効かないメディアブロック向け）
- **ブロック間リンク** — 来歴セマンティクス付き（`informed_by` / `derived_from` / `used`）
- **マルチページタブエディタ** — スコープ派生対応
- **リファレンステーブル** — 関連ノートを表形式で管理、サイドピークプレビュー付き
- **PROV-JSON-LD エクスポート** — W3C 準拠の来歴エクスポート。単一ノート（手順グラフ・ノート自身の記録・本文・メモ・素材・表）と、計画ノートとその工程ノート（P-Plan の Step / Variable と、実際に流した受け渡し）の 2 つの形
- **来歴グラフ可視化** — Cytoscape.js + ELK レイアウト
- **ノート間ネットワークグラフ** — Cytoscape.js + fcose レイアウト
- **AI アシスタント** — AI 応答から来歴メタデータ付きのノートを派生
- **AI 自動ラベル付け** — AI 回答に PROV-DM コンテキストラベルと `informed_by` チェーンが自動で付与される
- **ナレッジ層** — 編集可能な AI ナレッジ層（*要約* / *知見* / *洞察* / *発想* の 4 種別）、パイプライン（ingest → atomize → cross-update → lint）と再 Ingest 時の編集保護。発想は Cmd-K Composer フローで作成
- **Composer（⌘K）** — ノート検索（`#ラベル` / `@作者` フィルタ）、発見カード、AI への質問を 1 つのパレットに統合
- **Skill** — 再利用可能なプロンプトテンプレートを Graphium ドキュメント（`source: "skill"`）として保存。Ingest や対話で適用できる
- **共有とライブラリ** — ノートをコンテンツアドレス型の共有ストアに送り、他者が Library から閲覧・Fork できる。共有時は埋め込みメディアが `shared-blob:` 参照として書き出される
- **テンプレート** — `/template` スラッシュコマンドで Plan / Run の雛形を呼び出せる（拡張可能）
- **読みやすさ設定** — デフォルトは Inter。Atkinson Hyperlegible Next / Lexend を opt-in で切り替え可能（dyslexia 配慮）
- **ローカルファースト保存** — デスクトップ版・Docker 版はファイルシステム上の JSON、Web 版はブラウザ IndexedDB
- **Markdown エクスポート & バックアップ** — ノートメニューから Markdown 書き出し。設定 → ストレージから全ノートの Markdown zip / 生 .graphium.json バックアップをダウンロード（Web 版 IndexedDB ユーザーのデータ出口）
- **デスクトップアプリ** — Tauri v2 のネイティブアプリ。保存先を Drive / iCloud / Dropbox 同期フォルダに指定すれば、追加の OAuth なしでクラウド同期できる

### スクリーンショット

<table>
  <tr>
    <td colspan="2"><b>コンテキストラベル付きエディタと、書き進めるたびに右側で組み上がっていく来歴グラフ</b></td>
  </tr>
  <tr>
    <td colspan="2"><img src="docs/screenshots/editor-with-graph_ja.png" alt="パン作りのノートから生成される来歴グラフ" width="820" /></td>
  </tr>
  <tr>
    <td><b>ドキュメントのプロヴェナンス履歴</b></td>
    <td><b>ノート間ネットワークグラフ</b></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/history.png" alt="プロヴェナンス履歴" width="400" /></td>
    <td><img src="docs/screenshots/network-graph.png" alt="ネットワークグラフ" width="400" /></td>
  </tr>
</table>

## PROV-DM 準拠

Graphium は [W3C PROV Data Model (PROV-DM)](https://www.w3.org/TR/prov-dm/) に準拠した **2 層の来歴モデル** を実装しています。

### 第 1 層: 世界の来歴（ノートが描いている対象についての来歴）

ラベル付けは独立した 2 つの層から成り、両者を組み合わせて 1 つの PROV-DM グラフを生成します。

#### ブロックレベル — 骨格

見出しブロックは `#` メニューからタグ付けできます。

| UI 表示 | 内部キー | PROV-DM 型 | 説明 |
|--------|---------|-----------|------|
| `[ステップ]` | `procedure` | `prov:Activity` | プロセス内のステップ。H2 の見出し境界が `scopeStack` で暗黙的に Activity を作る |
| `[計画]` | `plan` | グルーピング | プロセスの「計画」フェーズ |
| `[結果]` | `result` | グルーピング | プロセスの「結果」フェーズ |

#### インラインハイライト — 詳細

ブロック内のテキスト範囲は次のいずれかとしてハイライトできます。

| UI 表示 | 内部キー | PROV-DM マッピング |
|--------|---------|-------------------|
| `[材料]` | `material` | `prov:Entity`（`material` サブタイプ。プロセスで変換される物質・データ） |
| `[道具]` | `tool` | `prov:Entity`（`tool` サブタイプ。装置・器具） |
| `[条件]` | `attribute` | 親 Activity または親 Entity に紐づく *Property*（条件・設定値） |
| `[できたもの]` | `output` | `prov:Entity`（Activity が生成した成果物） |

同一ブロック内の複数ハイライトが同じ `entityId` を持つ場合、グラフ上では 1 つの Entity ノードに集約されます。これが「同じ指示対象を指す参照」の重複排除キーです。画像 / 動画 / 音声 / PDF ブロックは、`mediaInlineLabels` のサイドストア経由で同じラベルを持てます（BlockNote のインラインスタイルがメディアには効かないため）。

生成される関係: `prov:used`（Usage）、`prov:wasGeneratedBy`（Generation）、`prov:wasInformedBy`（前手順リンク経由）

ブロックレベル層とインライン層は独立しています。ノートはブロックレベルだけ・インラインだけ・両方・どちらもなし、いずれも可能です。**ラベルを付けた範囲だけがグラフに現れます**。

### 第2層: ドキュメントプロヴェナンス — 編集履歴

保存ごとにリビジョンチェーンが PROV-DM として記録されます：

| 概念 | PROV-DM マッピング |
|------|-------------------|
| エディタ（人間または AI） | `prov:Agent` |
| 編集操作 | `prov:Activity`（`startTime` / `endTime` 付き） |
| ドキュメントリビジョン | `prov:Entity`（`prov:generatedAtTime` 付き） |
| エディタ → 編集 | `prov:Association` |
| 編集 → リビジョン | `prov:Generation` |
| リビジョン → 前リビジョン | `prov:Derivation` |

ドキュメントプロヴェナンスはコンテンツプロヴェナンスとは別に `prov:Bundle` としてエクスポートされます。

### PROV-JSON-LD エクスポート

書き出しは [W3C PROV-JSON-LD 仕様](https://www.w3.org/submissions/2024/SUBM-prov-jsonld-20240825/)に準拠しています：

- [openprovenance コンテキスト](https://openprovenance.org/prov-jsonld/context.jsonld)を使用
- プレフィックスなしの `@type` 値（`Entity`、`Activity`、`Agent`）
- 関係を独立オブジェクトとして表現（`Usage`、`Generation`、`Derivation`、`Association`）
- 標準プロパティ名（`startTime`、`endTime`、`entity`、`activity`、`agent`）
- ノート・計画の書き出しは `@context` に 3 つの語彙を末尾追加（既存のキーは変えない）：`p-plan`（[P-Plan](http://purl.org/net/p-plan#)）、`oa`（[Web Annotation](http://www.w3.org/ns/oa#)）、`dc`（Dublin Core）

形は 2 つあります。**単一ノートの書き出し**は、手順グラフ、ノート自身の `Entity`（フォルダ・出典・派生元・影響元）、本文、メモ（`oa:Annotation`）、素材、名前付きの表を含みます。**計画の書き出し**（計画ノートの ⋯ メニュー、または MCP の `export_prov` に `scope: "plan"`）は、計画ノートとそこから辿れる工程ノートを 1 ファイルにまとめ、予定の線を P-Plan の `Step` / `Variable`、実際に流した線を `Usage` で表します。AI チャットは明示しない限り含めません。契約の詳細は [docs/ARCHITECTURE.md §3.2](docs/ARCHITECTURE.md#32-provenance-layer-prov-dm)（英語）を参照してください。

Graphium 固有の拡張は `graphium:` 名前空間（`https://kumagallium.github.io/Graphium/ns#`）を使用します。`graphium:entityType`、`graphium:attributes`、`graphium:editType`、`graphium:summary`、`graphium:contentHash` が含まれます。

## アーキテクチャ（概要）

Graphium は [BlockNote.js](https://www.blocknotejs.org/) ベースの TypeScript / React アプリで、3 つの形態で配布しています。Web PWA（ノートは IndexedDB）、[Tauri v2](https://tauri.app/) のデスクトップアプリ（ノートは JSON ファイルとしてファイルシステムに保存）、そして [Docker](https://www.docker.com/) によるセルフホスト（Node.js のコンパニオンサーバ付き）。コンパニオンサーバは [Hono](https://hono.dev/) の上で動き、ナレッジ層のパイプライン（ingest → atomize → synthesize → cross-update → lint）を担います。

| コンポーネント | 技術 |
|--------------|------|
| エディタ | TypeScript / React / BlockNote.js |
| AI ランタイム | Vercel AI SDK |
| デフォルト LLM | `gpt-oss-120b`（[Sakura AI Engine](https://platform.sakura.ad.jp/ai-engine) 経由、OpenAI 互換） |
| オプションの LLM | Anthropic Claude / OpenAI / Google / 任意の OpenAI 互換エンドポイント |
| コンパニオンサーバ | Node.js / Hono |
| ストレージ | IndexedDB（Web）/ ファイルシステム（Tauri / Docker） |
| デスクトップ | Tauri v2（macOS Apple Silicon + Windows x64。Linux / Intel macOS は今後のロードマップ） |
| グラフ可視化 | Cytoscape.js |
| ビルド・パッケージ管理 | Vite / pnpm |

レイヤー詳細・Wiki パイプラインのトリガーフロー・配布形態・認証モデル・既知の継ぎ目は [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) を、JSON 形式と互換性ルールは [docs/DATA_MODEL.md](docs/DATA_MODEL.md) を参照してください（いずれも英語）。

### MCP ツール

AI アシスタントは [MCP](https://modelcontextprotocol.io/) ツールを呼び出せます。**⚙ 設定 → 連携 → MCP サーバー** の 1 つのリストでまとめて管理します。**ローカル** サーバー（Claude Desktop 方式で Graphium が stdio 経由で起動。デスクトップアプリまたはセルフホストのバックエンドが必要）と **リモート** サーバー（URL で接続）を追加でき、追加方法は README の JSON 貼り付け・フォーム入力・[Crucible Registry](https://github.com/kumagallium/Crucible) を閲覧してサーバーを選ぶ、のいずれでも構いません。Crucible はあくまで発見用のソースで、依存関係ではありません。

## エディタの外から書く

Graphium のノートは Graphium 内で書く必要はありません。同梱の [`save-to-graphium`](scripts/claude-code-skill/save-to-graphium/SKILL.md) スキルを使うと、[Claude Code](https://claude.com/claude-code)（CLI または VS Code 拡張）の会話を要約して Graphium のノートとして保存できます。ノートには `agent: "claude-code"`、モデル名、OS ユーザー名が PROV-DM のエージェントメタデータとして記録されるので、AI との議論も手書きノートと同じ来歴の流れに乗ります。

```bash
ln -s "$(pwd)/scripts/claude-code-skill/save-to-graphium" ~/.claude/skills/save-to-graphium
```

シンボリックリンクを張れば、あとは Claude Code に「これを Graphium に保存して」と頼むだけ。次回 Graphium 起動時にサイドバーに現れ、リンクを張ったり、ラベルを付けたり、Knowledge Layer に流し込んだりできます。

## 言語と国際化

Graphium は**英語**（デフォルト）と**日本語**をサポートしています。言語はサイドバーの **⚙ 設定** から切り替えられます。

コンテキストラベル、メニュー、ツールチップ、パネル UI など、すべてのユーザー向けテキストが完全に国際化されています。コンテキストラベルはアクティブなロケールに応じて表示されます（例: 英語では `[Step]`、日本語では `[ステップ]`）。内部データ形式は後方互換性のため安定しています。

| 要素 | 状態 |
|------|------|
| コンテキストラベル | 完全ローカライズ済み（英語 / 日本語） |
| UI テキスト | 完全ローカライズ済み |
| ラベル入力 | 両言語のエイリアスを受け付け（例: `[step]`、`[材料]`） |
| README / ドキュメント | 英語 / 日本語 |

追加言語のコントリビューションを歓迎します。

## 開発

```bash
pnpm install        # 依存関係のインストール
pnpm dev            # フロントエンド + バックエンド開発サーバー
pnpm dev:client     # フロントエンドのみ
pnpm dev:server     # バックエンドのみ
pnpm test           # テスト実行（vitest）
pnpm storybook      # コンポーネントカタログ（http://localhost:6006）
pnpm build          # プロダクションビルド（フロントエンド）
```

### Knowledge Layer のベンチマーク（`pnpm bench:*`）

Wiki パイプライン（ingest → atomize → synthesize）の品質は `bench/` 配下の経験的
ベンチマークで継続的にチェックしています。corpus・ground-truth・probe は repo に
チェックインされており、各 Phase は事前に「どのメトリクスが改善するか」を宣言したうえで、
delta が条件を満たしたときだけ merge されます。

```bash
pnpm bench:run                     # ベンチを実行し bench/baseline.json を生成
pnpm bench:report                  # bench/baseline.json を Markdown 表で表示
pnpm bench:compare main            # main の baseline.json と差分を取る
```

| 環境変数 | デフォルト | 用途 |
|---|---|---|
| `BENCH_API_KEY` / `SAKURA_AI_API_KEY` | `""` | ベンチ用 LLM の API キー（production default: gpt-oss-120b on Sakura AI Engine）。未設定のときは決定的な heuristic で動く **dry-run** モードに切り替わるので CI smoke test には十分。実際の merge 判断には live モードを使う。 |
| `BENCH_MODEL_ID` | `gpt-oss-120b` | ベンチ用モデル ID。 |
| `BENCH_API_BASE` | `https://api.ai.sakura.ad.jp/v1` | API エンドポイント。OpenAI 互換ならどこでも可。 |
| `BENCH_PROFILE` | `baseline` | 出力に書き込まれる profile 名（`baseline`、`with-alpha` など）。 |
| `BENCH_MODE` | 自動 | `live` か `dry-run` を強制するときに指定。 |
| `BENCH_N` | live=3 / dry-run=1 | 1 回の実行で取る独立サンプル数。代表値は median。分布は `aggregate.distribution` と `runs[]` に保存され、PR でばらつきも可視化できる。 |

メトリクスの定義、corpus 構成、probe リスト、CI 統合は
[docs/BENCHMARK.md](docs/BENCHMARK.md) を参照してください。

## プロジェクト構成

以下のツリーは、よく触るディレクトリだけをピックアップした **抜粋ビュー** です。すべての feature と「X を変えたい時にどこを見るか」のフルマップは [ARCHITECTURE.md §8](docs/ARCHITECTURE.md#8-source-map) を参照してください（英語）。

```
src/
├── base/              # エディタコア（BlockNote ラッパー、マルチページ）
├── features/
│   ├── context-label/ # ブロック用 PROV-DM コンテキストラベル
│   ├── block-link/    # ブロック間プロヴェナンスリンク
│   ├── prov-generator/# PROV-JSON-LD 生成 & グラフ可視化
│   ├── prov-export/   # W3C PROV-JSON-LD ファイルエクスポート
│   ├── index-table/   # 関連ノートのインデックステーブル
│   ├── network-graph/ # ノート間派生ネットワーク（Cytoscape + fcose）
│   ├── ai-assistant/  # AI チャット & ノート派生、マーカーによる自動ラベル付け
│   ├── composer/      # ⌘K パレット: ノート検索 + 発見カード + AI 質問
│   ├── template/      # /template スラッシュコマンド（Plan / Run）
│   ├── wiki/          # ナレッジ層（要約 / 知見 / 洞察 / 発想）
│   ├── settings/      # 設定モーダル（一般設定 + AI セットアップ + 読みやすさフォント）
│   └── release-notes/ # リリースノート表示
├── lib/               # ユーティリティ（Google Auth、Drive API、Cytoscape セットアップ）
└── blocks/            # カスタム BlockNote ブロック
```

## ライセンス

[Apache License 2.0](LICENSE)
