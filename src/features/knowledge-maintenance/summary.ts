// 操作を 1 行の文にするための i18n キーと引数（翻訳は後続スライスが足す）

import type { MaintenanceOperation } from "./types";
import { ownTable } from "../../lib/own-table";

/** i18n キー名（ja / en の両方に足すこと） */
export const MAINTENANCE_OP_I18N_KEYS = ownTable({
  merge_topics: "maintenance.op.merge_topics",
  merge_atoms: "maintenance.op.merge_atoms",
  regenerate: "maintenance.op.regenerate",
  reconcile: "maintenance.op.reconcile",
  revise: "maintenance.op.revise",
  archive_one: "maintenance.op.archive_one",
  archive_many: "maintenance.op.archive_many",
  restore_version: "maintenance.op.restore_version",
  mcp_generate: "maintenance.op.mcp_generate",
  mcp_generate_insights: "maintenance.op.mcp_generate_insights",
  mcp_generate_topics: "maintenance.op.mcp_generate_topics",
  undo: "maintenance.op.undo",
  undo_generic: "maintenance.op.undo_generic",
} as const);

export type MaintenanceOpI18nKey =
  (typeof MAINTENANCE_OP_I18N_KEYS)[keyof typeof MAINTENANCE_OP_I18N_KEYS];

export type OperationDescription = {
  key: MaintenanceOpI18nKey;
  params: Record<string, string | number>;
};

/**
 * 操作の 1 行の説明。params:
 * - merge_topics / merge_atoms: { title, count }（count = 吸収された数）
 * - regenerate / reconcile / revise / restore_version: { title }
 * - archive_one: { title } / archive_many: { count }
 * - mcp_generate / mcp_generate_insights / mcp_generate_topics: { count }（作った・書き足したページの数）
 * - undo: { title } / undo_generic: { count }（戻した対象の数）
 */
export function describeOperation(op: MaintenanceOperation): OperationDescription {
  // 読み込んだ記録が想定外の形でも例外にしない（配列でなければ空、文字列でなければ空文字）
  const list = <T>(v: T[] | undefined): T[] => (Array.isArray(v) ? v : []);
  const str = (v: unknown): string => (typeof v === "string" ? v : "");
  const title = str(op.subject?.title);
  const related = list(op.related).filter((r) => r && typeof r === "object");
  switch (op.kind) {
    case "merge_topics":
    case "merge_atoms":
      return {
        key: MAINTENANCE_OP_I18N_KEYS[op.kind],
        params: { title, count: related.filter((r) => r.role === "absorbed").length },
      };
    case "regenerate":
      return { key: MAINTENANCE_OP_I18N_KEYS.regenerate, params: { title } };
    case "reconcile":
      return { key: MAINTENANCE_OP_I18N_KEYS.reconcile, params: { title } };
    case "revise":
      return { key: MAINTENANCE_OP_I18N_KEYS.revise, params: { title } };
    case "restore_version":
      return { key: MAINTENANCE_OP_I18N_KEYS.restore_version, params: { title } };
    case "mcp_generate":
    case "mcp_generate_insights":
    case "mcp_generate_topics": {
      const ids = new Set<string>();
      for (const c of list(op.created)) if (c && typeof c.wikiId === "string") ids.add(c.wikiId);
      for (const p of list(op.pages)) if (p && typeof p.wikiId === "string") ids.add(p.wikiId);
      return { key: MAINTENANCE_OP_I18N_KEYS[op.kind], params: { count: ids.size } };
    }
    case "archive": {
      const archived = related.filter((r) => r.role === "archived");
      if (archived.length === 1) {
        return { key: MAINTENANCE_OP_I18N_KEYS.archive_one, params: { title: str(archived[0].title) } };
      }
      return {
        key: MAINTENANCE_OP_I18N_KEYS.archive_many,
        params: { count: archived.length || list(op.flags).length },
      };
    }
    case "undo":
      if (op.subject) return { key: MAINTENANCE_OP_I18N_KEYS.undo, params: { title } };
      return {
        key: MAINTENANCE_OP_I18N_KEYS.undo_generic,
        params: { count: list(op.pages).length + list(op.flags).length },
      };
    default:
      // 未知の kind（loadRun が除くが、念のため）。汎用の文にする
      return { key: MAINTENANCE_OP_I18N_KEYS.undo_generic, params: { count: 0 } };
  }
}
