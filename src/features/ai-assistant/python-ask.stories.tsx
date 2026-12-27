// Python ブロックの「AI に頼む」の札（送る前・中身を開いたところ・送ったあと）

import type { Meta, StoryObj } from "@storybook/react-vite";
import { LocaleProvider } from "@/i18n";
import { PythonAskChip, PythonAskSent } from "./python-ask";

const meta: Meta = { title: "AI/PythonAsk" };
export default meta;
type Story = StoryObj;

const full = "Python ブロックのコードを書いて（直して）ください。\n\n条件: Pyodide 314（Python 3.14）で動く 1 つのコード。\n\n今のコード:\nprint(1)\n\n頼み：";
const target = (hasCode: boolean) => ({
  blockId: "b1",
  hasCode,
  read: () => ({ codeLines: hasCode ? 12 : 0, tables: hasCode ? [{ name: "発酵の記録", columns: ["時間", "高さ"] }] : [], full }),
  onRemove: () => {},
});

export const Fix: Story = { render: () => <LocaleProvider><div style={{ width: 360 }}><PythonAskChip target={target(true)} /></div></LocaleProvider> };
export const Write: Story = { render: () => <LocaleProvider><div style={{ width: 360 }}><PythonAskChip target={target(false)} /></div></LocaleProvider> };
export const Sent: Story = { render: () => <LocaleProvider><div style={{ width: 360 }}><PythonAskSent context={full} /></div></LocaleProvider> };
