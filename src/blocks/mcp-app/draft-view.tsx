// AI の下書きを出しているカスタムブロック（空のブロック・自作の HTML のブロックのどちらでも）
//
// 今の中身（タイル・今の版の画面）の代わりに、下書きの HTML を隔離枠で動かして見せる。
// 見出しは「AI の下書き」のラベルと「これにする」「やめる」だけ（取り出す・直す・入力を変える・結果を残すは出さない）。
// 確定するまでノートには何も書かない（画面の中で入力しても、onOutput は受けて捨てる）。
// 「これにする」: HTML を素材に保存して、ブロックの props を書く。空のブロックは props 一式、
// 自作の HTML のブロックは htmlFileId・tool・（条件つきで）htmlSha256 だけ（残してある入力と結果は消さない）。

import { useMemo, useRef, useState } from "react";
import { Check } from "lucide-react";
import { McpAppPanel } from "../../features/mcp-apps/McpAppPanel";
import { t, useLocaleSubscription } from "../../i18n";
import type { ChatAppPanel } from "../../lib/document-types";
import { getMcpAppUploadCallback } from "./callbacks";
import { clearMcpAppDraft, type CustomBlockDraft } from "./draft";
import { reportAiDraftAdopt } from "../../features/document-provenance/ai-draft-adopt";
import { formatShelfDate } from "../../features/custom-blocks/shelf";
import { parseHtmlBlockInput } from "../../features/custom-blocks/html-block";
import { buildHtmlCustomBlockProps, htmlCustomBlockPropsForMaterial, replacedHtmlProps, type HtmlCustomBlockProps } from "./html-keep";
import { CAPTION_KEEP_BUTTON, CAPTION_QUIET_BUTTON, CUSTOM_BLOCK_FRAME, CustomBlockCaption } from "./block-parts";

/** 下書きの中身が変わったら枠ごと作り直す印（長い HTML をそのまま key にしない軽いハッシュ） */
function draftKey(html: string): string {
  let h = 5381;
  for (let i = 0; i < html.length; i++) h = ((h * 33) ^ html.charCodeAt(i)) >>> 0;
  return `${html.length}:${h}`;
}

export function CustomBlockDraftView({
  editor,
  blockId,
  props,
  draft,
}: {
  editor: any;
  blockId: string;
  /** 今のブロックの props（空のブロックか、自作の HTML のブロックか） */
  props: Record<string, unknown>;
  draft: CustomBlockDraft;
}) {
  useLocaleSubscription();
  const [state, setState] = useState<"idle" | "busy" | "failed">("idle");
  // 新しい版の下書きは、そのブロックに残してある入力で動かす（今の版と同じ値で見比べられるように）。AI の下書きは空の入力
  const savedInput = typeof props.input === "string" ? props.input : undefined;
  const panel = useMemo<ChatAppPanel>(
    () => ({
      server: "",
      tool: draft.name,
      resourceUri: "",
      input: draft.kind === "version" ? (parseHtmlBlockInput(savedInput ?? "{}") ?? {}) : {},
    }),
    [draft.name, draft.kind, savedInput],
  );
  // 画面の中の入力は、確定するまでどこにも書かない
  const htmlSource = useMemo(() => ({ html: draft.html, onOutput: () => {} }), [draft.html]);

  // 保存できた props は覚えて使い回す（失敗後に押し直しても、同じ HTML を素材に何度も保存しない）
  const builtRef = useRef<{ html: string; props: HtmlCustomBlockProps } | null>(null);
  // ブロックが今もノートにあるか（読めない口しか無いエディタでは props を信じる）
  const currentBlock = (): { type: string; props?: Record<string, unknown> } | null => {
    if (typeof editor.getBlock !== "function") return { type: "mcpApp", props };
    return editor.getBlock(blockId) ?? null;
  };

  const onUse = async () => {
    if (state === "busy") return;
    setState("busy");
    try {
      // 素材を保存する前に、ブロックがあるかを確かめる（無いブロックのために素材だけ残さない）
      if (currentBlock()?.type !== "mcpApp") throw new Error("the block is gone");
      if (builtRef.current?.html !== draft.html) {
        if (draft.fileId) {
          // すでに素材にある HTML（棚の新しい版）は、再アップロードせずその素材の id を使う
          builtRef.current = { html: draft.html, props: await htmlCustomBlockPropsForMaterial(draft.html, draft.fileId, draft.fileName) };
        } else {
          const upload = getMcpAppUploadCallback(editor);
          if (!upload) throw new Error("no asset storage");
          builtRef.current = { html: draft.html, props: await buildHtmlCustomBlockProps(draft.html, upload) };
        }
      }
      const built = builtRef.current.props;
      // 保存を待つ間にブロックが消えた・別の物になったときは書かない
      const current = currentBlock();
      if (!current || current.type !== "mcpApp") throw new Error("the block is gone");
      const cur = (current.props ?? {}) as Record<string, unknown>;
      const next = cur.source === "html" ? replacedHtmlProps(cur, built) : built;
      editor.updateBlock(blockId, { type: "mcpApp", props: next });
      clearMcpAppDraft(editor, blockId, draft);
      // AI が書いた下書きを確定したら、来歴に「AI の下書きを確定」を 1 つ残す（棚の新しい版は AI の下書きではないので残さない）
      if (draft.kind === "ai") reportAiDraftAdopt(editor, { blockId, kind: "customBlock", model: draft.model, chatId: draft.chatId });
    } catch (err) {
      console.warn("AI の下書きをブロックにできませんでした:", err);
      setState("failed");
    }
  };

  return (
    <div className="w-full" contentEditable={false} data-test="customBlockDraft">
      <CustomBlockCaption kind="html" name={draft.name} label={draft.kind === "version" ? t("customBlock.draft.versionLabel", { date: formatShelfDate(draft.at) }) : t("customBlock.draft.label")}
        labelTone="primary"
      >
        {state === "failed" && <span role="alert">{t("customBlock.draft.useFailed")}</span>}
        <button
          type="button"
          onClick={() => void onUse()}
          disabled={state === "busy"}
          className={CAPTION_KEEP_BUTTON}
          data-test="customBlockDraftUse"
        >
          <Check size={10} strokeWidth={2} />
          {t("customBlock.draft.use")}
        </button>
        <button
          type="button"
          onClick={() => clearMcpAppDraft(editor, blockId)}
          disabled={state === "busy"}
          className={CAPTION_QUIET_BUTTON}
          data-test="customBlockDraftDiscard"
        >
          {t("customBlock.draft.discard")}
        </button>
      </CustomBlockCaption>
      <div className={CUSTOM_BLOCK_FRAME}>
        <McpAppPanel key={draftKey(draft.html)} panel={panel} htmlSource={htmlSource} fill />
      </div>
    </div>
  );
}
