// カスタムブロックの「自作の HTML」側（mcpApp ブロックの source === "html"）
//
// HTML は素材として保存した 1 枚（props.htmlFileId）。MCP アプリと同じ枠・同じやり取りで描く（McpAppPanel の htmlSource）。
// 画面が ui/update-model-context で { input, result } を知らせたら、ここで最新の 1 件を持ち、
// 利用者が「この結果を残す」を押したときだけブロックの input・result に保存する（勝手にノートを書き換えない）。
// 保存した result は CallToolResult の形（structuredContent）なので、「ノートに使う」はそのまま働く。
// HTML の中身のハッシュ（htmlSha256）を結果と一緒に残し、素材があとで書き換わったら分かるようにする。
// 設計は docs/internal/custom-block-design-2026-12.md。

import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { FileCode2, Save, Search, Upload } from "lucide-react";
import { getActiveProvider } from "../../lib/storage/registry";
import { getLatestMediaIndex, type MediaIndexEntry } from "../../features/asset-browser/media-index";
import { MCP_APP_OPEN_GATE_AI, savePanelHeight } from "./panel-props";
import { McpAppPanel } from "../../features/mcp-apps/McpAppPanel";
import { parsePanelHeight } from "../../features/mcp-apps/sandbox";
import { t, useLocaleSubscription } from "../../i18n";
import { isAgentConfigured } from "../../features/settings/store";
import { useOptionalAiAvailable } from "../../features/ai-assistant/store";
import type { ChatAppPanel } from "../../lib/document-types";
import {
  HTML_BLOCK_MAX_BYTES,
  htmlBlockName,
  isHtmlMaterial,
  parseHtmlBlockInput,
  safeBlockName,
  sha256Hex,
  toCallToolResult,
  utf8Bytes,
  type HtmlBlockOutput,
} from "../../features/custom-blocks/html-block";
import { groupShelf, newerVersionFor } from "../../features/custom-blocks/shelf";
import { stringifyHtmlTables, stripGraphiumTables } from "../../features/custom-blocks/html-tables";
import { isSharedBlobRef } from "../../lib/storage/shared/blob-view-registry";
import { getMcpAppUploadCallback } from "./callbacks";
import { setMcpAppVersionDraft } from "./draft";
import { loadSharedHtml } from "./shared-html";
import { McpAppAutoLoadContext } from "./auto-load";
import { tableOptionsOf, useHtmlTables, useOptionalNoteId } from "./use-html-tables";
import { HtmlTablesButton, HtmlTablesChipRow, HtmlTablesPopover } from "./html-tables-ui";
import { GRAPHIUM_TABLES_KEY } from "../../features/custom-blocks/html-tables";
import {
  CAPTION_KEEP_BUTTON,
  CUSTOM_BLOCK_FRAME,
  CustomBlockCaption,
  CustomBlockFixButton,
  McpAppBlockGate,
  McpAppExtractButton,
} from "./block-parts";

/**
 * 素材の HTML を文字として読む。読めない・HTML の素材でない・大きすぎるときは例外。
 * fileId は他人のノートから来うるので、索引で HTML の素材であることを読む前に確かめ、
 * 大きさは文字にする前に確かめる（動画などの大きな素材を文字にしない）
 */
export async function loadHtmlMaterial(fileId: string): Promise<string> {
  // 共有ノートの HTML（shared-blob:<hash>）。素材の索引には無いので、中身の hash を確かめて読む
  if (isSharedBlobRef(fileId)) return loadSharedHtml(fileId);
  const entry = getLatestMediaIndex()?.media.find((m) => m.fileId === fileId);
  if (!entry || !isHtmlMaterial(entry)) throw new Error("not an HTML material");
  const url = await getActiveProvider().getMediaBlobUrl(fileId, "text/html");
  if (!url) throw new Error("no url");
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const blob = await res.blob();
  if (blob.size > HTML_BLOCK_MAX_BYTES) throw new Error("too large");
  const text = await blob.text();
  if (utf8Bytes(text) > HTML_BLOCK_MAX_BYTES) throw new Error("too large");
  return text;
}

