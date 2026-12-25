// 添付ノートの表示サフィックス（"\n\n📎 タイトル, ..."）の組み立てと除去。
// user メッセージの content には表示用にこのサフィックスを付けて保存し、
// 編集&再実行・回答の再生成では除去して生の質問文に戻す。
// 形式をここに一元化することで、組み立て側（note-app）と除去側（panel）の
// 正規表現ずれを防ぐ。

import type { ChatMessage } from "../../lib/document-types";

export type ChatAttachmentRef = NonNullable<ChatMessage["attachments"]>[number];

/** 添付 1 件の表示タイトル（Wiki は 🤖 プレフィックス付き） */
export function formatAttachmentTitle(a: ChatAttachmentRef): string {
  return a.isWiki ? `🤖 ${a.title}` : a.title;
}

/** content 末尾に付ける表示サフィックスを組み立てる */
export function buildAttachmentSuffix(attachments: ChatAttachmentRef[]): string {
  return `\n\n📎 ${attachments.map(formatAttachmentTitle).join(", ")}`;
}

/**
 * content 末尾の添付サフィックスを取り除いた生の質問文を返す。
 * 呼び出し側は message.attachments がある場合のみ使うこと
 * （添付参照の無い旧メッセージでは、ユーザーが本文に書いた 📎 行を
 * 誤って削らないよう content をそのまま使う）。
 */
export function stripAttachmentSuffix(content: string): string {
  return content.replace(/\n\n📎 [^\n]*$/, "");
}

/**
 * AI に送る履歴の本文。添付の表示サフィックスには題が入るので、
 * 後から「参照しない」になった添付の題を落とす（features/source-trust）
 */
export function contentForModel(
  message: Pick<ChatMessage, "content" | "attachments">,
  isExcluded: (id: string) => boolean,
): string {
  const attachments = message.attachments;
  if (!attachments?.some((a) => isExcluded(a.id))) return message.content;
  const kept = attachments.filter((a) => !isExcluded(a.id));
  return stripAttachmentSuffix(message.content) + (kept.length > 0 ? buildAttachmentSuffix(kept) : "");
}

/** 会話をナレッジ化するときの題（最初の発言の先頭）。AI に渡す題は、contentForModel を通した発言から作る */
export function chatSourceTitle(messages: readonly Pick<ChatMessage, "content">[]): string {
  return messages[0]?.content.slice(0, 30) ?? "Chat";
}

/**
 * 回答の保存・派生・計画に渡す質問文。受け取るのは本文だけなので、同じ本文の user メッセージを
 * 探して、「参照しない」になった添付の題を落とす。
 */
export function questionForModel(
  question: string,
  messages: readonly Pick<ChatMessage, "role" | "content" | "attachments">[],
  isExcluded: (id: string) => boolean,
): string {
  const source = messages.find(
    (m) => m.role === "user" && m.content === question && m.attachments?.some((a) => isExcluded(a.id)),
  );
  return source ? contentForModel(source, isExcluded) : question;
}
