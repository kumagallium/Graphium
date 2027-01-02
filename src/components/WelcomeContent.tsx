// 初めて開いたときの「ようこそ」の中身（表示だけ。Storybook でも使う）。
//
// 伝えるのは「ノートがどこに入るか」だけにする。売り文句は置かない
// （初めての人に意味が伝わらず、開いたときの気持ちを下げた。2027-01-01 の利用者の声）。

import { Folder, HardDrive, Loader2, Server } from "lucide-react";
import { useT } from "../i18n";
import { FolderPathText } from "../features/settings/FolderPathText";
import { Button } from "../ui/button";
import { AiUpgradeNotice } from "./AiUpgradeNotice";

export type WelcomeContentProps = {
  /** ノートの置き場。folder＝デスクトップ版・iPad / server＝セルフホスト / browser＝Web 版 */
  storage: "folder" | "server" | "browser";
  /** いまの保存先（folder のときだけ。読めなければ null） */
  rootPath?: string | null;
  defaultRoot?: string;
  /** フォルダを選んでいる最中 */
  choosing?: boolean;
  /** 選べなかった理由 */
  chooseError?: string | null;
  /** 保存先を変えたので、始めるときにアプリを開き直す */
  reopens?: boolean;
  onChoose?: () => void;
  onStart: () => void;
};

export function WelcomeContent({
  storage,
  rootPath,
  defaultRoot,
  choosing = false,
  chooseError,
  reopens = false,
  onChoose,
  onStart,
}: WelcomeContentProps) {
  const t = useT();
  return (
    <>
      <div className="flex flex-col items-center gap-3">
        <img src={`${import.meta.env.BASE_URL}logo.png`} alt="Graphium" className="w-14 h-14" />
        <h2 className="text-lg font-semibold">{t("welcome.title")}</h2>
      </div>

      {storage === "folder" && rootPath && (
        <div className="p-3 rounded-lg bg-muted text-xs space-y-2">
          <div className="flex items-center gap-2">
            <Folder size={14} className="shrink-0 text-muted-foreground" />
            <div className="flex-1 min-w-0">
              <p className="font-medium mb-0.5">{t("welcome.saveLocation")}</p>
              <p className="text-foreground">
                <FolderPathText path={rootPath} defaultRoot={defaultRoot} />
              </p>
            </div>
            {onChoose && (
              <Button size="sm" variant="outline" onClick={onChoose} disabled={choosing} className="shrink-0">
                {choosing ? <Loader2 size={12} className="animate-spin" /> : t("welcome.chooseFolder")}
              </Button>
            )}
          </div>
          {chooseError && (
            <p role="alert" className="text-destructive">
              {chooseError}
            </p>
          )}
          <p className="text-muted-foreground">{t("welcome.saveLocationHint")}</p>
        </div>
      )}

      {storage === "server" && (
        <StorageNote icon={<Server size={14} />} title={t("welcome.serverStorage")} hint={t("welcome.serverStorageHint")} />
      )}

      {storage === "browser" && (
        <>
          <StorageNote icon={<HardDrive size={14} />} title={t("welcome.browserStorage")} hint={t("welcome.browserStorageHint")} />
          <AiUpgradeNotice variant="card" />
        </>
      )}

      <div className="space-y-1.5">
        <button
          onClick={onStart}
          disabled={choosing}
          className="w-full px-4 py-2.5 rounded-lg bg-primary text-primary-foreground text-sm font-medium hover:opacity-90 transition-opacity disabled:opacity-50"
        >
          {t("welcome.start")}
        </button>
        {reopens && <p className="text-center text-xs text-muted-foreground">{t("welcome.reopens")}</p>}
      </div>
    </>
  );
}

function StorageNote({ icon, title, hint }: { icon: React.ReactNode; title: string; hint: string }) {
  return (
    <div className="flex items-start gap-2 p-3 rounded-lg bg-muted text-xs">
      <span className="mt-0.5 shrink-0 text-muted-foreground">{icon}</span>
      <div className="flex-1 min-w-0">
        <p className="font-medium mb-0.5">{title}</p>
        <p className="text-muted-foreground">{hint}</p>
      </div>
    </div>
  );
}
