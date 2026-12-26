// Python ブロックのストーリー（ふだんは結果だけ・「コードを開く」でコード）
// 実行はしない。残した結果を持つブロックの見え方と開閉を確かめる

import type { Meta, StoryObj } from "@storybook/react-vite";
import { SandboxEditor } from "../../base/editor";
import { AiAssistantProvider } from "../../features/ai-assistant/store";
import { LinkStoreProvider } from "../../features/block-link/store";
import { LabelStoreProvider } from "../../features/context-label/store";
import { stringifyPythonOutput, type PythonOutput } from "../../features/python-block/python";
import { LocaleProvider } from "../../i18n";
import { registerSharedBlobUrl } from "../../lib/storage/shared/blob-view-registry";
import { pythonBlock } from "./index";

const CODE = `import numpy as np
import matplotlib.pyplot as plt

hours = [0, 1, 2, 3, 4]
# 3 つのボウルの生地の高さ（cm）
bowls = np.array([[4.0, 5.1, 6.6, 8.2, 9.1],
                  [4.0, 5.4, 7.0, 8.7, 9.6],
                  [4.0, 5.0, 6.3, 7.9, 8.8]])
mean = bowls.mean(axis=0)

plt.plot(hours, mean, marker="o")`;

/** CODE の SHA-256。CODE を直したら計算し直す（違うと「コードが変わっています」が出る） */
const CODE_SHA256 = "33d368f7fdcfdd8ace54e0d5fa2074e87bbb3f9b61925c90a177e310efeef974";
const FIGURE_HASH = "f".repeat(64);
const FIGURE = `<svg xmlns="http://www.w3.org/2000/svg" width="500" height="260" viewBox="0 0 500 260"><rect width="500" height="260" fill="#fff"/><path d="M60 16H484V214H60Z" fill="none" stroke="#222"/><path d="M80 200L176 160L272 112L368 56L464 28" fill="none" stroke="#1f77b4" stroke-width="2"/><g fill="#1f77b4"><circle cx="80" cy="200" r="5"/><circle cx="176" cy="160" r="5"/><circle cx="272" cy="112" r="5"/><circle cx="368" cy="56" r="5"/><circle cx="464" cy="28" r="5"/></g><g font-family="sans-serif" font-size="13" text-anchor="middle"><text x="272" y="250">proofing time (h)</text><text x="20" y="115" transform="rotate(-90 20 115)">dough height (cm)</text></g></svg>`;

const output = (over: Partial<PythonOutput> = {}) =>
  stringifyPythonOutput({
    v: 1,
    ranAt: "2026-12-11T10:59:00.000Z",
    codeSha256: CODE_SHA256,
    runtime: "pyodide 314.0.8",
    packages: [{ name: "numpy", version: "2.4.6" }],
    imported: ["numpy"],
    stdout: "",
    stderr: "",
    repr: "",
    error: "",
    images: [],
    ...over,
  });
const figure = { images: [{ fileId: `shared-blob:sha256:${FIGURE_HASH}`, width: 500, height: 260 }] };
const para = (text: string) => ({ type: "paragraph", content: [{ type: "text", text, styles: {} }] });

function Frame({ props, editable = true, width = 720 }: { props: Record<string, unknown>; editable?: boolean; width?: number }) {
  registerSharedBlobUrl(`sha256:${FIGURE_HASH}`, `data:image/svg+xml;utf8,${encodeURIComponent(FIGURE)}`);
  return (
    <LocaleProvider>
      <AiAssistantProvider>
        <LabelStoreProvider>
          <LinkStoreProvider>
            <div style={{ maxWidth: width, border: "1px solid #e5e7eb", borderRadius: 12 }}>
              <SandboxEditor
                blocks={[pythonBlock]}
                editable={editable}
                initialContent={[para("発酵の時間と生地の高さを調べた。"), { type: "python", props: { code: CODE, ...props } }, para("3 時間を過ぎると伸びが鈍る。")]}
              />
            </div>
          </LinkStoreProvider>
        </LabelStoreProvider>
      </AiAssistantProvider>
    </LocaleProvider>
  );
}

const meta: Meta = { title: "Blocks/PythonBlock", parameters: { layout: "padded" } };
export default meta;

/** 図とキャプション。コードは閉じている */
export const FigureWithCaption: StoryObj = {
  name: "図とキャプション",
  render: () => <Frame props={{ output: output(figure), caption: "生地の高さの変化。3 つのボウルの平均" }} />,
};
/** キャプションがまだ無い（カーソルを乗せると「キャプションを書く」が出る） */
export const NoCaption: StoryObj = { name: "キャプションなし", render: () => <Frame props={{ output: output(figure) }} /> };
/** 実行のあとでコードが変わった（閉じていても注意が出る） */
export const Stale: StoryObj = {
  name: "コードが変わっている",
  render: () => <Frame props={{ output: output({ ...figure, codeSha256: "a".repeat(64) }), caption: "生地の高さの変化" }} />,
};
/** 文字だけの結果と警告 */
export const TextOnly: StoryObj = {
  name: "文字だけ・警告あり",
  render: () => <Frame props={{ output: output({ stdout: "mean height (cm): [4.  5.2 6.6 8.3 9.2]\n", stderr: "DeprecationWarning: …" }) }} />,
};
/** エラーで終わった結果は、コードを開いたまま */
export const EndedInError: StoryObj = { name: "エラー", render: () => <Frame props={{ output: output({ error: "ZeroDivisionError: division by zero" }) }} /> };
/** まだ動かしていない */
export const NotRunYet: StoryObj = { name: "実行前", render: () => <Frame props={{}} /> };
/** 読むだけの表示・狭い幅 */
export const ReadOnlyNarrow: StoryObj = {
  name: "読むだけ・狭い幅",
  render: () => <Frame editable={false} width={360} props={{ output: output(figure), caption: "生地の高さの変化。3 つのボウルの平均" }} />,
};
