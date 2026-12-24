// 計算ブロックの定義の棚の保存（appData のキー `calc-definitions`）。読み書きの決まりは lib/app-data-shelf.ts。
// 置き換えると addedAt は今の時刻になる。

import { createAppDataShelf, type AppDataShelfProvider, type AppDataShelfStatus } from "../../lib/app-data-shelf";
import { normalizeDefinition, parseCalcDefinition, type CalcDefinition, type CalcDefinitionDraft } from "./shelf";

export const CALC_DEFINITIONS_APP_DATA_KEY = "calc-definitions";
/** 棚に置ける定義の数の上限（appData を膨らませない） */
export const CALC_DEFINITIONS_LIMIT = 300;
/** 保存ファイルから読む項目数の上限（巨大なファイルを丸ごと parse しない） */
export const CALC_DEFINITIONS_READ_LIMIT = 2000;

export type CalcShelfProvider = AppDataShelfProvider;
export type CalcShelfStatus = AppDataShelfStatus;

const store = createAppDataShelf<CalcDefinition>({
  key: CALC_DEFINITIONS_APP_DATA_KEY,
  label: "定義の棚",
  limit: CALC_DEFINITIONS_LIMIT,
  readLimit: CALC_DEFINITIONS_READ_LIMIT,
  parse: parseCalcDefinition,
});

/** テスト・Storybook 用。null で既定（アクティブな保存先）に戻す */
export const __setCalcShelfProviderForTest = store.setProviderForTest;
/** 棚に置ける保存先か（棚の UI を出すかの判断に使う） */
export const calcShelfAvailable = store.available;
export const parseCalcShelfFile = store.parseFile;
/** 読み込み状態をまっさらに戻す（テスト・保存先の切り替え用） */
export const resetCalcShelfForTest = store.reset;
export const getCalcDefinitions = store.getEntries;
export const ensureCalcShelfLoaded = store.ensureLoaded;
export const reloadCalcShelf = store.reload;
/** 棚から定義を外す。無ければ何もせず true */
export const deleteCalcDefinition = store.remove;
/** 棚の定義の一覧（保存・削除で更新される） */
export const useCalcDefinitions = store.useEntries;
/** 棚の定義の一覧と読み込みの状態。読み込みは始めない（保存先が決まる前から出ている左ナビ・一覧の画面用） */
export const useCalcShelfSnapshot = store.useSnapshot;

/** 定義を棚に置く。置けない形・名前が合わないものは false */
export function saveCalcDefinition(def: CalcDefinitionDraft): Promise<boolean> {
  const placed = normalizeDefinition(def);
  return placed ? store.save({ ...placed, addedAt: new Date().toISOString() }) : Promise.resolve(false);
}
