// ノートの参考文献。本文の [1] を上付きの番号で見せ、末尾の一覧と突き合わせる。
// 番号に乗せると資料の題、押すと一覧の行へ移る。番号の無い一覧のノートは今までどおり。

import type { Meta, StoryObj } from "@storybook/react-vite";
import { SandboxEditor } from "../../base/editor";
import { LocaleProvider } from "../../i18n";
import { AiAssistantProvider } from "../ai-assistant";
import { BlockAlignmentProvider } from "../block-alignment/store";
import { LinkStoreProvider } from "../block-link/store";
import { LabelStoreProvider, ProvLabelsEnabledProvider } from "../context-label/store";
import { MediaInlineLabelProvider } from "../inline-label/media-store";
import { TableMetaStoreProvider } from "../table-meta/store";
import "../../app.css";

const text = (value: string, styles = {}) => ({ type: "text", text: value, styles });
const p = (...content: any[]) => ({ type: "paragraph", content: content.map((c) => (typeof c === "string" ? text(c) : c)) });
const h = (value: string) => ({ type: "heading", props: { level: 2 }, content: [text(value)] });

const NUMBERED = [
  h("What temperature to proof at"),
  p("Dough kept at 28 °C doubled in 60 minutes, and at 24 °C it took 95 minutes[1]. Above 32 °C the crust turned sour[2]."),
  p("Whole wheat needs more water, so the same time gives a flatter loaf[1][3]."),
  { type: "bulletListItem", content: [text("Next time: 28 °C, 60 minutes, 5% more water[3].")] },
  h("References"),
  p("[1] ", text("@Proofing log, November", { textColor: "blue" })),
  p("[2] ", { type: "link", href: "https://example.com/dough-temperature", content: [text("Dough temperature and flavor (web page)")] }),
  p("[3] Paper notebook, page 12"),
];
const UNNUMBERED = [
  p("The second item of the list is written as [2] in the code."),
  h("References"),
  { type: "bulletListItem", content: [text("@Proofing log, November", { textColor: "blue" })] },
];

function Demo({ blocks }: { blocks: any[] }) {
  return (
    <LocaleProvider>
    <ProvLabelsEnabledProvider enabled={false}>
    <LabelStoreProvider>
    <LinkStoreProvider>
    <TableMetaStoreProvider>
    <MediaInlineLabelProvider>
    <BlockAlignmentProvider>
    <AiAssistantProvider>
      <div className="mx-auto max-w-[760px] bg-background py-4" data-test="note-references">
        <SandboxEditor initialContent={blocks} />
      </div>
    </AiAssistantProvider>
    </BlockAlignmentProvider>
    </MediaInlineLabelProvider>
    </TableMetaStoreProvider>
    </LinkStoreProvider>
    </LabelStoreProvider>
    </ProvLabelsEnabledProvider>
    </LocaleProvider>
  );
}

const meta: Meta<typeof Demo> = { title: "Features/NoteReferences", component: Demo, parameters: { layout: "fullscreen" } };
export default meta;
export const Numbered: StoryObj<typeof Demo> = { args: { blocks: NUMBERED } };
export const WithoutNumbers: StoryObj<typeof Demo> = { args: { blocks: UNNUMBERED } };
