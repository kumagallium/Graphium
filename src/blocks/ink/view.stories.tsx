// 手書きの欄（ink ブロック）のストーリー
// 空の欄と、書きかけが入った欄を、前後に本文がある形で確認する

import type { Meta, StoryObj } from "@storybook/react-vite";
import { SandboxEditor } from "../../base/editor";
import { serializeStrokes, type InkStroke } from "../../features/ink/ink-model";
import { inkBlock } from "./index";

const meta: Meta = {
  title: "Blocks/InkBlock",
  parameters: { layout: "padded" },
};
export default meta;

const para = (text: string) => ({ type: "paragraph", content: [{ type: "text", text, styles: {} }] });

const sample: InkStroke[] = [
  { color: "#1f2328", width: 2.2, points: [{ x: 40, y: 60, p: 0.4 }, { x: 120, y: 90, p: 0.7 }, { x: 220, y: 70, p: 0.5 }, { x: 320, y: 110, p: 0.6 }] },
  { color: "#c0392b", width: 4.5, points: [{ x: 60, y: 170, p: 0.5 }, { x: 180, y: 180, p: 0.8 }, { x: 300, y: 165, p: 0.5 }] },
];

const frame = (content: any[]) => (
  <div style={{ maxWidth: 800, border: "1px solid #e5e7eb", borderRadius: 12 }}>
    <SandboxEditor blocks={[inkBlock]} initialContent={content} />
  </div>
);

export const Empty: StoryObj = {
  name: "空の欄（前後に本文）",
  render: () =>
    frame([
      para("生地を 180 ℃ で 20 分焼く。"),
      { type: "ink", props: { strokes: "", height: 280 } },
      para("焼き色を見て、足りなければ 3 分ずつ足す。"),
    ]),
};

export const WithStrokes: StoryObj = {
  name: "書きかけの欄",
  render: () =>
    frame([
      para("生地を 180 ℃ で 20 分焼く。"),
      { type: "ink", props: { strokes: serializeStrokes(sample), height: 280 } },
      para("焼き色を見て、足りなければ 3 分ずつ足す。"),
    ]),
};
