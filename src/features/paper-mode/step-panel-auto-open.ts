// ステップのあるノートを開いたとき、右パネルのステップを自動で開くかの判定（純関数）。
// 判定を note-app の effect から切り出して、条件ごとにテストできるようにしている。

export type StepPanelAutoOpenDecision = {
  /** 右パネルのステップを開く */
  open: boolean;
  /** このノートでは判定を済ませたことにする（以後は開き直さない） */
  consume: boolean;
};

/**
 * ノートごとに 1 回、右パネルのステップを自動で開くか。
 * - 設定オフ・ラベルの機能オフ・ステップが無い間は何もしない（consume もしない。あとで条件が揃えば判定する）
 * - 右パネルで別のタブが開いているときは切り替えない（このノートでは判定済みにする）
 * - 幅が足りないときは開かない（判定済みにして、あとから画面を広げても突然開かない）
 * - 同じノートで判定済み（利用者が閉じた場合を含む）なら開き直さない
 */
export function decideStepPanelAutoOpen(args: {
  /** 設定「ステップのあるノートを開いたら右パネルにステップを出す」 */
  settingOn: boolean;
  labelsEnabled: boolean;
  /** システムでない Activity の数 */
  stepCount: number;
  /** 今の右パネルのタブ（null = 閉） */
  rightTab: string | null;
  /** このノートで判定済みか */
  decidedForNote: boolean;
  /** 開いたあとの幅の条件（shouldAutoOpenProvPanel の結果） */
  fitsWidth: boolean;
}): StepPanelAutoOpenDecision {
  const wait = { open: false, consume: false };
  if (!args.settingOn || !args.labelsEnabled) return wait;
  if (args.decidedForNote) return wait;
  if (args.stepCount <= 0) return wait;
  if (args.rightTab !== null) return { open: false, consume: true };
  if (!args.fitsWidth) return { open: false, consume: true };
  return { open: true, consume: true };
}

/**
 * 右パネルのタブ操作が「自動で開いたステップを利用者が閉じた」に当たるか。
 * 同じアイコンをもう一度押す・モバイルの ✕ で閉じたときだけ真。
 * 別のタブへの切り替え、手で開いたステップを閉じる操作は数えない。
 */
export function isUserCloseOfAutoOpenedStepPanel(args: {
  prevTab: string | null;
  toggledTab: string;
  autoOpened: boolean;
}): boolean {
  return args.autoOpened && args.prevTab === "prov" && args.toggledTab === "prov";
}

/** 右端のステップのアイコンに出す件数。出さないときは null */
export function stepRailBadgeCount(args: { stepCount: number; rightTab: string | null }): number | null {
  if (args.stepCount <= 0) return null;
  if (args.rightTab === "prov") return null;
  return args.stepCount;
}

/** バッジの表示文字（大きな数は 99+ にまとめる） */
export function formatStepBadge(count: number): string {
  return count > 99 ? "99+" : String(count);
}
