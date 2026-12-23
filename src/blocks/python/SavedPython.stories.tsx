import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { FileSidebar } from "../../components/FileSidebar";
import { TABS_COMPARISON_PROPS } from "../../components/FileSidebar.ia.stories";
import type { SavedPythonCode } from "./saved-code";
import { SavedCodePanel } from "./saved-code-panel";
import { SavedPythonView } from "./SavedPythonView";

const at = (d: number) => new Date(2026, 11, d, 10).toISOString();
const SAVED: SavedPythonCode[] = [
  { name: "平均とばらつき", note: "表の 1 列から平均と標準偏差を出す", code: 'import numpy as np\n\nheights = np.array(tables["生地"]["高さ"])\nprint(heights.mean(), heights.std(ddof=1))', addedAt: at(22) },
  { name: "発酵曲線の図", note: "", code: "import matplotlib.pyplot as plt\n\nhours = [0, 1, 2, 3]\nrise = [4.1, 5.6, 7.9, 9.2]\nplt.plot(hours, rise, marker=\"o\")\nplt.xlabel(\"Hours\")\nplt.ylabel(\"Height (cm)\")", addedAt: at(18) },
];

function Demo({ initial }: { initial: SavedPythonCode[] }) {
  const [saved, setSaved] = useState(initial);
  return <SavedPythonView saved={saved} onBack={() => {}} onDelete={(n) => setSaved((c) => c.filter((x) => x.name !== n))} />;
}

function PanelDemo({ initial, code }: { initial: SavedPythonCode[]; code: string }) {
  const [saved, setSaved] = useState(initial);
  return (
    <div style={{ width: 380, border: "1px solid var(--color-border)", borderRadius: 6, background: "var(--color-card)" }}>
      <SavedCodePanel
        saved={saved}
        status="ready"
        code={code}
        onInsert={() => {}}
        onSave={async (d) => { setSaved((c) => [{ ...d, addedAt: at(23) }, ...c.filter((x) => x.name !== d.name)]); return true; }}
        onDelete={async (n) => { setSaved((c) => c.filter((x) => x.name !== n)); return true; }}
      />
    </div>
  );
}

const meta: Meta = { title: "Blocks/SavedPython", parameters: { layout: "fullscreen" } };
export default meta;
type Story = StoryObj;

export const List: Story = { name: "一覧", render: () => <div style={{ height: 520 }}><Demo initial={SAVED} /></div> };
export const Empty: Story = { name: "まだ無いとき", render: () => <div style={{ height: 320 }}><Demo initial={[]} /></div> };
export const Panel: Story = { name: "ブロックのパネル", render: () => <div style={{ padding: 24 }}><PanelDemo initial={SAVED} code="print(1)" /></div> };
export const PanelEmpty: Story = { name: "ブロックのパネル（まだ無いとき）", render: () => <div style={{ padding: 24 }}><PanelDemo initial={[]} code="print(1)" /></div> };

/** 左ナビ（素材タブ）と並べた画面全体 */
export const FullScreen: Story = {
  name: "画面全体（素材タブ）",
  render: () => (
    <div className="flex" style={{ height: 760 }}>
      <div className="flex shrink-0 border-r border-sidebar-border" style={{ width: 256 }}>
        <FileSidebar {...TABS_COMPARISON_PROPS} layout="tabs" defaultTab="materials" activeAssetType={null} savedPythonActive savedPythonCount={SAVED.length} />
      </div>
      <div className="min-w-0 flex-1"><Demo initial={SAVED} /></div>
    </div>
  ),
};
