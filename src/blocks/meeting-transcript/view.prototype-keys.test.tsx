// @vitest-environment jsdom
// 保存された fileId・recordingId が原型の名前（"constructor"・"__proto__" など）のブロックでも、表示で落ちない。
// 録音の状態は fileId で表を引く。素の添字で引くと関数や原型そのものが返り、発言の一覧として回して落ちていた
// （ブロックの表示で落ちると、画面全体がエラー画面になる）

import { Component, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";

import { syncLocale } from "../../i18n";
import { MeetingTranscriptView } from "./view";

class Catch extends Component<{ onError: (e: unknown) => void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(e: unknown) {
    this.props.onError(e);
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

const blockOf = (id: string) => ({
  id: "mt-1",
  type: "meetingTranscript",
  props: {
    recordingId: id, fileId: id, startedAt: "", durationMs: 0, collapsed: false, expanded: false, showAll: false,
    expandedBlockIds: "", summaryBlockIds: "", summaryHash: "", writtenBlockIds: "", maskSensitive: false,
  },
});

syncLocale("ja");
afterEach(cleanup);

describe("録音ブロック: fileId・recordingId が原型の名前", () => {
  for (const id of ["constructor", "__proto__", "toString", "valueOf", "hasOwnProperty"]) {
    it(`"${id}" でも表示で落ちない`, () => {
      const block = blockOf(id);
      const editor = { isEditable: true, document: [block], getBlock: () => block, updateBlock: vi.fn() };
      const errors: unknown[] = [];
      const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        const { container } = render(
          <Catch onError={(e) => errors.push(e)}>
            <MeetingTranscriptView block={block} editor={editor} />
          </Catch>,
        );
        expect(errors.map((e) => String((e as Error)?.message ?? e))).toEqual([]);
        expect(container.childElementCount).toBeGreaterThan(0);
      } finally {
        quiet.mockRestore();
      }
    });
  }
});
