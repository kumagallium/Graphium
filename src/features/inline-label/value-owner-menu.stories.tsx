// 値の付き先の見せ方。印の付き先は実物の決まり（decideValueOwner）で決めている。

import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import "../../app.css";
import { INLINE_LABEL_COLORS } from "./colors";
import { PARENT_ACTIVITY_MARKER } from "./attribute-binding";
import { decideValueOwner, type OwnerSegment } from "./value-owner";
import { ValueOwnerMenu } from "./value-owner-menu";

const LABELS = {
  title: "付き先",
  condition: "条件（物に付けない）",
  conditionShort: "条件",
  more: "ほかのステップから選ぶ…",
};

const mark = (label: OwnerSegment["label"], text: string): OwnerSegment => ({ label, text, entityId: text });
const MIX: OwnerSegment[] = [
  mark("material", "TiO2"), { text: " を " }, mark("attribute", "5 g"), { text: " と " },
  mark("material", "BaCO3"), { text: " を " }, mark("attribute", "12 g"), { text: "、" },
  mark("tool", "乳鉢"), { text: "で " }, mark("attribute", "30 分"), { text: " 混ぜて" },
];
const FIRE: OwnerSegment[] = [
  mark("tool", "電気炉"), { text: "に入れ " }, mark("attribute", "900 ℃"), { text: " で " },
  mark("attribute", "12 時間"), { text: "、" }, mark("output", "焼成体"), { text: " を得た" },
];

function Demo({ segments, initial }: { segments: OwnerSegment[]; initial: number }) {
  const [active, setActive] = useState(initial);
  const [owners, setOwners] = useState<Record<number, string>>(() =>
    Object.fromEntries(segments.flatMap((s, i) => (s.label === "attribute" ? [[i, decideValueOwner(segments, i)]] : []))),
  );
  const things = segments.filter((s) => s.label && s.label !== "attribute");
  const valuesOf = (owner: string) => segments.filter((_, i) => owners[i] === owner).map((s) => s.text).join("　");
  return (
    <div style={{ width: 460, padding: 24, fontSize: 16 }}>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 24, fontSize: 14, marginBottom: 48 }}>
        <div>
          <b>物</b>
          {things.map((s) => (
            <div key={s.entityId} style={{ marginTop: 6 }}>
              <span style={{ color: INLINE_LABEL_COLORS[s.label!].border }}>●</span> {s.text}
              <div style={{ paddingLeft: 18, minHeight: 20 }}>{valuesOf(s.entityId!)}</div>
            </div>
          ))}
        </div>
        <div>
          <b>条件</b>
          <div style={{ marginTop: 6 }}>{valuesOf(PARENT_ACTIVITY_MARKER)}</div>
        </div>
      </div>
      <div>
        {segments.map((s, i) => {
          if (!s.label) return <span key={i}>{s.text}</span>;
          const colors = INLINE_LABEL_COLORS[s.label];
          const lit = i === active || s.entityId === owners[active];
          return (
            <span key={i} style={{ position: "relative" }}>
              {i === active && (
                <span style={{ position: "absolute", bottom: "calc(100% + 6px)", left: 0, fontSize: 12 }}>
                  <ValueOwnerMenu
                    owner={owners[i]}
                    options={things.map((x) => ({ entityId: x.entityId!, text: x.text, label: x.label! }))}
                    labels={LABELS}
                    onSelect={(next) => setOwners((prev) => ({ ...prev, [i]: next }))}
                    onMore={() => {}}
                  />
                </span>
              )}
              <span
                onClick={() => s.label === "attribute" && setActive(i)}
                style={{
                  background: colors.bg,
                  borderBottom: `1px solid ${colors.border}`,
                  borderRadius: 2,
                  padding: "0 0.1em",
                  cursor: s.label === "attribute" ? "text" : undefined,
                  boxShadow: lit ? `0 0 0 2px ${colors.border}` : undefined,
                }}
              >
                {s.text}
              </span>
            </span>
          );
        })}
      </div>
    </div>
  );
}

const meta: Meta<typeof Demo> = { title: "InlineLabel/値の付き先", component: Demo };
export default meta;
type Story = StoryObj<typeof Demo>;

export const 量は原料に: Story = { args: { segments: MIX, initial: 6 } };
export const 時間は条件に: Story = { args: { segments: FIRE, initial: 4 } };
