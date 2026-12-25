// 添付サフィックスの組み立て/除去のラウンドトリップを固定する

import { describe, expect, it } from "vitest";
import {
  buildAttachmentSuffix,
  formatAttachmentTitle,
  stripAttachmentSuffix, chatSourceTitle, contentForModel, questionForModel } from "./attachment-suffix";

describe("attachment-suffix", () => {
  it("組み立て→除去で元の質問文に戻る（ラウンドトリップ）", () => {
    const question = "この実験の考察は妥当？";
    const content = question + buildAttachmentSuffix([
      { id: "n1", title: "実験ノートA" },
      { id: "w1", title: "考察まとめ", isWiki: true },
    ]);
    expect(content).toBe("この実験の考察は妥当？\n\n📎 実験ノートA, 🤖 考察まとめ");
    expect(stripAttachmentSuffix(content)).toBe(question);
  });

  it("複数行の質問文でも末尾のサフィックスだけを除去する", () => {
    const question = "前提:\n- A\n- B\n\nこれで正しい？";
    const content = question + buildAttachmentSuffix([{ id: "n1", title: "メモ" }]);
    expect(stripAttachmentSuffix(content)).toBe(question);
  });

  it("サフィックスが無い content はそのまま返す", () => {
    expect(stripAttachmentSuffix("普通の質問")).toBe("普通の質問");
  });

  it("本文途中の 📎 行は除去しない（末尾のみ）", () => {
    const content = "📎 という記号について\n\n📎 メモ";
    expect(stripAttachmentSuffix(content)).toBe("📎 という記号について");
  });

  it("Wiki 添付は 🤖 プレフィックス付きでフォーマットされる", () => {
    expect(formatAttachmentTitle({ id: "w", title: "T", isWiki: true })).toBe("🤖 T");
    expect(formatAttachmentTitle({ id: "n", title: "T" })).toBe("T");
  });
});

describe("contentForModel", () => {
  const attachments = [{ id: "a", title: "残す" }, { id: "x", title: "SECRET" }];
  const content = `質問${buildAttachmentSuffix(attachments)}`;

  it("外れた添付の題を履歴から落とす", () => {
    expect(contentForModel({ content, attachments }, (id) => id === "x")).toBe("質問\n\n📎 残す");
    expect(contentForModel({ content, attachments }, () => true)).toBe("質問");
  });

  it("外れた添付が無ければそのまま", () => {
    expect(contentForModel({ content, attachments }, () => false)).toBe(content);
  });
});

describe("chatSourceTitle", () => {
  it("最初の発言の先頭 30 字。発言が無ければ Chat", () => {
    expect(chatSourceTitle([{ content: "あ".repeat(40) }, { content: "次" }])).toBe("あ".repeat(30));
    expect(chatSourceTitle([])).toBe("Chat");
  });

  it("contentForModel を通した発言から作れば、外れた添付の題は入らない", () => {
    const attachments = [{ id: "x", title: "SECRET" }];
    const message = { content: `質問${buildAttachmentSuffix(attachments)}`, attachments };
    expect(chatSourceTitle([message])).toContain("SECRET");
    expect(chatSourceTitle([{ content: contentForModel(message, () => true) }])).toBe("質問");
  });
});

describe("questionForModel", () => {
  const attachments = [{ id: "ex", title: "外した資料" }, { id: "ok", title: "資料" }];
  const content = "どうなる？" + buildAttachmentSuffix(attachments);
  const messages = [{ role: "user" as const, content, attachments }];

  it("「参照しない」になった添付の題を質問から落とす", () => {
    expect(questionForModel(content, messages, (id) => id === "ex")).toBe("どうなる？\n\n📎 資料");
  });

  it("外れた添付が無ければそのまま返す", () => {
    expect(questionForModel(content, messages, () => false)).toBe(content);
    expect(questionForModel("別の質問", messages, () => true)).toBe("別の質問");
  });
});
