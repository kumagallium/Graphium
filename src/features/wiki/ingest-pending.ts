// ナレッジ化の「まだ終わっていない資料」の控え。
//
// 待ち行列はメモリの中だけなので、iOS が裏のアプリを終了させると残りが消える。
// 資料の id だけを端末に控え、次に起動したときに続きから回す（本文は控えず、読み直す）。
// 1 件の仕事は「知見の抽出と保存」と「トピックの段」の 2 つ。両方済んだら控えから外す。

const STORAGE_KEY = "graphium-ingest-pending";
/** 始めたのに終わらなかった回数の上限。取り込むたびにアプリが落ちる資料を、起動のたびに回さないため */
const MAX_ATTEMPTS = 3;

export type IngestStep = "claims" | "topics";
export type PendingIngest = {
  /** ノートの id、または memo: / url: / pdf: などの出どころ id */
  id: string;
  title: string;
  done: IngestStep[];
  attempts: number;
};

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function isPending(v: unknown): v is PendingIngest {
  const p = v as PendingIngest | null;
  return (
    typeof p?.id === "string" && typeof p.title === "string" &&
    Number.isInteger(p.attempts) && p.attempts >= 0 &&
    Array.isArray(p.done) && p.done.every((s) => s === "claims" || s === "topics")
  );
}

/** store が null なら何も控えない（デスクトップ版・Web 版） */
export function createIngestPending(store: Store | null) {
  const read = (): PendingIngest[] => {
    try {
      const value: unknown = JSON.parse(store?.getItem(STORAGE_KEY) ?? "[]");
      return Array.isArray(value) ? value.filter(isPending) : [];
    } catch {
      return [];
    }
  };
  // 控えられなくても取り込みは止めない
  const write = (items: PendingIngest[]) => {
    try {
      if (items.length === 0) store?.removeItem(STORAGE_KEY);
      else store?.setItem(STORAGE_KEY, JSON.stringify(items));
    } catch (e) {
      console.warn("[ingest-pending] 控えを書けませんでした:", e);
    }
  };
  const update = (id: string, change: (item: PendingIngest) => PendingIngest | null) => {
    if (!store) return;
    write(read().flatMap((item) => (item.id === id ? change(item) ?? [] : [item])));
  };
  return {
    /** 待ち行列に積んだ。控えが残っている資料（続きの実行）は、始めた回数を引き継ぐ */
    add(id: string, title: string, done: IngestStep[] = []) {
      if (!store) return;
      const items = read();
      const attempts = items.find((i) => i.id === id)?.attempts ?? 0;
      write([...items.filter((i) => i.id !== id), { id, title, done, attempts }]);
    },
    /** 順番が来て動き始めた */
    start: (id: string) => update(id, (i) => ({ ...i, attempts: i.attempts + 1 })),
    /** 1 つの仕事が済んだ。両方済んだら外れる */
    finish: (id: string, step: IngestStep) =>
      update(id, (i) => {
        const done = i.done.includes(step) ? i.done : [...i.done, step];
        return done.length === 2 ? null : { ...i, done };
      }),
    /** 失敗・停止・対象外。続きは回さない */
    drop: (id: string) => update(id, () => null),
    /** 起動したとき: 続きを回すものと、あきらめるもの（控えから外す）に分ける */
    takeForResume(): { resume: PendingIngest[]; givenUp: PendingIngest[] } {
      const items = read();
      const resume = items.filter((i) => i.attempts < MAX_ATTEMPTS);
      if (resume.length < items.length) write(resume);
      return { resume, givenUp: items.filter((i) => i.attempts >= MAX_ATTEMPTS) };
    },
  };
}

export const ingestPending = createIngestPending(__GRAPHIUM_IN_PROCESS_CORE__ ? localStorage : null);
/** 前の起動が残した分。読み込んだ時点で固定し、今回の起動で積む分と混ぜない */
export const leftoverIngest = ingestPending.takeForResume();
