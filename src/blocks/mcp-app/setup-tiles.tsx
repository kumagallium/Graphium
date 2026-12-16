// 置いた直後のカスタムブロックの準備画面（作り方を選ぶタイル）
//
// 3 つの道を横に並べる: AI に作ってもらう（チャットが開く・開く中身は無い）／自作の HTML（下に一覧が開く）／
// つないだツール（下に設定の欄が開く）。選んだタイルの中身だけが下に開き、もう一度押すと閉じる。最初はどれも開かない。
// AI のタイルは、AI が使えて、このエディタにホストの受け口が登録されているときだけ（無ければ 2 列）。
// つないだツールの欄（McpAppSetup）は view.tsx が作って渡す（ここから view.tsx を import すると循環するため）。

import { useState, useSyncExternalStore, type ReactNode } from "react";
import { AppWindow, FileCode2, Plug, Sparkles } from "lucide-react";
import { t, useLocaleSubscription } from "../../i18n";
import { isAgentConfigured } from "../../features/settings/store";
import { useOptionalAiAvailable } from "../../features/ai-assistant/store";
import { getMcpAppAskAiCallback, subscribeMcpAppAskAi } from "./callbacks";
import { HtmlSourcePicker, type HtmlMaterialItem } from "./html-source";

type Open = "html" | "tool" | null;

const TILE = "flex flex-col items-start gap-1 rounded-lg border px-3 py-2.5 text-left transition-colors";
const TILE_IDLE = "border-border hover:bg-muted";
const TILE_ON = "border-primary/40 bg-primary/5";

export function CustomBlockSetupTiles({
  editor,
  blockId,
  toolSetup,
  loadHtml,
  materials,
  aiAvailable: aiAvailableProp,
}: {
  editor: any;
  blockId: string;
  /** 「つないだツール」を選んだとき下に開く中身（McpAppSetup） */
  toolSetup: ReactNode;
  /** ストーリー・テスト用の差し替え */
  loadHtml?: (fileId: string) => Promise<string>;
  materials?: HtmlMaterialItem[];
  /** AI が使えるか（ストーリー・テスト用の差し替え。無ければ設定から読む） */
  aiAvailable?: boolean;
}) {
  useLocaleSubscription();
  // AI の入口のゲート（到達性 + モデル登録）を文脈から読む。設定の値を描画時に 1 回読むだけだと、
  // 起動直後の確認で「モデル無し」と分かっても描き直されず、AI を使わない人にタイルが残る
  const aiAvailableHere = useOptionalAiAvailable(isAgentConfigured);
  const aiAvailable = aiAvailableProp ?? aiAvailableHere;
  const [open, setOpen] = useState<Open>(null);
  // 一度でも開いたら、閉じても設定の欄は残す（入力途中の値を消さない）。開く前は描かない（サーバーへ接続しない）
  const [toolOpened, setToolOpened] = useState(false);
  // 受け口はノートを開いたあとで登録されるので、登録を待って描き直す
  const ask = useSyncExternalStore(
    subscribeMcpAppAskAi,
    () => getMcpAppAskAiCallback(editor),
    () => undefined,
  );
  const aiTile = aiAvailable && !!ask;
  const toggle = (next: Exclude<Open, null>) => {
    if (next === "tool") setToolOpened(true);
    setOpen((cur) => (cur === next ? null : next));
  };

  return (
    <div className="w-full" contentEditable={false} data-test="customBlockSetup">
      <div className="mb-1 flex min-h-[22px] items-center gap-1.5">
        <AppWindow size={13} strokeWidth={2} className="shrink-0 text-muted-foreground" />
        <span className="shrink-0 text-sm font-medium text-foreground">{t("customBlock.setup.title")}</span>
        <span className="min-w-0 truncate text-xs text-muted-foreground">{t("customBlock.setup.lead")}</span>
      </div>
      <div className="rounded-lg border border-border bg-card p-2">
        {/* 3 列（AI が使えないとき 2 列）。ブロックの幅が狭いと、入りきらないタイルが下の行に落ちる */}
        <div className="grid grid-cols-[repeat(auto-fit,minmax(9.5rem,1fr))] gap-2">
          {aiTile && (
            <button
              type="button"
              onClick={() => ask?.(blockId)}
              className={`${TILE} ${TILE_IDLE}`}
              data-test="customBlockTileAi"
            >
              <Sparkles size={16} strokeWidth={2} className="text-primary" />
              <span className="text-sm font-medium text-foreground">{t("customBlock.tile.ai.title")}</span>
              <span className="text-xs leading-snug text-muted-foreground">{t("customBlock.tile.ai.note")}</span>
            </button>
          )}
          <button
            type="button"
            aria-pressed={open === "html"}
            onClick={() => toggle("html")}
            className={`${TILE} ${open === "html" ? TILE_ON : TILE_IDLE}`}
            data-test="customBlockTileHtml"
          >
            <FileCode2 size={16} strokeWidth={2} className="text-muted-foreground" />
            <span className="text-sm font-medium text-foreground">{t("customBlock.tile.html.title")}</span>
            <span className="text-xs leading-snug text-muted-foreground">{t("customBlock.tile.html.note")}</span>
          </button>
          <button
            type="button"
            aria-pressed={open === "tool"}
            onClick={() => toggle("tool")}
            className={`${TILE} ${open === "tool" ? TILE_ON : TILE_IDLE}`}
            data-test="customBlockTileTool"
          >
            <Plug size={16} strokeWidth={2} className="text-muted-foreground" />
            <span className="text-sm font-medium text-foreground">{t("customBlock.tile.tool.title")}</span>
            <span className="text-xs leading-snug text-muted-foreground">{t("customBlock.tile.tool.note")}</span>
          </button>
        </div>
        {open === "html" && <HtmlSourcePicker editor={editor} blockId={blockId} loadHtml={loadHtml} materials={materials} />}
        {toolOpened && (
          <div className="mt-2 border-t border-border px-1 pt-2" hidden={open !== "tool"} data-test="customBlockToolSetup">
            {toolSetup}
          </div>
        )}
      </div>
    </div>
  );
}
