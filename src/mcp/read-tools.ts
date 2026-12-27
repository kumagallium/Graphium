// 読む側の追加ツール（export_prov / get_source_text / search_media / check_knowledge / list_source_check / list_todos）。
// 仕様: docs/internal/mcp-upkeep-stage3-spec-2026-10.md §4
//
// 既存のツール（./tools.ts）とは分け、index.ts から registerReadTools を呼ぶ。
// どれも vault を書き換えない（readOnlyHint）。

import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { exportAsterismClaims } from "./export-asterism";
import { buildProvJsonLdText, resolveExportScope } from "./export-prov";
import { checkKnowledge } from "./knowledge-check";
import { MEDIA_TYPES, formatMediaHit, searchMedia } from "./media-search";
import { jsonTextWithGuard, textWithGuard } from "./injection-guard";
import { getSourceText, searchSourceText } from "./source-text";
import { DEFAULT_LIMIT, listTodos } from "./list-todos";
import { listSourceCheck } from "./source-check-list";
import type { ToolContext } from "./tools";
import { readNote, readNoteIndex, resolveGraphiumRoot, vaultExists } from "./vault";
import { MAX_ARG_ITEMS, MAX_ARG_NAME, MAX_ARG_PATH, MAX_ARG_QUERY } from "./input-limits";

/** ツールの返り値（テキスト 1 本）を組む */
function text(body: string) {
  return { content: [{ type: "text" as const, text: body }] };
}

/** vault が無いときの共通エラー。設定の直し方まで書く（tools.ts と同じ文面） */
function vaultMissing() {
  return text(
    [
      `Graphium の vault が見つかりません: ${resolveGraphiumRoot()}`,
      "",
      "GRAPHIUM_ROOT 環境変数で vault のルート（notes/ を含むディレクトリ）を指定してください。",
      "Graphium アプリを一度も起動していない場合は、先に起動してノートを 1 つ作ってください。",
    ].join("\n"),
  );
}

