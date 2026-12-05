// 新しい版の Graphium が保存したページを開いたときの帯（エディタの上に出す）。
//
// ページの版の番号（version）が、このアプリが知っている版より新しいときは、ページを読むだけで
// 開き、保存しない（データ構造の整理・「関所」）。この版で書き換えると、新しい版が足した
// 欄や形を、この版の形で上書きしてしまうおそれがあるため。
//
// 置き場所・高さは、スキルの帯（SkillBanner）・テンプレートの編集の帯（TemplateEditBanner）と
// そろえる。見た目は目立たない面（困っていない利用者を驚かせない）。
//
// 更新の操作は、デスクトップ版だけ「更新を確かめる」を出す（押すと、いつもの更新の知らせが出る）。
// Web 版は、配信しているサーバーの版が上がれば再読み込みで新しくなるので「再読み込み」を出す。

import { Lock, RefreshCw } from "lucide-react";
import { useT } from "../../i18n";

type Props = {
  /** 更新の操作。desktop＝更新を確かめる、web＝再読み込み */
  updateAction: "desktop" | "web";
  /** 更新の操作を押したとき */
  onUpdate: () => void;
  /** 更新を確かめている最中（ボタンを押せなくする） */
  checking?: boolean;
};

export function NewerVersionBanner({ updateAction, onUpdate, checking = false }: Props) {
  const t = useT();
  return (
    <div
      data-testid="newer-version-banner"
      role="status"
      className="flex items-center gap-2 px-3 py-1.5 border-b text-xs bg-muted/40 border-border"
    >
      <Lock size={12} className="shrink-0 text-muted-foreground" aria-hidden="true" />
      <span className="font-medium shrink-0 text-foreground">{t("noteVersionGate.badge")}</span>
      <span className="min-w-0 truncate text-muted-foreground" title={t("noteVersionGate.hint")}>
        {t("noteVersionGate.hint")}
      </span>
      <div className="flex-1" />
      <button
        type="button"
        onClick={onUpdate}
        disabled={checking}
        data-testid="newer-version-update"
        className="flex shrink-0 items-center gap-1 rounded border border-border bg-background px-2 py-1 font-medium text-foreground hover:bg-muted transition-colors disabled:opacity-50"
      >
        <RefreshCw size={11} className={checking ? "animate-spin" : undefined} aria-hidden="true" />
        <span>
          {updateAction === "desktop"
            ? checking
              ? t("noteVersionGate.checking")
              : t("noteVersionGate.checkUpdate")
            : t("noteVersionGate.reload")}
        </span>
      </button>
    </div>
  );
}
