// 設定 → AI → ナレッジの「つながるかもしれないメモを AI にも探してもらう」スイッチ。
// 押した時点で保存する（設定画面の保存ボタンは、既存の値とマージして書くので、この値を消さない）。

import { useState } from "react";
import { useT } from "../../i18n";
import { SettingToggle } from "../settings/SettingToggle";
import { isMemoConnectionsAiEnabled, setMemoConnectionsAiEnabled } from "../settings/store";

export function MemoConnectionsAiSetting() {
  const t = useT();
  const [on, setOn] = useState(isMemoConnectionsAiEnabled);
  return (
    <SettingToggle
      checked={on}
      onChange={() => {
        setMemoConnectionsAiEnabled(!on);
        setOn(isMemoConnectionsAiEnabled());
      }}
      label={t("settings.memoConnectionsAi.title")}
      summary={t("settings.memoConnectionsAi.summary")}
      details={<p>{t("settings.memoConnectionsAi.help")}</p>}
    />
  );
}
