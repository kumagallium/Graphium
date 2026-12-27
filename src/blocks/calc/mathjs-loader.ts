// mathjs の遅延ローダー
//
// mathjs はフルバンドルで大きい（数百 KB）ため、calc ブロックが初めて
// 評価される瞬間まで読み込まない（dynamic import）。echarts-loader と同じ方針で、
// 計算ブロックを使わないノートのバンドル・起動時間には影響させない。
//
// 単位付き計算（g, mol, g/mol, mL …）が本ブロックの中核価値なので、
// 個別 factory の寄せ集めではなく all 構成で作る。チャンク分割で遅延される
// 前提なら、機能の欠けによる「単位が計算できない」事故の方が高くつく。

import type { MathJsInstance } from "mathjs";
import { guardExpressions, guardMatrixGrowth, guardedFactories, installSizeGuards } from "./size-guard";
import { isCjkNameChar } from "./familiar";

let mathPromise: Promise<MathJsInstance> | null = null;

export function loadMathJs(): Promise<MathJsInstance> {
  if (!mathPromise) {
    mathPromise = (async () => {
      const { create, all } = await import("mathjs");
      // 結果が引数より大きくなる演算と添字は、作る関数の段で上限を付ける（size-guard.ts）
      const math = create(guardedFactories(all), {
        // BigNumber は単位計算との相性・表示の複雑さが増すだけなので number で運用
        number: "number",
      });
      // 配列を作る関数に大きさの上限を付ける（ones(1e9) などでタブごと落ちないように。size-guard.ts）。
      // math.import を使うので、import を塞ぐより先に入れる
      // 状態を書き換える関数（createUnit・config など）は、式の側でエンジンが止める（engine.ts）
      installSizeGuards(math as unknown as Parameters<typeof installSizeGuards>[0]);
      // 添字への代入・resize で行列が広がる入口にも上限を付ける
      guardMatrixGrowth(math);
      // 配列のリテラル・値のメソッドにも上限を付ける
      guardExpressions(math);
      // 日本語・韓国語の名前（`厚さ = 1 mm`）を変数として読む。この設定はこのインスタンスだけに効く
      const parse = math.parse as unknown as { isAlpha: (c: string, prev: string, next: string) => boolean };
      const isAlpha = parse.isAlpha;
      parse.isAlpha = (c, prev, next) => isAlpha(c, prev, next) || isCjkNameChar(c);
      // よく書かれる単位の別名を受け入れる（Ohm・kOhm。mathjs の正式名は小文字の ohm）。
      // AI も人も Ohm と書きがちで、エラーで止めるより受け入れるほうが確か。記号（Ω・℃）は
      // 単位名にできないので、エンジンが評価の前に式の文字を置き換える（engine.ts）
      math.createUnit({ Ohm: { definition: "1 ohm", prefixes: "short" } }, { override: false });
      // ノート JSON 経由で式が共有され得るため、実行環境に触れる機能は塞ぐ
      // （mathjs 公式のセキュリティ推奨に従う。evaluate/parse は使うので残す）
      math.import(
        {
          import: () => {
            throw new Error("import is disabled");
          },
        },
        { override: true },
      );
      return math;
    })();
  }
  return mathPromise;
}
