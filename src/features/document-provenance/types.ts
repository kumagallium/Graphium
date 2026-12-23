// ドキュメント来歴（Document Provenance）の型定義
// ノート内容の来歴（Content Provenance）とは別に、
// ドキュメント自体の編集操作を PROV-DM で記録する

/** ブロック単位のテキスト差分（監査証跡用） */
export type BlockContentDiff = {
  blockId: string;
  /** "add" = 新規ブロック, "remove" = 削除, "modify" = 変更 */
  type: "add" | "remove" | "modify";
  /** 変更前のテキスト（add の場合は undefined） */
  before?: string;
  /** 変更後のテキスト（remove の場合は undefined） */
  after?: string;
};

/** 声から入った段落の記録（声で書く・録音から入れる） */
export type VoiceInputRecord = {
  blockId: string;
  /** 話した時刻（ISO）。録音の開始時刻が分からない録音から入れたときは省き、offsetMs を持つ */
  spokenAt?: string;
  /** 録音の中の位置（ミリ秒）。録音から入れたときだけ */
  offsetMs?: number;
  /** live = 声で書く / recording = 録音から入れる */
  via: "live" | "recording";
  /** 録音から入れたときの素材（音声）の fileId */
  sourceFileId?: string;
  /** AI が聞き違いを直した・組み直した */
  tidiedByAi?: true;
};

/** 紙の写真から入った段落の記録（「紙の写真から入れる」） */
export type PaperInputRecord = {
  blockId: string;
  /** 紙の写真（素材・画像）の fileId */
  sourceFileId?: string;
  /** 読んだ AI のモデル名 */
  model?: string;
  /** 利用者が AI の読みを直してから入れた */
  edited?: true;
  /** 表のセルに入れたとき、blockId は表のブロックで、そのセル（行・列とも 1 から。1 行目は見出し） */
  cell?: { row: number; col: number };
};

/** リビジョンの変更サマリ */
export type RevisionSummary = {
  blocksAdded: number;
  blocksRemoved: number;
  blocksModified: number;
  /** 追加されたブロック ID */
  addedBlockIds?: string[];
  /** 削除されたブロック ID */
  removedBlockIds?: string[];
  /** 変更されたブロック ID */
  modifiedBlockIds?: string[];
  /** ブロック単位のテキスト差分（監査証跡用） */
  contentDiff?: BlockContentDiff[];
  labelsChanged: string[];
  provLinksAdded: number;
  provLinksRemoved: number;
  knowledgeLinksAdded: number;
  knowledgeLinksRemoved: number;
  /** 画像などのラベル（mediaInlineLabels）が付いた・変わった・外れたブロックの ID。無ければ省く */
  mediaLabelsChanged?: string[];
  /**
   * 注釈（tableMeta）が変わった表のブロック ID と、変わった欄。無ければ省く。
   * 表の名前（caption）は数えない
   */
  tableMetaChanged?: { blockId: string; fields: ("columns" | "noteLinks" | "edgeLabels" | "source" | "choices")[] }[];
  /** このリビジョンで声から入った段落（声で書く・録音から入れる）。無ければ省く */
  voiceInputs?: VoiceInputRecord[];
  /** このリビジョンで紙の写真から入った段落。無ければ省く */
  paperInputs?: PaperInputRecord[];
};

/** prov:Entity — 各保存状態（リビジョン） */
export type RevisionEntity = {
  id: string;
  savedAt: string;
  driveRevisionId?: string;
  summary: RevisionSummary;
  /** ページ全体の SHA-256 ハッシュ（改ざん検知用） */
  contentHash: string;
  /** 前リビジョンの contentHash（ハッシュチェーン） */
  prevContentHash?: string;
  /** 前リビジョン ID → prov:wasDerivedFrom */
  wasDerivedFrom?: string;
  /** EditActivity ID → prov:wasGeneratedBy */
  wasGeneratedBy: string;
};