type Loaded = { status: "loading" } | { status: "failed" } | { status: "ready"; html: string; sha: string; name: string };

/** 自作の HTML のブロック本体 */
export function HtmlBlockView({
  props,
  editor,
  blockId,
  canEdit,
  loadHtml = loadHtmlMaterial,
  openedByParent = false,
}: {
  props: Record<string, unknown>;
  editor?: any;
  blockId?: string;
  /** 自分のノートで書き換えられるか（他人のノート・読み取り専用では「この結果を残す」を出さない） */
  canEdit: boolean;
  /** ストーリー・テスト用の差し替え */
  loadHtml?: (fileId: string) => Promise<string>;
  /** 呼び出し側の門（view.tsx）で利用者が押して開いた */
  openedByParent?: boolean;
}) {
  useLocaleSubscription();
  const autoLoad = useContext(McpAppAutoLoadContext);
  // 「AI に直してもらう」の出し分け（AI の入口のゲート。「モデル無し」と分かったら描き直して消す）
  const aiAvailable = useOptionalAiAvailable(isAgentConfigured);
  const [opened, setOpened] = useState(false);
  const fileId =typeof props.htmlFileId === "string" ? props.htmlFileId : "";
  const savedSha = typeof props.htmlSha256 === "string" ? props.htmlSha256 : "";
  const savedName = safeBlockName(props.tool);
  // 他人のノートから来うる値。形と大きさを確かめ、描くたびに読み直さない
  const savedInput = useMemo(() => parseHtmlBlockInput(props.input), [props.input]);
  const [loaded, setLoaded] = useState<Loaded>({ status: "loading" });
  const noteId = useOptionalNoteId();
  // 選びは、このノート × 枠へ読み込んだ HTML 本文の sha256（素材の htmlSha256 prop ではなく、読み込んだ文字列から計算した値）に結ぶ
  const tablesBinding = useMemo(
    () => ({ noteId, sha: loaded.status === "ready" ? loaded.sha : null }),
    [noteId, loaded],
  );
  const ht = useHtmlTables(props.htmlTables, editor, autoLoad && !!editor && !!blockId, tablesBinding);
  const [pending, setPending] = useState<HtmlBlockOutput | null>(null);
  const [keepState, setKeepState] = useState<"idle" | "done" | "failed">("idle");
  const [newerState, setNewerState] = useState<"idle" | "busy" | "failed">("idle");
  const [tablesOpen, setTablesOpen] = useState(false);
  // 渡す表は、自分のノート（autoLoad）で利用者が選んだものだけ。他人のノートでは選んであっても渡さない
  // 「開くまで読み込まない」印が付いた画面は、自分のノートでも押すまで本文を読まない
  const gated = props.openGate === MCP_APP_OPEN_GATE_AI && !opened && !openedByParent;
  const active = (autoLoad || opened) && !gated;
  // 棚に同じ名前の新しい版があるか（編集できるときだけ。勝手には切り替えず、押したときだけ下書きとして出す）。
  // 索引は更新のたびに新しい配列になるので、配列が変わったときだけ引き直す
  const indexMedia = getLatestMediaIndex()?.media;
  const newerEntry = useMemo<MediaIndexEntry | null>(
    () => (canEdit && indexMedia && fileId ? newerVersionFor(indexMedia, { htmlFileId: fileId }) : null),
    [canEdit, indexMedia, fileId],
  );

  useEffect(() => {
    if (!active || !fileId) return;
    let cancelled = false;
    setLoaded({ status: "loading" });
    // 前の HTML が知らせた結果を、新しい HTML のハッシュで残さない
    setPending(null);
    loadHtml(fileId)
      .then(async (html) => {
        const sha = await sha256Hex(html);
        const entry = getLatestMediaIndex()?.media.find((m) => m.fileId === fileId);
        if (!cancelled) setLoaded({ status: "ready", html, sha, name: htmlBlockName(html, entry?.name) });
      })
      .catch(() => {
        if (!cancelled) setLoaded({ status: "failed" });
      });
    return () => {
      cancelled = true;
    };
  }, [active, fileId, loadHtml]);

  // 枠に渡す入力は、HTML を読み込んだときのブロックの入力で固定する。
  // 「この結果を残す」で入力を書き換えても枠を開き直さない（画面の中の状態を消さない）
  const panel = useMemo<ChatAppPanel | null>(() => {
    if (loaded.status !== "ready") return null;
    // 壊れた・大きすぎる入力は空で始める
    return { server: "", tool: loaded.name, resourceUri: "", input: savedInput ?? {} };
    // 読み込み直したときだけ作り直す（props.input の変化では作り直さない）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded]);

  const htmlSource = useMemo(
    () =>
      loaded.status === "ready"
        ? {
            html: loaded.html,
            onOutput: (output: HtmlBlockOutput) => {
              // 渡した表の中身を、画面が input に混ぜて返してきても残さない（表をブロックに重複して保存しない）
              setPending({ ...output, input: stripGraphiumTables(output.input) });
              setKeepState("idle");
            },
            tables: ht.tables,
            blockLinks: ht.ids.length > 0,
          }
        : undefined,
    [loaded, ht.tables, ht.ids.length],
  );

  // 画面が知らせた中身が、残してあるものと同じなら「この結果を残す」は出さない（開き直した直後など）
  const pendingDiffers = useMemo(() => {
    if (!pending) return false;
    try {
      const savedInputText = JSON.stringify(savedInput ?? {});
      const savedResult = props.result ? JSON.stringify(JSON.parse(String(props.result))) : "";
      return (
        JSON.stringify(pending.input) !== savedInputText ||
        JSON.stringify(toCallToolResult(pending.result)) !== savedResult
      );
    } catch {
      return true;
    }
  }, [pending, savedInput, props.result]);
  const label = t("customBlock.html.label");
  const name = loaded.status === "ready" ? loaded.name : savedName || label;

  if (!active) {
    return (
      <McpAppBlockGate
        server={label}
        tool={name}
        input={savedInput ?? undefined}
        note={gated && autoLoad ? t("mcpApp.gateNoteAiHtml") : t("customBlock.html.gateNote")}
        kind="html"
        onOpen={() => setOpened(true)}
      />
    );
  }

  // 選べるのは、編集できて、ノート id と読み込んだ HTML が分かるとき（選びはこの 2 つに結ぶ）
  const canChooseTables = canEdit && !!editor && !!blockId && !!noteId && loaded.status === "ready";
  // 見出しのアイコンは、HTML が graphiumTables を使うときだけ（表を使わない HTML には出さない）。
  // 渡している表があるあいだは、行の「＋ 表」から選ぶ
  const showTablesButton =
    canChooseTables && ht.ids.length === 0 && loaded.status === "ready" && loaded.html.includes(GRAPHIUM_TABLES_KEY);
  const saveTables = (ids: string[]) => {
    if (!editor || !blockId) return;
    try {
      editor.updateBlock(blockId, { type: "mcpApp", props: { htmlTables: stringifyHtmlTables(ids, tablesBinding) } });
    } catch (err) {
      console.warn("渡す表を選べませんでした:", err);
    }
  };
  // 小窓は、押したもの（アイコンか「＋ 表」）に付けて開く。開いたときだけ、このノートの表を集める
  const tablesPopover = (align: "left" | "right") =>
    tablesOpen && canChooseTables ? (
      <HtmlTablesPopover options={tableOptionsOf(editor.document)} selected={ht.ids} onChange={saveTables} align={align} />
    ) : null;

  const onKeep = () => {
    if (!pending || !editor || !blockId || loaded.status !== "ready") return;
    try {
      editor.updateBlock(blockId, {
        type: "mcpApp",
        props: {
          input: JSON.stringify(stripGraphiumTables(pending.input)),
          result: JSON.stringify(toCallToolResult(pending.result)),
          resultOmitted: false,
          htmlSha256: loaded.sha,
          tool: loaded.name,
        },
      });
      setPending(null);
      setKeepState("done");
    } catch (err) {
      console.warn("カスタムブロックの結果を残せませんでした:", err);
      setKeepState("failed");
    }
  };

  const changed = loaded.status === "ready" && savedSha !== "" && savedSha !== loaded.sha;

  // 新しい版を読み、このブロックの下書きとして出す（「これにする」までノートには何も書かない）
  const onShowNewer = async () => {
    if (!newerEntry || !editor || !blockId || newerState === "busy") return;
    setNewerState("busy");
    try {
      const html = await loadHtml(newerEntry.fileId);
      // 新しい版の下書きは、名前の書き置きを要らない（どの HTML でもブロックにできる）
      if (!setMcpAppVersionDraft(editor, blockId, html, { fileId: newerEntry.fileId, at: newerEntry.uploadedAt, fileName: newerEntry.name })) {
        throw new Error("could not make a draft");
      }
      setNewerState("idle");
    } catch (err) {
      console.warn("新しい版を下書きにできませんでした:", err);
      setNewerState("failed");
    }
  };

  return (
    <div className="w-full" contentEditable={false} data-test="customBlockHtml">
      <CustomBlockCaption
        kind="html"
        name={name}
        label={label}
        changed={changed}
        newer={
          newerEntry && editor && blockId
            ? { label: t("customBlock.newer.label"), onClick: () => void onShowNewer(), disabled: newerState === "busy" }
            : undefined
        }
      >
        {showTablesButton && (
          <HtmlTablesButton
            open={tablesOpen}
            onClick={() => setTablesOpen((o) => !o)}
            onClose={() => setTablesOpen(false)}
            popover={tablesPopover("right")}
          />
        )}
        {newerState === "failed" && <span role="alert">{t("customBlock.newer.failed")}</span>}
        {canEdit && pendingDiffers && (
          <button
            type="button"
            onClick={onKeep}
            title={t("customBlock.html.keepHint")}
            className={CAPTION_KEEP_BUTTON}
            data-test="customBlockKeep"
          >
            <Save size={10} strokeWidth={2} />
            {t("customBlock.html.keep")}
          </button>
        )}
        {keepState === "done" && <span role="status">{t("customBlock.html.kept")}</span>}
        {keepState === "failed" && <span role="alert">{t("customBlock.html.keepFailed")}</span>}
        {canEdit && editor && blockId && (
          <McpAppExtractButton props={props} tool={name} editor={editor} blockId={blockId} imageOverride={null} />
        )}
        {canEdit && editor && blockId && fileId && loaded.status === "ready" && (
          <CustomBlockFixButton
            editor={editor}
            blockId={blockId}
            htmlFileId={fileId}
            name={name}
            aiAvailable={aiAvailable}
          />
        )}
      </CustomBlockCaption>
      <HtmlTablesChipRow
        items={ht.items}
        canEdit={canChooseTables}
        open={tablesOpen}
        onAdd={() => setTablesOpen((o) => !o)}
        onClose={() => setTablesOpen(false)}
        onRemove={(id) => saveTables(ht.ids.filter((x) => x !== id))}
        popover={tablesPopover("left")}
      />
      <div className={CUSTOM_BLOCK_FRAME}>
        {loaded.status === "loading" && <div className="text-xs text-muted-foreground">{t("customBlock.html.loading")}</div>}
        {loaded.status === "failed" && (
          <div className="text-xs text-muted-foreground" role="note">
            {t("customBlock.html.loadFailed")}
          </div>
        )}
        {panel && htmlSource && <McpAppPanel
            panel={panel}
            htmlSource={htmlSource}
            fill
            savedHeight={parsePanelHeight(props.panelHeight)}
            onHeightChange={savePanelHeight(editor, blockId)}
          />}
      </div>
    </div>
  );
}

/** 一覧の 1 件（名前ごとの最新の版。at は素材を置いた日時で、索引に無ければ空。versions は版の数） */
export type HtmlMaterialItem = {
  fileId: string;
  name: string;
  at?: string;
  versions?: number;
  /** 古い版（新しい順。「{n} 版」を押すと行の下に開く） */
  older?: { fileId: string; at?: string }[];
};

/** 検索欄と件数を出す件数（これ未満は、見渡せるので出さない） */
export const HTML_PICKER_SEARCH_MIN = 6;
/** 絞り込んだあとに描く行数の上限（素材が多くても描画を重くしない） */
const HTML_PICKER_MAX_ROWS = 200;

/**
 * 素材の索引から、自作の HTML として使える素材を、名前ごとに最新の版だけ（新しい順。
 * 置いた日時が同じ・無いものは索引の後ろにあるほうを新しいとみなす。しまった素材は出さない）
 */
function htmlMaterials(): HtmlMaterialItem[] {
  return groupShelf(getLatestMediaIndex()?.media ?? []).map((g) => ({
    fileId: g.latest.fileId,
    name: g.name,
    at: g.latest.uploadedAt,
    versions: g.versions.length,
    older: g.versions.slice(1).map((v) => ({ fileId: v.fileId, at: v.uploadedAt })),
  }));
}

/** 一覧の右端の日時（「12/08 11:52」）。読めない日時は出さない */
function formatMaterialAt(iso: string | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const two = (n: number) => String(n).padStart(2, "0");
  return `${two(d.getMonth() + 1)}/${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
}

/**
 * 準備画面の「自作の HTML」の中身。素材の HTML を選ぶか、HTML ファイルを選んで素材に保存する。
 * 選んだら、ブロックを source="html" にする（名前とハッシュも入れる）。
 * 素材が多いときだけ（6 件以上）、名前で探す欄と件数を出し、一覧は中でスクロールする
 */
export function HtmlSourcePicker({
  editor,
  blockId,
  loadHtml = loadHtmlMaterial,
  materials,
}: {
  editor: any;
  blockId: string;
  loadHtml?: (fileId: string) => Promise<string>;
  /** ストーリー・テスト用の差し替え */
  materials?: HtmlMaterialItem[];
}) {
  useLocaleSubscription();
  const [state, setState] = useState<"idle" | "busy" | "failed" | "tooLarge">("idle");
  const [query, setQuery] = useState("");
  // 古い版を開いている行（名前）
  const [expanded, setExpanded] = useState<string | null>(null);
  const list = useMemo(() => materials ?? htmlMaterials(), [materials]);
  const upload = getMcpAppUploadCallback(editor);
  const fileRef = useRef<HTMLInputElement>(null);
  const showSearch = list.length >= HTML_PICKER_SEARCH_MIN;
  const shown = useMemo(() => {
    const q = showSearch ? query.trim().toLowerCase() : "";
    return q ? list.filter((m) => m.name.toLowerCase().includes(q)) : list;
  }, [list, query, showSearch]);

  const use = async (fileId: string, html: string, fileName?: string) => {
    const sha = await sha256Hex(html);
    editor.updateBlock(blockId, {
      type: "mcpApp",
      props: {
        source: "html",
        htmlFileId: fileId,
        htmlSha256: sha,
        tool: htmlBlockName(html, fileName),
        server: "",
        resourceUri: "",
        input: "{}",
        result: "",
        resultOmitted: false,
        snapshotFileId: "",
        aiFill: "",
        // 別の HTML に替えたら、前の高さは持ち越さない
        panelHeight: "",
      },
    });
  };

  const pickMaterial = async (fileId: string, name: string) => {
    setState("busy");
    try {
      await use(fileId, await loadHtml(fileId), name);
      setState("idle");
    } catch {
      setState("failed");
    }
  };

  const pickFile = async (file: File | undefined) => {
    if (!file || !upload) return;
    if (file.size > HTML_BLOCK_MAX_BYTES) {
      setState("tooLarge");
      return;
    }
    setState("busy");
    try {
      const html = await file.text();
      const typed = file.type === "text/html" ? file : new File([html], file.name, { type: "text/html" });
      const { fileId } = await upload(typed);
      await use(fileId, html, file.name);
      setState("idle");
    } catch {
      setState("failed");
    }
  };

  return (
    <div className="mt-2 border-t border-border px-1 pt-2 text-xs" data-test="customBlockHtmlPicker">
      <div className="flex items-center gap-2">
        <span className="text-muted-foreground">{t("customBlock.picker.title")}</span>
        {upload && (
          <>
            <input
              ref={fileRef}
              type="file"
              accept=".html,.htm,text/html"
              className="hidden"
              onChange={(e) => {
                void pickFile(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
            <button
              type="button"
              disabled={state === "busy"}
              onClick={() => fileRef.current?.click()}
              className="ml-auto flex items-center gap-1 rounded-lg border border-border px-2 py-1 text-xs text-foreground transition-colors hover:bg-muted disabled:opacity-60"
            >
              <Upload size={12} strokeWidth={2} />
              {t("customBlock.picker.upload")}
            </button>
          </>
        )}
      </div>
      {state === "busy" && <div className="mt-1 text-muted-foreground">{t("customBlock.picker.busy")}</div>}
      {state === "failed" && (
        <div className="mt-1" role="alert">
          {t("customBlock.picker.failed")}
        </div>
      )}
      {state === "tooLarge" && (
        <div className="mt-1" role="alert">
          {t("customBlock.picker.tooLarge")}
        </div>
      )}
      {list.length === 0 ? (
        <div className="mt-2 text-muted-foreground">{t("customBlock.picker.none")}</div>
      ) : (
        <>
          {showSearch && (
            <div className="mt-2 flex items-center gap-2">
              <div className="relative min-w-0 flex-1">
                <Search size={12} strokeWidth={2} className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-muted-foreground" />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={t("customBlock.picker.search")}
                  aria-label={t("customBlock.picker.search")}
                  className="w-full rounded-md border border-border bg-background py-1 pl-7 pr-2 text-xs text-foreground"
                  data-test="customBlockHtmlSearch"
                />
              </div>
              <span className="shrink-0 text-[11px] text-muted-foreground" data-test="customBlockHtmlCount">
                {t(shown.length === 1 ? "customBlock.picker.count.one" : "customBlock.picker.count", { n: String(shown.length) })}
              </span>
            </div>
          )}
          <div className="mt-2 max-h-44 space-y-0.5 overflow-y-auto" data-test="customBlockHtmlList">
            {shown.length === 0 ? (
              <div className="px-2 py-1 text-muted-foreground">{t("customBlock.picker.noMatch")}</div>
            ) : (
              shown.slice(0, HTML_PICKER_MAX_ROWS).map((m) => (
                <div key={m.fileId}>
                  <div className="flex items-center rounded-md hover:bg-muted">
                    <button
                      type="button"
                      disabled={state === "busy"}
                      onClick={() => void pickMaterial(m.fileId, m.name)}
                      className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1 text-left text-[13px] text-foreground disabled:opacity-60"
                    >
                      <FileCode2 size={13} strokeWidth={2} className="shrink-0 text-muted-foreground" />
                      <span className="min-w-0 truncate">{m.name}</span>
                      <span className="ml-auto shrink-0 text-[11px] text-muted-foreground">{formatMaterialAt(m.at)}</span>
                    </button>
                    {(m.versions ?? 1) >= 2 && (m.older?.length ?? 0) > 0 && (
                      <button
                        type="button"
                        aria-expanded={expanded === m.name}
                        onClick={() => setExpanded(expanded === m.name ? null : m.name)}
                        className="mr-1 shrink-0 rounded px-1 text-[11px] text-muted-foreground hover:text-foreground"
                        data-test="customBlockHtmlVersions"
                      >
                        {t("customBlock.picker.versions", { n: String(m.versions) })}
                      </button>
                    )}
                  </div>
                  {expanded === m.name &&
                    m.older?.map((o) => (
                      <button
                        key={o.fileId}
                        type="button"
                        disabled={state === "busy"}
                        onClick={() => void pickMaterial(o.fileId, m.name)}
                        className="flex w-full items-center gap-2 rounded-md py-1 pl-7 pr-2 text-left text-[12px] text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-60"
                        data-test="customBlockHtmlOlder"
                      >
                        {formatMaterialAt(o.at) || o.fileId}
                      </button>
                    ))}
                </div>
              ))
            )}
            {shown.length > HTML_PICKER_MAX_ROWS && (
              <div className="px-2 py-1 text-muted-foreground" data-test="customBlockHtmlMore">
                {t("customBlock.picker.more", { n: String(shown.length - HTML_PICKER_MAX_ROWS) })}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
