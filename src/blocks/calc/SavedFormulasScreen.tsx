// 「計算の式」の一覧を、保存先と数式の描画につなぐ（表示そのものは SavedFormulasView）

import { useCallback, useEffect, useState } from "react";
import { formulaLines, type FormulaMath } from "./formula-tex";
import { loadMathJs } from "./mathjs-loader";
import { SavedFormulasView } from "./SavedFormulasView";
import { deleteCalcDefinition, reloadCalcShelf, useCalcShelfSnapshot } from "./shelf-store";

/** 式の 1 行を TeX にする関数。mathjs を読み終えるまで・式として読めない行は null（元の文字で見せる） */
export function useFormulaTex(): (line: string) => string | null {
  const [math, setMath] = useState<FormulaMath | null>(null);
  useEffect(() => {
    let stale = false;
    void loadMathJs().then((m) => {
      if (!stale) setMath(() => m as unknown as FormulaMath);
    });
    return () => {
      stale = true;
    };
  }, []);
  return useCallback(
    (line: string) => {
      if (!math) return null;
      const first = formulaLines(math, line)[0];
      return first?.kind === "formula" ? first.tex : null;
    },
    [math],
  );
}

export function SavedFormulasScreen({ onBack }: { onBack: () => void }) {
  const { definitions, status } = useCalcShelfSnapshot();
  useEffect(() => {
    void reloadCalcShelf();
  }, []);
  const texOf = useFormulaTex();
  const [failed, setFailed] = useState(false);
  return (
    <SavedFormulasView
      onBack={onBack}
      definitions={definitions}
      status={status}
      texOf={texOf}
      onDelete={(name) => void deleteCalcDefinition(name).then((ok) => setFailed(!ok))}
      failed={failed}
    />
  );
}
