// 並べて比べる画面の「本文」: 1 ノート 1 列で、読むだけの本文を並べる。

import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { useT } from "../../i18n";
import type { GraphiumDocument } from "../../lib/document-types";
import { formatDate } from "../../lib/format-datetime";
import { ReadOnlyNoteBody } from "../viewer-window/ReadOnlyNoteBody";

export type CompareBody = {
  noteId: string;
  title: string;
  createdAt: string;
  /** 読んだ時点の更新日時。変わったら本文を作り直す */
  version: string;
  doc: GraphiumDocument;
};

export function CompareBodies({
  bodies,
  onOpenNote,
  onRemove,
}: {
  bodies: readonly CompareBody[];
  onOpenNote: (noteId: string) => void;
  onRemove: (noteId: string) => void;
}) {
  const t = useT();
  return (
    // 縦横のスクロールをここ 1 つにして、全列が一緒に動くようにする
    <div className="min-h-0 flex-1 overflow-auto" data-compare-scroll data-testid="compare-bodies">
      <div className="flex min-h-full min-w-full divide-x divide-border">
        {bodies.map((b) => {
          const title = b.title || t("nav.untitled");
          return (
            <section key={b.noteId} aria-label={title} className="min-w-0 shrink-0 grow basis-80">
              <header className="sticky top-0 z-10 border-b border-border bg-background px-6 py-2">
                <div className="flex items-start gap-1.5">
                  <button
                    type="button"
                    onClick={() => onOpenNote(b.noteId)}
                    className="min-w-0 text-left text-sm font-semibold text-primary hover:underline [overflow-wrap:anywhere]"
                  >
                    {title}
                  </button>
                  {bodies.length > 2 && (
                    <button
                      type="button"
                      aria-label={t("compare.remove", { title })}
                      data-tooltip={t("compare.remove", { title })}
                      onClick={() => onRemove(b.noteId)}
                      className="mt-0.5 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                    >
                      <X size={12} />
                    </button>
                  )}
                </div>
                <p className="m-0 text-xs text-muted-foreground">{formatDate(b.createdAt)}</p>
              </header>
              <LazyBody body={b} />
            </section>
          );
        })}
      </div>
    </div>
  );
}

/** 最大 30 件が並ぶので、画面の近くに来た列だけエディタを作る */
function LazyBody({ body }: { body: CompareBody }) {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(() => typeof IntersectionObserver === "undefined");
  useEffect(() => {
    const el = ref.current;
    if (near || !el) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) setNear(true);
      },
      { root: el.closest("[data-compare-scroll]"), rootMargin: "320px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [near]);
  return (
    // 列の幅では既定の左右の溝（ハンドル用の 54px）が広すぎるので詰める
    <div ref={ref} className="min-h-24 py-3 [&_.bn-editor]:!px-6">
      {near ? (
        <Body key={body.version} body={body} />
      ) : (
        <p className="m-0 px-6 text-muted-foreground">{t("common.loading")}</p>
      )}
    </div>
  );
}

function Body({ body }: { body: CompareBody }) {
  // ほかのノートを足したときの読み直しで doc が入れ替わっても、注釈の復元をやり直さない
  const [doc] = useState(body.doc);
  return <ReadOnlyNoteBody noteId={body.noteId} doc={doc} />;
}
