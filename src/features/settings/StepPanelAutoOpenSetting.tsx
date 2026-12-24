// 設定 → 表示の「ステップのあるノートを開いたら、右パネルにステップを出す」スイッチ。
// 押した時点で保存する（設定画面のほかの項目も、既存の値とマージして書くので、この値を消さない）。
// 自動で開いたパネルを閉じてオフになったあと、ここで戻せる。

import { useState } from "react";
import { useT } from "../../i18n";
import { SettingToggle } from "./SettingToggle";
import { isAutoOpenStepPanelEnabled, setAutoOpenStepPanelEnabled } from "./store";

export function StepPanelAutoOpenSetting() {
  const t = useT();
  const [on, setOn] = useState(isAutoOpenStepPanelEnabled);
  return (
    <SettingToggle
      checked={on}
      onChange={() => {
        setAutoOpenStepPanelEnabled(!on);
        setOn(isAutoOpenStepPanelEnabled());
      }}
      label={t("settings.autoOpenStepPanel.title")}
      summary={t("settings.autoOpenStepPanel.summary")}
      details={<p>{t("settings.autoOpenStepPanel.help")}</p>}
    />
  );
}
