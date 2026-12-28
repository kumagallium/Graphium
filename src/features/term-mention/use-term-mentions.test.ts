// @vitest-environment jsdom
// 画面に付いたエディタで、設定に従って印が出る・本文の変化に追従する
import { BlockNoteEditor } from "@blocknote/core";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { GraphiumIndex } from "../navigation/index-file";
import { loadSettings, saveSettings } from "../settings/store";
import { termMentionExtension } from "./term-mention-plugin";
import { useTermMentions } from "./use-term-mentions";

const index = {
  notes: [
    { noteId: "sour", title: "サワー種", source: "ai", wikiKind: "topic" },
    { noteId: "poolish", title: "Poolish", source: "ai", wikiKind: "topic", archivedAt: "2026-01-01" },
    { noteId: "autolyse", title: "オートリーズ", source: "human" },
  ],
} as unknown as GraphiumIndex;

const setEnabled = (on: boolean) => {
  const s = loadSettings();
  saveSettings({ ...s, features: { ...s.features, termMentions: on } });
};

afterEach(() => {
  cleanup();
  localStorage.clear();
  document.body.innerHTML = "";
});

describe("useTermMentions", () => {
  it("既定では出ず、オンにすると出て、本文の変化に追従し、オフで消える", async () => {
    const el = document.body.appendChild(document.createElement("div"));
    const editor = BlockNoteEditor.create({
      extensions: [termMentionExtension],
      initialContent: [{ type: "paragraph", content: "サワー種と Poolish とオートリーズ" }],
    });
    editor.mount(el);
    const marks = () => [...el.querySelectorAll(".gph-term-mention")].map((m) => m.textContent);

    renderHook(() =>
      useTermMentions({ editor, noteIndex: index, active: true, loadTopic: async () => null }),
    );
    expect(marks()).toEqual([]);

    act(() => setEnabled(true));
    await waitFor(() => expect(marks()).toEqual(["サワー種"]));

    act(() => {
      editor.replaceBlocks(editor.document, [{ type: "paragraph", content: "今朝のサワー種は元気" }]);
    });
    await waitFor(() => expect(marks()).toEqual(["サワー種"]));

    act(() => setEnabled(false));
    await waitFor(() => expect(marks()).toEqual([]));
  });
});
