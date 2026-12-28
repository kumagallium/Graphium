// ノートの横のチャット「引用について AI に聞く」ボタンの定義。
//
// 引用ブロック（/claims・/Insights）を含むノートで、「引用した知見・洞察の集合を精査する動詞」を
// 空のチャットに並べる。LLM 一般論では再現しにくい “集合の精査” が価値（n=1 検証より）。
//
// 構成:
//   - core 3: 矛盾を探す / 抜けを指摘 / 次の検証   （集合精査。打率が高い）
//   - aux  3: 別解 / 反例 / 隣接領域の類例          （発想を広げる。補助）
//
// 純データ。ラベル・プロンプト本文は i18n（aiChat.verb.*）に置く。
// 押下時は promptKey を解決したプロンプトをそのまま送る（新しいチャットとして）。

/** verb の識別子 */
export type ChatVerb =
  | "contradiction"
  | "gaps"
  | "next-validation"
  | "alternative"
  | "counterexample"
  | "analogy";

export type VerbDef = {
  id: ChatVerb;
  /** ボタンラベルの i18n キー */
  labelKey: string;
  /** AI に送るプロンプトの i18n キー */
  promptKey: string;
};

/** core verb（集合精査）。塗りつぶしで上段に置く */
export const CORE_VERBS: VerbDef[] = [
  { id: "contradiction", labelKey: "aiChat.verb.contradiction", promptKey: "aiChat.verb.prompt.contradiction" },
  { id: "gaps", labelKey: "aiChat.verb.gaps", promptKey: "aiChat.verb.prompt.gaps" },
  { id: "next-validation", labelKey: "aiChat.verb.nextValidation", promptKey: "aiChat.verb.prompt.nextValidation" },
];

/** aux verb（発想を広げる）。枠線だけで下段に置く */
export const AUX_VERBS: VerbDef[] = [
  { id: "alternative", labelKey: "aiChat.verb.alternative", promptKey: "aiChat.verb.prompt.alternative" },
  { id: "counterexample", labelKey: "aiChat.verb.counterexample", promptKey: "aiChat.verb.prompt.counterexample" },
  { id: "analogy", labelKey: "aiChat.verb.analogy", promptKey: "aiChat.verb.prompt.analogy" },
];
