// mcpApp ブロックの見出しまわりの部品（見出し・押す前の門・結果をノートに取り出すボタン・AI に直してもらうボタン）
//
// view.tsx（MCP サーバーの道具）と html-source.tsx（自作の HTML）の両方が使う。
// 両方から import するので、循環しないよう view.tsx から分けた。

import { useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { AppWindow, Image as ImageIcon, Layers, Plug, Sparkles, Table2, Text as TextIcon, TriangleAlert } from "lucide-react";
import { getLatestMediaIndex } from "../../features/asset-browser/media-index";
import { t, useLocaleSubscription } from "../../i18n";
import { summarizeInput } from "./panel-props";
import { getMcpAppAskAiCallback, getMcpAppTableCaptionCallback, subscribeMcpAppAskAi } from "./callbacks";
import { extractBlocksFor, extractKindOf, extractTruncation, resultPartsFromProps, type ExtractImage } from "./result-parts";

/** 静止画の素材（画像のものだけ）。索引に無い・画像でないときは null */
export function snapshotEntry(fileId: string) {
  const entry = getLatestMediaIndex()?.media.find((m) => m.fileId === fileId);
  return entry && entry.type === "image" ? entry : null;
}

/** 見出しの右に並べる丸いアイコンのボタン（データ表のブロックと同じ流儀。aria-label と data-tooltip を必ず付ける） */
export const CAPTION_ICON_BUTTON =
  "flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full border border-border text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-60 disabled:hover:bg-transparent disabled:hover:text-muted-foreground";

/** 見出しの「この結果を残す」（文字つきの丸いボタン） */
export const CAPTION_KEEP_BUTTON =
  "flex h-[22px] items-center gap-1 rounded-full border border-primary/40 bg-primary/10 px-2 text-[11px] text-primary transition-colors hover:bg-primary/15";

/** 見出しの「やめる」（枠だけの控えめな文字つきボタン。「これにする」と並べる） */
export const CAPTION_QUIET_BUTTON =
  "flex h-[22px] items-center gap-1 rounded-full border border-border px-2 text-[11px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-60";

/** 動いているブロックの枠（隔離枠・読み込み中の表示を入れる白地の箱） */
export const CUSTOM_BLOCK_FRAME = "rounded-lg border border-border bg-card p-2";

/**
 * 動いているブロックの見出し（枠の外の名前の行）。
 * 左からアイコン・名前・丸い小さなラベル。「HTML が変わった」注意はこの行の中の琥珀色のラベル。
 * 右寄せの操作は children に入れる。名前・ラベルは他人のノートから来うる文字なので、文字として描くだけ（長いものは切る）
 */
export function CustomBlockCaption({
  kind,
  name,
  label,
  changed,
  labelTone,
  newer,
  children,
}: {
  /** html は自作の HTML、tool はつないだツール */
  kind: "html" | "tool";
  name: string;
  label: string;
  /** 結果を残したあとで HTML が書き換わった */
  changed?: boolean;
  /** primary は「AI の下書き」のラベル（琥珀色の注意と見分けがつく薄い primary） */
  labelTone?: "primary";
  /** 「新しい版があります」の押せるラベル（棚に同じ名前の新しい版があるとき。押すと下書きとして出る） */
  newer?: { label: string; onClick: () => void; disabled?: boolean };
  children?: ReactNode;
}) {
  useLocaleSubscription();
  const Icon = kind === "html" ? AppWindow : Plug;
  return (
    <div className="mb-1 flex min-h-[22px] flex-wrap items-center gap-1.5" data-test="customBlockCaption">
      <Icon size={13} strokeWidth={2} className="shrink-0 text-muted-foreground" />
      <span className="min-w-0 max-w-full truncate text-sm font-medium text-foreground">{name}</span>
      <span
        className={`max-w-[40%] shrink-0 truncate rounded-full border px-1.5 text-[11px] leading-[18px] ${
          labelTone === "primary" ? "border-primary/40 bg-primary/10 text-primary" : "border-border text-muted-foreground"
        }`}
      >
        {label}
      </span>
      {newer && (
        <button
          type="button"
          onClick={newer.onClick}
          disabled={newer.disabled}
          aria-label={newer.label}
          className="max-w-[40%] shrink-0 truncate rounded-full border border-primary/40 bg-primary/10 px-1.5 text-[11px] leading-[18px] text-primary transition-colors hover:bg-primary/15 disabled:opacity-60"
          data-test="customBlockNewerVersion"
        >
          {newer.label}
        </button>
      )}
      {changed && (
        <span
          className="flex items-center gap-1 rounded-full bg-amber-50 px-1.5 text-[11px] leading-[18px] text-amber-700"
          role="note"
        >
          <TriangleAlert size={10} strokeWidth={2} />
          {t("customBlock.html.changed")}
        </span>
      )}
      {children && <span className="ml-auto flex items-center gap-1 text-[11px] text-muted-foreground">{children}</span>}
    </div>
  );
}

/** 押す前の状態（共有フォルダの他人のノート）: 何のパネルかと入力だけ見せ、「画面を開く」を押したときだけ読み込む */
export function McpAppBlockGate({
  server,
  tool,
  input,
  onOpen,
  note,
  kind = "tool",
}: {
  server: string;
  tool: string;
  input?: Record<string, unknown>;
  onOpen: () => void;
  /** 開く前に出す説明（既定は MCP アプリ用の文） */
  note?: string;
  /** 見出しのアイコン（自作の HTML は html） */
  kind?: "html" | "tool";
}) {
  useLocaleSubscription();
  const rows = summarizeInput(input);
  return (
    <div className="w-full" contentEditable={false}>
      <CustomBlockCaption kind={kind} name={tool} label={server} />
      <div className={CUSTOM_BLOCK_FRAME}>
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
    </div>
  );
}

/**
 * 「表をノートに取り出す」など: 道具の結果を、ブロックの下に普通の表・画像・段落として置く。
 * 見出しの右に並ぶ丸いアイコンのボタン（文言は取り出すものの種類で変わり、aria-label とツールチップに入る）。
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

  const label = t(`mcpApp.extract.${kind}`);
  const KindIcon = kind === "table" ? Table2 : kind === "image" ? ImageIcon : kind === "text" ? TextIcon : Layers;

  return (
    <>
      {/* 置いたあとは押せなくする（続けて押して同じ表を二重に入れない）。入力を変えて描き直すと戻る */}
      <button
        type="button"
        onClick={onClick}
        disabled={state === "done"}
        aria-label={label}
        data-tooltip={label}
        data-tooltip-usage={t("mcpApp.extract.hint")}
        className={CAPTION_ICON_BUTTON}
        data-test="mcpAppExtract"
      >
        <KindIcon size={11} strokeWidth={2} />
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