/**
 * 編集操作の種別。
 *
 * `wiki_*` は Knowledge Layer の成長操作。以前はすべて `ai_generation` に
 * 潰していたが、それでは PROV 上で「マージ」と「再生成」を区別できず、
 * 知識の成長過程が来歴として残らない。wikiLog（表示用の要約ログ）と
 * 意味論を揃えた専用の型で記録する。
 * 旧ビルドは未知の型をラベル無変換で表示するだけなので互換性は壊れない。
 */
export type EditActivityType =
  | "human_edit"
  | "human_derivation"
  | "ai_generation"
  | "ai_derivation"
  | "template_create"
  | "derive_source"
  /** ソース（ノート / PDF / URL / チャット）からの Wiki 新規生成 */
  | "wiki_ingest"
  /** Ingester の merge 提案による既存 Wiki への統合（rewriteAndMerge） */
  | "wiki_merge"
  /** 新ノート取り込み後の既存 Wiki 横断更新（cross-update） */
  | "wiki_cross_update"
  /** Lint の redundant 検出による重複 Wiki の自動統合 */
  | "wiki_dedup_merge"
  /** 既存 Wiki のソースからの再生成（re-lift / マルチソース regenerate） */
  | "wiki_regenerate"
  /** Claim 群からの構造抽象（Atom / Insight）の生成 */
  | "wiki_atomize"
  /** 既存 Atom への支持追加 — discovery の重複候補が依拠していた新しい Claim を
   *  derivedFromClaims に取り込む（本文は変えない。Atom の成長経路）。 */
  | "wiki_reinforce"
  /** システムスキルのデフォルト内容への同期（未編集スキルの自動更新 / Reset to default） */
  | "skill_default_update"
  /** Knowledge Schema の通常編集 */
  | "knowledge_schema_edit"
  /** Knowledge Schema の同梱既定版への同期 */
  | "knowledge_schema_default_update"
  /** Knowledge Schema の明示 Reset */
  | "knowledge_schema_reset"
  /** ユーザーが Knowledge Schema の言語別既定本文へ明示的に切り替え */
  | "knowledge_schema_language_switch"
  /** 手動で残した版（スナップショット）への復元。ユーザー操作なので human agent に紐づく */
  | "snapshot_restore"
  /** 共有された「変更の提案」の取り込み。ユーザー操作なので human agent に紐づく。
   *  used に `shared:<提案の共有エントリ id>` が入る（collectAdoptedProposals が読む）。 */
  | "proposal_adopt"
  /** 保守の操作（統合・作り直し・アーカイブなど）の取り消し。ユーザー操作なので human agent に
   *  紐づくが、「人が編集したページか」（hasHumanEditHistory）には数えない
   *  — 取り消しただけのページは人が書いた内容を持たない（§knowledge-maintenance）。 */
  | "maintenance_undo"
  /** 資料の日付（doc.sourceDate）だけの付け替え。MCP の set_source_date が記録する。
   *  本文は変えないので差分は空になる。外の AI が書いたので ai agent に紐づく
   *  （アプリで題の下のチップから付けたときは通常の保存。フォルダの付け替えと同じく、本文が変わらなければ版は増えない）。 */
  | "source_date_set"
  /** 外の AI が MCP（propose_note_revision）で出した改訂の案を、利用者がアプリで差分を見て取り込んだ。
   *  本文を書いたのは外の AI なので ai agent に紐づく（agentLabel は「アプリ名 / モデル」）。
   *  案は利用者が「取り込む」を押したときだけ当たるので、この種類の版があること自体が人の承認を表す。
   *  used に `ai-revision:<案の id>` が入る。 */
  | "ai_revision_adopt"
  /** アプリの AI チャットが書いたブロックの下書き（Python ブロック・カスタムブロック）を、利用者が差分を見て
   *  「これにする」で確定した。本文を書いたのは AI なので ai agent に紐づく（agentLabel はそのチャットで
   *  使ったモデルの表示名。分からなければ「AI」）。下書きは確定するまでノートに入らないので、この種類の版が
   *  あること自体が人の承認を表す。used に `chat:<チャットの id>` が入る（分かるとき）。
   *  旧版のアプリは未知の種類をラベル無変換で表示するだけなので互換性は壊れない（上の注記のとおり）。 */
  | "ai_draft_adopt"
  /** 装置・ロボット（の制御ソフト）が書き込み API で送った実行の結果を、利用者が受け取り待ちから取り込んだ。
   *  結果を出したのは装置なので instrument agent に紐づく（agentLabel は登録した装置名）。
   *  取り込みは利用者が押したときだけ起きるので、この種類の版があること自体が人の承認を表す（ai_revision_adopt と同じ形）。
   *  used に `instrument-run:<受け取りの id>` が入る。装置の測定値は作り直せないので、hasHumanEditHistory には数える。
   *  設計: docs/internal/instrument-write-design-2026-12.md */
  | "instrument_run_adopt";

