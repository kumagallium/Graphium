// mcpApp ブロックの見出しまわりの部品（押す前の門・結果をノートに取り出すボタン）
//
// view.tsx（MCP サーバーの道具）と html-source.tsx（自作の HTML）の両方が使う。
// 両方から import するので、循環しないよう view.tsx から分けた。

import { useMemo, useState } from "react";
import { getLatestMediaIndex } from "../../features/asset-browser/media-index";
import { t, useLocaleSubscription } from "../../i18n";
import { summarizeInput } from "./panel-props";
import { getMcpAppTableCaptionCallback } from "./callbacks";
import { extractBlocksFor, extractKindOf, extractTruncation, resultPartsFromProps, type ExtractImage } from "./result-parts";

/** 静止画の素材（画像のものだけ）。索引に無い・画像でないときは null */
export function snapshotEntry(fileId: string) {
  const entry = getLatestMediaIndex()?.media.find((m) => m.fileId === fileId);
  return entry && entry.type === "image" ? entry : null;
}

/** 押す前の状態（共有フォルダの他人のノート）: 何のパネルかと入力だけ見せ、「画面を開く」を押したときだけ読み込む */
export function McpAppBlockGate({
  server,
  tool,
  input,
  onOpen,
  note,
}: {
  server: string;
  tool: string;
  input?: Record<string, unknown>;
  onOpen: () => void;
  /** 開く前に出す説明（既定は MCP アプリ用の文） */
  note?: string;
}) {
  useLocaleSubscription();
  const rows = summarizeInput(input);
  return (
    <div className="w-full rounded-md border border-border p-2" contentEditable={false}>
      <div className="mb-1 text-xs text-muted-foreground">
        {server} · {tool}
      </div>
      {rows.length > 0 && (
        <dl className="mb-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
          {rows.map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-muted-foreground font-mono">{k}</dt>
              <dd className="text-foreground break-all">{v}</dd>
            </div>
          ))}
        </dl>
      )}
      <div className="text-xs text-muted-foreground">{note ?? t("mcpApp.gateNote")}</div>
      <button
        type="button"
        onClick={onOpen}
        className="mt-1.5 rounded border border-border px-2 py-0.5 text-xs text-foreground hover:bg-muted"
      >
        {t("mcpApp.gateOpen")}
      </button>
    </div>
  );
}


/**
 * 「表をノートに取り出す」など: 道具の結果を、ブロックの下に普通の表・画像・段落として置く。
 * 取り出せるものが無い結果（エラー・音声だけ・結果を残していない等）ではボタンを出さない
 */
export function McpAppExtractButton({
  props,
  tool,
  editor,
  blockId,
  imageOverride,
}: {
  props: Record<string, unknown>;
  tool: string;
  editor: any;
  blockId: string;
  /** ストーリー・テスト用（素材の索引を引かずに静止画を渡す） */
  imageOverride?: ExtractImage | null;
}) {
  const [state, setState] = useState<"idle" | "done" | "failed">("idle");
  const parts = useMemo(
    () => resultPartsFromProps(props, { keyValueHeaders: [t("mcpApp.result.key"), t("mcpApp.result.value")] }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [props.result, props.resultOmitted],
  );
  const snapshotFileId = typeof props.snapshotFileId === "string" ? props.snapshotFileId : "";
  // 素材の索引は後から届くことがあるので、控えずに描くたびに引く（1 件の検索で軽い）
  let image: ExtractImage | null = null;
  if (imageOverride !== undefined) image = imageOverride;
  else {
    const entry = snapshotFileId ? snapshotEntry(snapshotFileId) : null;
    if (entry?.url) image = { url: entry.url, name: entry.name ?? "" };
  }
  const kind = extractKindOf(parts, image);
  if (!kind) return null;
  const cut = extractTruncation(parts);

  const onClick = () => {
    try {
      const blocks = extractBlocksFor(parts, image);
      const inserted = editor.insertBlocks(blocks, blockId, "after");
      // 表には道具の名前を付ける（チャートや計算から名前で指せるように）
      const first = Array.isArray(inserted) ? inserted[0] : undefined;
      if (parts.table && first?.type === "table" && first.id) {
        getMcpAppTableCaptionCallback(editor)?.(first.id, tool);
      }
      setState("done");
    } catch (err) {
      console.warn("MCP アプリの結果をノートに取り出せませんでした:", err);
      setState("failed");
    }
  };

  return (
    <>
      {/* 置いたあとは押せなくする（続けて押して同じ表を二重に入れない）。入力を変えて描き直すと戻る */}
      <button
        type="button"
        onClick={onClick}
        disabled={state === "done"}
        title={t("mcpApp.extract.hint")}
        className="underline hover:text-foreground disabled:no-underline disabled:opacity-60 disabled:hover:text-muted-foreground"
        data-test="mcpAppExtract"
      >
        {t(`mcpApp.extract.${kind}`)}
      </button>
      {state === "done" && (
        <span role="status">
          {cut
            ? t("mcpApp.extract.doneTruncated", { rows: String(cut.rows), columns: String(cut.columns) })
            : t("mcpApp.extract.done")}
        </span>
      )}
      {state === "failed" && <span role="alert">{t("mcpApp.extract.failed")}</span>}
    </>
  );
}

