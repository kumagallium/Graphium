// 見本の順路 — 右下の小さな札で「いま見ているもの」と「次」を案内する。
// 歩の中身（題・一言・行き先）は束（bundle.tour）が持つ。部品は言語を知らない。
// 進み具合は sessionStorage（タブを閉じれば消える。見本の DB を消す「最初から」でも消す）。

import { useCallback, useEffect, useRef, useState } from "react";
import { getDemoId } from "../../lib/demo/demo-mode";
import { DEMO_LOAD_EVENT, getDemoLoadState, type DemoLoadState } from "../../lib/demo/load";
import type { DemoTour as DemoTourData } from "../../lib/demo/bundle";
import { demoTargetExists } from "../../lib/demo/target";
import { getActiveProvider } from "../../lib/storage/registry";
import { DemoTourCard } from "./DemoTourCard";

export const tourStorageKey = (id: string) => `graphium-demo-tour:${id}`;

type Saved = { index: number; closed?: boolean };

function readSaved(id: string): Saved | null {
  try {
    const raw = sessionStorage.getItem(tourStorageKey(id));
    if (!raw) return null;
    const v = JSON.parse(raw) as Saved;
    return typeof v.index === "number" ? v : null;
  } catch {
    return null;
  }
}

function writeSaved(id: string, v: Saved): void {
  try {
    sessionStorage.setItem(tourStorageKey(id), JSON.stringify(v));
  } catch {
    // 保存できなくても案内は出す
  }
}

/** 順路の歩との照合では、サイドピークの指定（?peek=）を見ない */
const withoutQuery = (hash: string) => hash.split("?")[0];

export function DemoTour({ cameWithTarget = false }: { cameWithTarget?: boolean }) {
  const id = getDemoId();
  const [state, setState] = useState<DemoLoadState>(() => getDemoLoadState());
  const [saved, setSaved] = useState<Saved | null>(() => (id ? readSaved(id) : null));
  // 開いたときの行き先。あとで利用者が移動したかどうかもこれと比べる
  const [openedHash] = useState(() => location.hash);
  const [targetChecked, setTargetChecked] = useState(false);

  useEffect(() => {
    const onChange = (e: Event) => setState((e as CustomEvent<DemoLoadState>).detail);
    window.addEventListener(DEMO_LOAD_EVENT, onChange);
    return () => window.removeEventListener(DEMO_LOAD_EVENT, onChange);
  }, []);

  const tour: DemoTourData | undefined = state.status === "ready" ? state.bundle.tour : undefined;
  const steps = tour?.steps ?? [];
  // リンクで来て、まだ順路を始めていない
  const linked = cameWithTarget && !saved;
  const matched = linked ? steps.findIndex((s) => withoutQuery(s.hash) === withoutQuery(openedHash)) : -1;
  const needsCheck = !!id && linked && steps.length > 0 && matched < 0 && !targetChecked;
  const index = Math.min(saved?.index ?? Math.max(matched, 0), Math.max(steps.length - 1, 0));

  const go = useCallback((next: number) => {
    if (!id) return;
    const step = steps[next];
    if (!step) return;
    const v = { index: next };
    writeSaved(id, v);
    setSaved(v);
    // ハッシュを変えるだけでアプリの画面が切り替わる（use-hash-router が hashchange を見ている）
    if (location.hash !== step.hash) location.hash = step.hash;
  }, [id, steps]);

  // 初めて開いたとき（記録なし・行き先の指定なし）は 1 歩目へ連れて行く
  useEffect(() => {
    if (!id || steps.length === 0 || saved || cameWithTarget) return;
    go(0);
  }, [id, steps, saved, cameWithTarget, go]);

  // 同じタブで開き直したとき（記録あり・行き先の指定なし）は、札の歩の画面へ戻す。
  // 札だけ前回の続きで、画面が既定の一覧だと、説明と見えているものが食い違う。開いた直後の 1 回だけ
  const resumedRef = useRef(false);
  useEffect(() => {
    if (!id || steps.length === 0 || resumedRef.current) return;
    resumedRef.current = true;
    if (!saved || saved.closed || cameWithTarget || location.hash !== openedHash) return;
    go(index);
  }, [id, steps, saved, cameWithTarget, openedHash, index, go]);

  // リンクの行き先が実在しないときも 1 歩目へ連れて行く（確認中に移動していたら連れて行かない）
  useEffect(() => {
    if (!needsCheck) return;
    let cancelled = false;
    void (async () => {
      let exists = true;
      try {
        exists = await demoTargetExists(openedHash, getActiveProvider());
      } catch {
        // 確かめられなければ、行き先はそのままにする
      }
      if (cancelled) return;
      setTargetChecked(true);
      if (!exists && location.hash === openedHash) go(0);
    })();
    return () => {
      cancelled = true;
    };
  }, [needsCheck, openedHash, go]);

  if (!id || steps.length === 0 || saved?.closed || needsCheck) return null;

  return (
    <DemoTourCard
      step={linked && matched < 0 ? undefined : steps[index]}
      index={index}
      total={steps.length}
      onClose={() => {
        const v = { index, closed: true };
        writeSaved(id, v);
        setSaved(v);
      }}
      onGo={go}
    />
  );
}
