// 同梱のスキルの本文を、同梱の既定で置き換えるときの「書く文書」を組み立てる（純関数）
//
// 置き換える経路は 3 つ（呼ぶのは hooks/use-file-manager.ts）:
//   - 既定に戻す（Reset to default）
//   - Knowledge Schema の言語の切り替え
//   - 起動時、未編集の同梱スキルを新しい既定へ（自動更新）
//
// どれも、先頭ページを既定の本文で作り直す。作り直すのは、このアプリが知っている欄だけで、
// 置き換える前のファイルが持っていた「このアプリが知らないもの」は残す:
//   - 文書の直下・先頭ページの直下・skillMeta の直下の、知らない欄
//   - 2 ページ目以降（残すときは、先頭ページの ID も置き換える前のまま保つ）
//   - この版より新しい版の番号
// 新しい版のアプリや、ほかの道具が足したもの。消してよいかを、この版は判断できない
// （lib/document-unknown-fields.ts）。知っている欄の扱いは、関数ごとに書いたとおりで、
// これまでと変わらない。
//
// 版の番号は、置き換える前の文書より下げない。残した 2 ページ目以降は、置き換える前の版の形を
// している。番号を下げると、次に読み込むときに、そのページへ移行がもう一度かかる。
// 既定の本文（buildSystemSkillDocument が作る文書）は、移行をかけても変わらない形なので、
// どの番号を付けても同じに読める（system-skill-replace.test.ts で固定）。

import type { GraphiumDocument } from "../../lib/document-types";
import { carryUnknownFields, carryUnknownSkillMetaFields } from "../../lib/document-unknown-fields";
import { buildSyncedSystemSkillMeta } from "./skill-service";
import type { SkillMeta } from "../../lib/document-types";
import type { SystemSkillDefinition } from "./system-skills";

/**
 * 利用者が付けた用途（purposes）を、置き換え後の skillMeta へ引き継ぐ。
 * 旧い版が読む availableForIngest も、用途と食い違わないよう previous の値を持ち越す。
 * previous に purposes が無ければ何もしない（昔のスキルは、今までどおり）。
 */
function carryPurposes(next: SkillMeta, previous: SkillMeta | undefined): SkillMeta {
  if (!previous?.purposes) return next;
  return { ...next, purposes: previous.purposes, availableForIngest: previous.availableForIngest };
}

/**
 * 既定に戻す。
 *
 * 中身は既定へ完全に戻す（fresh は buildSystemSkillDocument の結果）。置き換える前の文書からは、
 * 作成日時と編集の来歴（documentProvenance）を引き継ぎ、履歴の鎖を切らない。
 * 知っている欄のうち、この 2 つと skillMeta.createdAt・skillMeta.purposes（利用者が付けた用途）のほかは、既定の値になる。
 *
 * previous が無い（読めなかった）ときは、fresh をそのまま返す。
 */
export function buildResetSystemSkillDocument(
  fresh: GraphiumDocument,
  previous: GraphiumDocument | null | undefined,
): GraphiumDocument {
  if (!previous) return fresh;
  const freshMeta = fresh.skillMeta!;
  const built: GraphiumDocument = {
    ...fresh,
    createdAt: previous.createdAt,
    documentProvenance: previous.documentProvenance,
    skillMeta: carryUnknownSkillMetaFields(
      carryPurposes({ ...freshMeta, createdAt: previous.skillMeta?.createdAt ?? freshMeta.createdAt }, previous.skillMeta),
      previous.skillMeta,
    ),
  };
  return carryUnknownFields(built, previous);
}

/**
 * Knowledge Schema の言語の切り替え。
 *
 * 題・先頭ページ・skillMeta を、切り替え先の言語の既定（fresh）にする。文書の直下のほかの欄
 * （来歴・作成日時など）は、置き換える前の文書のまま。skillMeta は、作成日時だけを引き継ぐ。
 */
export function buildLanguageSwitchedSystemSkillDocument(
  fresh: GraphiumDocument,
  previous: GraphiumDocument,
): GraphiumDocument {
  const previousMeta = previous.skillMeta;
  const built: GraphiumDocument = {
    ...previous,
    title: fresh.title,
    pages: fresh.pages,
    modifiedAt: fresh.modifiedAt,
    skillMeta: carryUnknownSkillMetaFields(
      carryPurposes({ ...fresh.skillMeta!, ...(previousMeta ? { createdAt: previousMeta.createdAt } : {}) }, previousMeta),
      previousMeta,
    ),
  };
  return carryUnknownFields(built, previous);
}

/**
 * 起動時の自動更新（未編集の同梱スキルを、新しい既定の本文へ）。
 *
 * 先頭ページの本文だけを新しい既定（fresh）に差し替える。題・説明・取り込みの設定・作成日時・
 * 来歴は、利用者の状態のまま（skillMeta は、版・既定のハッシュ・言語だけを新しい既定に合わせる）。
 */
export function buildAutoUpdatedSystemSkillDocument(
  fresh: GraphiumDocument,
  current: GraphiumDocument,
  def: SystemSkillDefinition,
  modifiedAt: string,
): GraphiumDocument {
  const built: GraphiumDocument = {
    ...current,
    pages: [{ ...fresh.pages[0], id: current.pages[0]?.id ?? fresh.pages[0].id, title: current.title }],
    skillMeta: buildSyncedSystemSkillMeta(current.skillMeta!, def, fresh.skillMeta!.defaultPromptHash!),
    modifiedAt,
  };
  return carryUnknownFields(built, current);
}
