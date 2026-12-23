import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { FileSidebar } from "../../components/FileSidebar";
import { TABS_COMPARISON_PROPS } from "../../components/FileSidebar.ia.stories";
import { useFormulaTex } from "./SavedFormulasScreen";
import { SavedFormulasView } from "./SavedFormulasView";
import type { CalcDefinition } from "./shelf";

const at = (d: number) => new Date(2026, 11, d, 10).toISOString();
const SAVED: CalcDefinition[] = [
  { kind: "line", name: "hydration", source: "hydration(water, flour) = water / flour * 100  # 加水率（%）", addedAt: at(23) },
  { kind: "line", name: "salt_ratio", source: "salt_ratio = 0.018  # 粉に対する塩の割合", addedAt: at(22) },
  { kind: "block", name: "焼き減り", source: "# 焼く前と後の重さから\nbefore = 850 g  # 焼く前\nafter = 730 g  # 焼いた後\nloss = (before - after) / before * 100  # 焼き減り（%）", addedAt: at(20) },
  { kind: "line", name: "R", source: "R = 8.314 J/(mol K)  # 気体定数", addedAt: at(12) },
];

function Demo({ initial }: { initial: CalcDefinition[] }) {
  const [defs, setDefs] = useState(initial);
  const texOf = useFormulaTex();
  return <SavedFormulasView definitions={defs} texOf={texOf} onBack={() => {}} onDelete={(n) => setDefs((d) => d.filter((x) => x.name !== n))} />;
}

const meta: Meta = { title: "Blocks/SavedFormulas", parameters: { layout: "fullscreen" } };
export default meta;
type Story = StoryObj;

export const List: Story = { name: "一覧", render: () => <div style={{ height: 520 }}><Demo initial={SAVED} /></div> };
export const Empty: Story = { name: "まだ無いとき", render: () => <div style={{ height: 320 }}><Demo initial={[]} /></div> };

/** 左ナビ（素材タブ）と並べた画面全体 */
export const FullScreen: Story = {
  name: "画面全体（素材タブ）",
  render: () => (
    <div className="flex" style={{ height: 760 }}>
      <div className="flex shrink-0 border-r border-sidebar-border" style={{ width: 256 }}>
        <FileSidebar
          {...TABS_COMPARISON_PROPS}
          layout="tabs"
          defaultTab="materials"
          activeAssetType={null}
          onShowSavedFormulas={() => {}}
          savedFormulasActive
          savedFormulaCount={SAVED.length}
          onShowCustomBlockShelf={() => {}}
          customBlockCount={3}
        />
      </div>
      <div className="min-w-0 flex-1"><Demo initial={SAVED} /></div>
    </div>
  ),
};