/**
 * 自作の HTML のブロックの見出しの「AI に直してもらう」。押すと、ホストがノートの横のチャットを開き、
 * このブロックの HTML を添付して、書き出しの文を入力欄に入れる（送信はしない）。
 * 出すのは、AI が使えて、このエディタにホストの受け口が登録されているときだけ（どちらか欠ければ何も描かない）。
 * aiAvailable は呼び出し側が isAgentConfigured() で決める（この部品は設定の保存先を知らない）
 */
export function CustomBlockFixButton({
  editor,
  blockId,
  htmlFileId,
  name,
  aiAvailable,
}: {
  editor: any;
  blockId: string;
  htmlFileId: string;
  name: string;
  aiAvailable: boolean;
}) {
  useLocaleSubscription();
  // 受け口はノートを開いたあとで登録されるので、登録を待って描き直す
  const ask = useSyncExternalStore(
    subscribeMcpAppAskAi,
    () => getMcpAppAskAiCallback(editor),
    () => undefined,
  );
  if (!aiAvailable || !ask) return null;
  const label = t("customBlock.askAi.fix");
  return (
    <button
      type="button"
      onClick={() => ask(blockId, { htmlFileId, name })}
      aria-label={label}
      data-tooltip={label}
      data-tooltip-usage={t("customBlock.askAi.fixHint")}
      className={CAPTION_ICON_BUTTON}
      data-test="customBlockFix"
    >
      <Sparkles size={11} strokeWidth={2} />
    </button>
  );
}
