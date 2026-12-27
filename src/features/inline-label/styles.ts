// ──────────────────────────────────────────────
// BlockNote インライン style としてのコアラベル
//
// Phase C (2026-04-29): block-level の material/tool/attribute/output ラベルを
// 廃止し、BlockNote のテキスト style として保存する。各 style の値は
// PROV Entity の同一性キー (entityId) を string で持つ。
//
// ProseMirror mark として永続化されるため、
//   - ブロック編集に追従（mark は自動で split/merge される）
//   - ノート JSON 内で blocks[].content[].styles に格納される
//   - ハイライトの from/to/text 等は BlockNote が管理する
//
// 1 つの mark = 1 ハイライト = 1 PROV Entity のリファレンス。
// 同 entityId を共有する複数 mark が同じ Entity を指すこともある（参照重複の集約）。
// ──────────────────────────────────────────────

import { createStyleSpec } from "@blocknote/core";
import { parseAttributeBinding } from "./attribute-binding";
import { TABLE_ROW_IDENTITY_STYLE } from "../../lib/table-row-identity";
import { INLINE_LABEL_COLORS as COLORS, type InlineLabelKind as InlineLabel } from "./colors";

const BASE_STYLE = "padding: 0 0.1em; border-radius: 2px;";

function buildSpec(label: InlineLabel) {
  const colors = COLORS[label];
  return createStyleSpec(
    {
      type: `inline${label[0].toUpperCase()}${label.slice(1)}`,
      propSchema: "string",
    },
    {
      render: (rawValue) => {
        const span = document.createElement("span");
        span.setAttribute("data-inline-label", label);
        if (typeof rawValue === "string" && rawValue) {
          // attribute は `entityId@parentEntityId` の複合キーを許可。それ以外は単体 entityId
          if (label === "attribute") {
            const { entityId, parentEntityId } = parseAttributeBinding(rawValue);
            if (entityId) span.setAttribute("data-entity-id", entityId);
            if (parentEntityId) {
              span.setAttribute("data-parent-entity-id", parentEntityId);
            }
          } else {
            span.setAttribute("data-entity-id", rawValue);
          }
        }
        span.style.cssText = [
          BASE_STYLE,
          `background-color: ${colors.bg};`,
          `border-bottom: 1px solid ${colors.border};`,
          // 付き先を示す枠（inline-anchor-controller）が、種類ごとの色を引くのに使う
          `--inline-label-border: ${colors.border};`,
        ].join(" ");
        return { dom: span, contentDOM: span };
      },
    },
  );
}

const inlineMaterialStyle = buildSpec("material");
const inlineToolStyle = buildSpec("tool");
const inlineAttributeStyle = buildSpec("attribute");
const inlineOutputStyle = buildSpec("output");
const tableRowIdentityStyle = createStyleSpec(
  { type: TABLE_ROW_IDENTITY_STYLE, propSchema: "string" },
  {
    render: (rawValue) => {
      // 行 identity は永続化専用の mark で、本文の見た目を変えない。
      // data 属性はオーバーレイ（外部参照の由来チップ）が行の DOM 位置を
      // 特定するために出す（inlineLabel の data-entity-id と同じパターン）。
      const span = document.createElement("span");
      span.style.display = "contents";
      if (typeof rawValue === "string" && rawValue) {
        span.setAttribute("data-row-identity", rawValue);
      }
      return { dom: span, contentDOM: span };
    },
  },
);

/**
 * BlockNoteSchema.create に渡す styleSpecs マップ。
 *   key = style 名（プロパティ名として content[].styles[key] = entityId に格納される）
 */
export const inlineLabelStyleSpecs = {
  inlineMaterial: inlineMaterialStyle,
  inlineTool: inlineToolStyle,
  inlineAttribute: inlineAttributeStyle,
  inlineOutput: inlineOutputStyle,
  tableRowIdentity: tableRowIdentityStyle,
} as const;

export const LABEL_TO_STYLE: Record<InlineLabel, keyof typeof inlineLabelStyleSpecs> = {
  material: "inlineMaterial",
  tool: "inlineTool",
  attribute: "inlineAttribute",
  output: "inlineOutput",
};

export type InlineLabelKey = keyof typeof LABEL_TO_STYLE;

/** ランダムな entityId を生成（テキスト inline 用） */
export function makeEntityId(label: InlineLabelKey): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `ent_${label}_${rand}`;
}