export function registerReadTools(server: McpServer, ctx: ToolContext = {}): void {
  // ── PROV-DM の書き出し ─────────────────────────────────────
  server.registerTool(
    "export_prov",
    {
      title: "PROV-DM を書き出す",
      description:
        "ノートの来歴（PROV-DM）を W3C PROV JSON-LD で返す。手順（Activity）・材料や出力（Entity）・" +
        "他ノートへのつながりに加え、本文・メモ・素材・フォルダ・出典・編集履歴も含める。" +
        "scope: \"note\"（1 件）か \"plan\"（計画ノート＋工程ノートをまとめた計画の PROV。" +
        "工程の線の名前・予定と実績の突き合わせはこちらだけに出る）。省略時は計画ノートなら plan、それ以外は note。" +
        "チャットは includeChats: true のときだけ含める（既定は含めない）。本文は includeBody: false で省ける。" +
        "図で見たいときは get_note_steps の format: \"mermaid\"。",
      inputSchema: {
        noteId: z.string().max(MAX_ARG_NAME).describe("ノート ID"),
        scope: z.enum(["note", "plan"]).optional().describe("note: ノート 1 件 / plan: 計画と工程ノートの全体。省略時は対象が計画ノートなら plan"),
        includeChats: z.boolean().optional().describe("AI チャットを含めるか（既定 false）"),
        includeBody: z.boolean().optional().describe("ノート本文を含めるか（既定 true）"),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ noteId, scope, includeChats, includeBody }) => {
      if (!vaultExists()) return vaultMissing();
      const doc = readNote(noteId);
      if (!doc) return text(`ノートが見つかりません: ${noteId}`);
      const root = resolveGraphiumRoot();
      const resolved = resolveExportScope(scope, noteId, readNoteIndex(root), doc);
      if ("error" in resolved) return text(resolved.error);
      try {
        const out = buildProvJsonLdText(doc, noteId, { scope: resolved.scope, includeChats, includeBody, root });
        return jsonTextWithGuard(out ?? `このノートにはページがありません: ${doc.title ?? noteId}`);
      } catch (err) {
        return text(`PROV の書き出しに失敗しました: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
  );

  // ── Asterism 向けの知見の書き出し ──────────────────────────
  server.registerTool(
    "export_asterism_claims",
    {
      title: "知見を Asterism 向けに書き出す",
      description:
        "知識層の知見（claim）を、Asterism の取り込み口に渡せるファイル束で返す。" +
        "型ごとに judgments.json / rules.json / observations.json / interpretations.json（型なしは untyped.json）、" +
        "入れ子の条件・帰結・観察項目は 1 件 1 行の子ファイル rule_terms.json / observation_terms.json / observation_condition_terms.json（親の iri で結ぶ。観察の条件は observation_condition_terms.json）。0 件のファイルは含めない。" +
        "参照・根拠は完全 IRI（claimBaseIri + 知見 id）。claimBaseIri は必須で、無ければ { error } を返す。" +
        "型の振り分けは asterism.typeSlugs（設定の語）と各知見の型の語の文字列比較で行う（設定は MCP から読めないため引数で渡す）。" +
        "既定では型の語が付いた知見だけを出し、確認待ち（inferred）は除く。ゴミ箱・アーカイブ済みも除く。" +
        "各行には Graphium で知見を開く URL の source_url 列がある（asterism.noteUrlBase で土台を変えられる。省略時は公開アプリ）。" +
        "includeTopics: true で topics.json（概念・材料・手法などの札と、派生元の知見への参照）も返す。" +
        "onlyUnsent: true で、mark_asterism_sent で記録済みの知見を除く（skipped に already-sent で返す）。" +
        "戻りは { files: { ファイル名: JSON 文字列 }, counts, skipped } の JSON 文字列（ZIP にはしない）。",
      inputSchema: {
        includeUntyped: z.boolean().optional().describe("型の語が無い知見も含める（type: null。既定 false）"),
        includeInferred: z.boolean().optional().describe("確認待ち（inferred）の知見も含める（既定 false）"),
        includeTopics: z.boolean().optional().describe("トピックも topics.json として出す。概念・材料・手法などの札と、派生元の知見への参照を持つ"),
        ids: z.array(z.string().max(MAX_ARG_NAME)).max(MAX_ARG_ITEMS).optional().describe("対象の知見／トピックの ID。省略すると wiki/ の全知見"),
        onlyUnsent: z.boolean().optional().describe("mark_asterism_sent で記録済みの知見を除く（既定 false。二重送信を防ぐ）"),
        asterism: z
          .object({
            vocabBaseIri: z.string().max(MAX_ARG_NAME).optional(),
            claimBaseIri: z.string().max(MAX_ARG_NAME).optional(),
            noteUrlBase: z.string().max(MAX_ARG_NAME).optional().describe("source_url の土台（Graphium アプリの URL）。省略時は公開アプリ"),
            typeSlugs: z
              .object({
                observation: z.string().max(MAX_ARG_NAME).optional(),
                interpretation: z.string().max(MAX_ARG_NAME).optional(),
                rule: z.string().max(MAX_ARG_NAME).optional(),
                judgment: z.string().max(MAX_ARG_NAME).optional(),
              })
              .optional(),
          })
          .optional()
          .describe("Graphium 設定の Asterism 連携（語の基底 IRI・知見の基底 IRI（必須）・型の語）"),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ includeUntyped, includeInferred, includeTopics, ids, onlyUnsent, asterism }) => {
      if (!vaultExists()) return vaultMissing();
      try {
        const result = exportAsterismClaims(
          { includeUntyped, includeInferred, includeTopics, ids, onlyUnsent, asterism },
          new Date().toISOString(),
        );
        if ("error" in result) return text(`書き出せません: ${result.error}`);
        return jsonTextWithGuard(JSON.stringify(result));
      } catch (err) {
        return text(`書き出しに失敗しました: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
  );

  // ── 資料の文字起こし ───────────────────────────────────────
  server.registerTool(
    "get_source_text",
    {
      title: "資料の本文を読む",
      description:
        "資料（PDF・Word・Web ページ・AI との会話・ノート）の本文を文字起こしして、窓（既定 4,000 字）に切って返す。" +
        "トピックの出典（pdf:… / document:… / url:…）の中身を確かめたいとき、PDF の特定ページを読みたいときに使う。" +
        "PDF は窓ごとに「ページ n〜m」を示し、page を指定するとそのページを含む窓を返す。" +
        "続きは window を 1 つ進める。query を渡すと本文は返さず、その語句が出てくる箇所（窓の番号・PDF はページ・前後の文）を返す。" +
        "論文の特定の条件や値を探すときは、まず query で箇所を引き、その window を読む。Web ページは Graphium に登録済みのものだけを、ネットワークから取り直して読む。" +
        "Office は Word（.docx）と、旧形式の .doc / .xls / .ppt に対応（旧形式は文字だけで、上付き・下付きは残らない）。AI との会話は、取り込んだときの本文（本人の発言の原文と AI の返答の抜粋）を返す。" +
        "資料の id は get_topic・search_media に出てくる。",
      inputSchema: {
        sourceId: z
          .string().max(MAX_ARG_PATH)
          .describe("資料の id: pdf:<fileId> / document:<fileId> / url:<URL>（登録済みのもの）/ conversation:<fileId> / ノート ID"),
        window: z.number().int().min(0).optional().describe("窓の番号（0 始まり。既定 0）"),
        page: z
          .number()
          .int()
          .min(1)
          .optional()
          .describe("PDF のページ（1 始まり）。指定すると window より優先し、そのページの先頭を含む窓を返す"),
        windowChars: z
          .number()
          .int()
          .optional()
          .describe("窓の大きさ（文字数。既定 4000、1000 未満は 1000 になる）"),
        query: z
          .string()
          .max(100)
          .optional()
          .describe(
            "資料の中で探す語句。指定すると window / page は無視し、出てくる箇所の一覧（最大 20 か所）を返す。" +
              "語句はそのまま探す（大文字・小文字と空白の違いは区別しない。言い換えや表記の揺れは拾わない）",
          ),
      },
      // 登録済みの URL 資料はネットワークから取り直して読む
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ sourceId, window, page, windowChars, query }) => {
      if (!vaultExists()) return vaultMissing();
      try {
        const body =
          query !== undefined
            ? await searchSourceText({ sourceId, windowChars, query })
            : await getSourceText({ sourceId, window, page, windowChars });
        // 断りの文（UNKNOWN_SOURCE: など）でなければ、読んだものとして全体グラフに渡す
        if (!/^[A-Z_]+: /.test(body)) ctx.activity?.push("read", sourceId);
        return textWithGuard(body);
      } catch (err) {
        return text(`EXTRACT_FAILED: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
  );

  // ── 素材の検索 ─────────────────────────────────────────────
  server.registerTool(
    "search_media",
    {
      title: "素材を探す",
      description:
        "Graphium の素材（画像・PDF・Word・Web ページ・AI との会話など）を、名前・画像から読み取った文字（OCR）・" +
        "Web ページの説明やドメイン・AI との会話の本文で探す。「あの図はどのファイルだったか」「このテーマの PDF はあるか」" +
        "「前にこれをどう決めたか」（type: conversation で会話だけに絞れる）のようなときに使う。" +
        "結果の id はそのまま get_source_text に渡せる。アーカイブした素材は出ない。",
      inputSchema: {
        query: z.string().max(MAX_ARG_QUERY).describe("検索語。自然文でも単語でもよい"),
        type: z.enum(MEDIA_TYPES).optional().describe("素材の種類で絞る"),
        limit: z.number().int().min(1).max(100).optional().describe("最大件数（既定 20）"),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ query, type, limit }) => {
      if (!vaultExists()) return vaultMissing();
      const hits = searchMedia(query, { type, limit });
      if (hits.length === 0) return text(`「${query}」に一致する素材はありませんでした。`);
      const lines = hits.map(formatMediaHit);
      return textWithGuard(`${hits.length} 件見つかりました。\n\n${lines.join("\n\n")}`);
    },
  );

  // ── 点検（機械判定） ───────────────────────────────────────
  server.registerTool(
    "check_knowledge",
    {
      title: "ナレッジを点検",
      description:
        "ナレッジ層（トピック・知見・回答など）を機械で点検する。孤立したページ・空のページ・同名の重複・" +
        "資料の欠落・矛盾の印・自動アーカイブ候補を、id とタイトルつきで返す。" +
        "「ナレッジを整理したい」「重複しているトピックはあるか」のときの入口で、見つけた重複は merge_topics、" +
        "不要なページは archive_page で手入れできる。AI を使う判定（古さ・穴・意味的な重複）は含まない。",
      inputSchema: {},
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () => {
      if (!vaultExists()) return vaultMissing();
      try {
        return textWithGuard(checkKnowledge());
      } catch (err) {
        return text(`点検に失敗しました: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
  );

  // ── 出典照合の結果 ─────────────────────────────────────────
  server.registerTool(
    "list_source_check",
    {
      title: "出典照合の要確認を見る",
      description:
        "出典照合（ページの文が引いた資料に本当に書かれているかの判定）で「要確認」になっているページを返す。" +
        "出典と異なる（contradicted）ものを先に、出典に見当たらない（not-in-source）ものを次に並べ、" +
        "該当する文と出典の抜粋を添える。書き直しが必要なページを探すときに使う（直すのは revise_topic）。" +
        "照合そのものは Graphium で行う。",
      inputSchema: {},
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () => {
      if (!vaultExists()) return vaultMissing();
      try {
        return textWithGuard(listSourceCheck());
      } catch (err) {
        return text(`一覧の取得に失敗しました: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
  );

  // ── まだチェックしていない項目 ─────────────────────────────
  server.registerTool(
    "list_todos",
    {
      title: "まだチェックしていない項目を見る",
      description:
        "ノートの中のチェックリストで、まだチェックの付いていない項目をノート横断で返す（索引から読む。ノート本体は開かない）。" +
        "ノートは更新の新しい順、項目はノートの中の順。各項目に noteId と blockId を添え、本文にリンクがあればその URL も返す" +
        "（外部のタスク管理ツールの項目と突き合わせる鍵に使える）。" +
        "Graphium は期限・優先度・担当を持たないので、並べ替えや期限の解釈はこの会話で行う。" +
        "チェックを付ける・項目を足すツールは無い（記録はユーザーがノートで行う）。" +
        "「今やることある？」「このフォルダのやり残しは？」に使う。",
      inputSchema: {
        folder: z.string().max(MAX_ARG_NAME).optional().describe("このフォルダ（と子フォルダ）のノートだけに絞る"),
        noteId: z.string().max(MAX_ARG_NAME).optional().describe("このノートだけに絞る"),
        includeDone: z.boolean().optional().describe("チェック済みの項目も含める（既定 false）"),
        limit: z.number().int().positive().optional().describe(`返す項目数の上限（既定 ${DEFAULT_LIMIT}）`),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ folder, noteId, includeDone, limit }) => {
      if (!vaultExists()) return vaultMissing();
      try {
        return textWithGuard(listTodos({ folder, noteId, includeDone, limit }));
      } catch (err) {
        return text(`一覧の取得に失敗しました: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
  );
}
