// スラッシュメニューに出す項目の一覧（メインエディタと SidePeek の共通の出どころ）
//
// SidePeek はメインエディタの並行実装で、以前は項目の一覧をそれぞれに書いていた。
// そのためメイン側にだけ足された項目がピークに出ない漏れが起きた（チャートを
// ピークで作れなかった）。一覧はここ 1 か所にまとめ、新しい項目は次のどちらかに足す:
//
//   - getCommonSlashMenuItems: どのエディタでも動く項目。挿入するだけのものか、
//     受け口（ピッカー・表の登録先等）を「押されたエディタ」をキーに引くもの
//     （setMediaPickerCallback / setChartAssetSourceCallback /
//     setTemplatePickerCallback などの WeakMap 登録）。メインにも SidePeek にも出る
//   - getMainEditorOnlySlashMenuItems: メインエディタに固定の受け口で動く項目（いまは無い）。
//     モジュール変数 1 つに note-app が登録したコールバックを呼ぶ項目は、SidePeek に
//     出すと、ピークで押した結果がメイン側のノート（表の注釈）に書き込まれる。
//     ピークでも使うなら、受け口をエディタ単位の登録に直してから common へ移す
//     （テンプレート・音声はこの手順で移した）
//
// 「新しいノート」はどちらのエディタにも出すが、リンクの記録先（linkStore・noteLinks）が
// エディタごとに違うので、この一覧には置けない。組み立ては block-link/new-note-slash-item.ts
// の buildNewNoteSlashItem に一本化してあり、メインと SidePeek がそれぞれの記録先を渡して
// 作り、一覧の先頭に足している（変数名は newNoteSlashItem）。

import type { SlashMenuItem } from "../base/slash-menu-types";
import type { SlashMenuFront } from "../base/slash-menu-merge";
import type { Dictionary } from "@blocknote/core";
import { t } from "../i18n";
import { isTauri } from "../lib/platform";
import { getViewerTarget } from "../lib/viewer-window";
import { getMediaSlashMenuItems } from "../features/asset-browser/slash-menu-items";
import { getMemoSlashMenuItem } from "../features/mobile-capture/slash-menu-item";
import { getCiteSlashMenuItems, type CitePickerKind } from "../features/cite-picker/slash-menu-items";
import { inlineMathSlashItem } from "../features/inline-math/spec";
import { getTemplateSlashMenuItem } from "../features/template/slash-menu-item";
import { bookmarkSlashItem } from "./bookmark";
import { calloutSlashItem } from "./callout";
import { stepSlashItem } from "./step";
import { columnsSlashItem } from "./multi-column";
import { mathSlashItem } from "./math";
import { calcSlashItem } from "./calc";
import { chartSlashItem } from "./chart";
import { sharedCitationSlashItem } from "./shared-citation";
import { meetingTranscriptSlashItem } from "./meeting-transcript";
import { mcpAppSlashItem } from "./mcp-app";
import { diagramSlashItem } from "./diagram";
import { htmlPreviewSlashItem } from "./html-preview";
import { pythonSlashItem } from "./python";
import { inkSlashItem } from "../features/ink/slash-item";

/**
 * どのエディタでも動く項目。
 * includeCite: ノート・wiki の引用はピッカーがノート一覧を要るので、
 * 一覧を持たない画面（ノート一覧を渡されていない SidePeek）では出さない。
 * citeKinds: 出す引用の種類（省略時は両方）。AI 未登録で引用先の無い種類は呼び出し側が外す
 * （citeKindsToShow）
 */
export function getCommonSlashMenuItems(options: {
  includeCite: boolean;
  citeKinds?: readonly CitePickerKind[];
}): SlashMenuItem[] {
  return [
    ...getMediaSlashMenuItems(),
    // 手書き（書く画面を開き、書いたものを画像として入れる）。メディアの並びの最後に置く
    inkSlashItem,
    bookmarkSlashItem,
    // ブックマークの後ろに置く（メインでの並びを変えないため）
    getTemplateSlashMenuItem(),
    calloutSlashItem,
    stepSlashItem,
    columnsSlashItem,
    mathSlashItem,
    inlineMathSlashItem,
    calcSlashItem,
    getMemoSlashMenuItem(),
    chartSlashItem,
    diagramSlashItem,
    htmlPreviewSlashItem,
    pythonSlashItem,
    // 外のサーバーの道具の画面（server が空のブロックを置く。設定はブロックの上）
    mcpAppSlashItem,
    ...(options.includeCite ? getCiteSlashMenuItems(options.citeKinds) : []),
    // 共有ライブラリはデスクトップ版だけの機能
    ...(isTauri() ? [sharedCitationSlashItem] : []),
    // 音声（/音声）: 押されたエディタに準備中のブロックを置くだけ。録音はブロックの
    // 「録音を始める」から始まり、書き込みはブロックが描かれたエディタで反映されるので、
    // SidePeek でも動く。録音はデスクトップ版だけ
    // 録音の命令はメインの画面からしか受け付けないので、別ウィンドウには出さない
    ...(isTauri() && !getViewerTarget() ? [meetingTranscriptSlashItem] : []),
  ];
}

/** メインエディタに固定の受け口で動く項目（SidePeek には出さない。理由は冒頭）。いまは無い */
export function getMainEditorOnlySlashMenuItems(): SlashMenuItem[] {
  return [];
}

/**
 * メニューを開いてすぐ見える所に出す項目。見出しの次のまとまり（基本ブロック）の先頭へ、
 * この順で並べる。ノートで多い表・画像が下のほうに埋もれないようにするためで、項目の数は変えない
 */
export function getSlashMenuFront(dict: Dictionary["slash_menu"]): SlashMenuFront {
  return {
    keys: ["table", "image", "bullet_list", "numbered_list", "math"],
    group: dict.paragraph.group ?? "",
  };
}

/**
 * スラッシュメニューのグループの並び（先頭から）。エディタは既定の項目と追加の項目を
 * グループ単位にまとめるとき、ここに挙げた順に並べる（base/slash-menu-merge）。
 *
 * BlockNote 既定の並び（見出し → 基本ブロック → 高度なブロック → メディア → サブ見出し →
 * その他）は崩さず、アプリ固有のグループ（ノート・既存の知見）をメディアの後ろに差し込む。
 * 高度なブロックとメディアは既定の項目（テーブル・ファイル）と独自の項目が同じグループ名を
 * 持ち（slash.advancedGroup = 既定辞書の table.group、asset.slashGroup = file.group）、
 * ひとつの見出しの下に並ぶ。グループ名は言語で変わるので、既定の辞書と t() から都度引く
 */
export function getSlashMenuGroupOrder(dict: Dictionary["slash_menu"]): string[] {
  return [
    dict.heading.group,
    dict.paragraph.group,
    dict.table.group,
    dict.file.group,
    t("slashMenu.newNote.group"),
    t("cite.slashGroup"),
    dict.heading_4.group,
    dict.emoji.group,
  ];
}
