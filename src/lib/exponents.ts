// 数の直後の上付き（10³・10⁻³）を、ふつうの数字と見分ける。
//
// NFKC は上付きをふつうの数字にするので、そのままだと 10³ と 103 が同じになる。
// 単位（cm³）や化学式の数字は取り違えないので、ここでは扱わない（cm³ と cm3 は同じとみなしてよい）。

const EXPONENT = /(?<=\p{Nd})[⁺⁻]?[⁰¹²³⁴-⁹]+/gu;

/** 10³ → 10^3、10⁻³ → 10^-3。NFKC にかける前に使う */
export const spellExponents = (text: string): string =>
  text.replace(EXPONENT, (run) => `^${run.replace("⁻", "-").replace("⁺", "+")}`);

/** 数の直後の上付きが、両方で同じように付いているか */
export const sameExponents = (a: string, b: string): boolean =>
  (a.match(EXPONENT) ?? []).join(" ") === (b.match(EXPONENT) ?? []).join(" ");