/** 書き手の種類。instrument は装置・ロボットの制御ソフト（prov:SoftwareAgent）。
 *  旧版のアプリは未知の種類を人でも AI でもないものとして表示するだけで、読み込みは壊れない */
export type EditAgentType = "human" | "ai" | "instrument";

/** prov:Activity — 編集操作 */
export type EditActivity = {
  id: string;
  type: EditActivityType;
  startedAt: string;
  endedAt: string;
  /** EditAgent ID → prov:wasAssociatedWith */
  wasAssociatedWith: string;
  /**
   * この操作が取り込んだソースの ID → prov:used。
   * ノート ID / Wiki ID / 外部ソース ID（`pdf:` / `url:` / `document:` /
   * `chat:` prefix）が入る。「このリビジョンはどのソースを取り込んで
   * 生まれたか」の因果を残すためのフィールドで、wikiMeta.derivedFromNotes
   * （現在値の集合）と違い操作単位の対応が保たれる。
   */
  used?: string[];
};

/**
 * AuthorIdentity — ユーザーの自己申告 identity（v1）。
 *
 * Graphium は v0.4 で OAuth を撤去しており、改ざん困難な identity を持たない。
 * v1 は self-asserted（name + email のみ）で運用し、データモデルは将来の
 * 暗号署名（Ed25519 keypair）や eureco 連携時の検証済 identity 受け入れを
 * 想定して optional フィールドを並べて拡張可能にしておく。
 *
 * 設計詳細は docs/internal/team-shared-storage-design.md §AuthorIdentity 参照。
 */
export type AuthorIdentity = {
  /** 表示名 */
  name: string;
  /** 連絡先 email（簡易バリデーションのみ） */
  email: string;

  /** Ed25519 公開鍵（v1.5+ オプトイン暗号署名） */
  public_key?: string;
  /** 本エントリの hash に対する署名（v1.5+） */
  signature?: string;

  /** 外部 IdP による検証（v2 マネージド連携） */
  verified_by?: "eureco" | "github" | string;
  /** Provider 内の検証済 ID */
  subject?: string;
};

/** prov:Agent — 編集者 */
export type EditAgent = {
  id: string;
  type: EditAgentType;
  label: string;
  /** Google アカウントのメールアドレス（人間エージェントの識別用） */
  email?: string;
  /**
   * 自己申告 author identity（Phase 0, team-shared-storage 基盤）。
   * 既存ノートとの互換のため optional。Settings で identity を登録した
   * 後の保存（recordRevision）から埋まる。shared エントリでは将来 hash
   * の入力に含めて改ざん検知に使う想定。
   */
  author?: AuthorIdentity;
};

/** ドキュメント来歴全体 */
export type DocumentProvenance = {
  revisions: RevisionEntity[];
  activities: EditActivity[];
  agents: EditAgent[];
};
