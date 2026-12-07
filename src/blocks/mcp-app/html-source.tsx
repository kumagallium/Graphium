// カスタムブロックの「自作の HTML」側（mcpApp ブロックの source === "html"）
//
// HTML は素材として保存した 1 枚（props.htmlFileId）。MCP アプリと同じ枠・同じやり取りで描く（McpAppPanel の htmlSource）。
// 画面が ui/update-model-context で { input, result } を知らせたら、ここで最新の 1 件を持ち、
// 利用者が「この結果を残す」を押したときだけブロックの input・result に保存する（勝手にノートを書き換えない）。
// 保存した result は CallToolResult の形（structuredContent）なので、「ノートに使う」はそのまま働く。
// HTML の中身のハッシュ（htmlSha256）を結果と一緒に残し、素材があとで書き換わったら分かるようにする。
// 設計は docs/internal/custom-block-design-2026-12.md。

import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { getActiveProvider } from "../../lib/storage/registry";
import { getLatestMediaIndex } from "../../features/asset-browser/media-index";
import { McpAppPanel } from "../../features/mcp-apps/McpAppPanel";
import { t, useLocaleSubscription } from "../../i18n";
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
import { getMcpAppUploadCallback } from "./callbacks";
import { McpAppAutoLoadContext } from "./auto-load";
import { McpAppBlockGate, McpAppExtractButton } from "./block-parts";

/**
 * 素材の HTML を文字として読む。読めない・HTML の素材でない・大きすぎるときは例外。
 * fileId は他人のノートから来うるので、索引で HTML の素材であることを読む前に確かめ、
 * 大きさは文字にする前に確かめる（動画などの大きな素材を文字にしない）
 */
export async function loadHtmlMaterial(fileId: string): Promise<string> {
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
}: {
  props: Record<string, unknown>;
  editor?: any;
  blockId?: string;
  /** 自分のノートで書き換えられるか（他人のノート・読み取り専用では「この結果を残す」を出さない） */
  canEdit: boolean;
  /** ストーリー・テスト用の差し替え */
  loadHtml?: (fileId: string) => Promise<string>;
}) {
  useLocaleSubscription();
  const autoLoad = useContext(McpAppAutoLoadContext);
  const [opened, setOpened] = useState(false);
  const fileId = typeof props.htmlFileId === "string" ? props.htmlFileId : "";
  const savedSha = typeof props.htmlSha256 === "string" ? props.htmlSha256 : "";
  const savedName = safeBlockName(props.tool);
  // 他人のノートから来うる値。形と大きさを確かめ、描くたびに読み直さない
  const savedInput = useMemo(() => parseHtmlBlockInput(props.input), [props.input]);
  const [loaded, setLoaded] = useState<Loaded>({ status: "loading" });
  const [pending, setPending] = useState<HtmlBlockOutput | null>(null);
  const [keepState, setKeepState] = useState<"idle" | "done" | "failed">("idle");
  const active = autoLoad || opened;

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
              setPending(output);
              setKeepState("idle");
            },
          }
        : undefined,
    [loaded],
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
        note={t("customBlock.html.gateNote")}
        onOpen={() => setOpened(true)}
      />
    );
  }

  const onKeep = () => {
    if (!pending || !editor || !blockId || loaded.status !== "ready") return;
    try {
      editor.updateBlock(blockId, {
        type: "mcpApp",
        props: {
          input: JSON.stringify(pending.input),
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

  return (
    <div className="w-full rounded-md border border-border p-2" contentEditable={false} data-test="customBlockHtml">
      <div className="mb-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
        <span>
          {name} · {label}
        </span>
        {canEdit && pendingDiffers && (
          <button
            type="button"
            onClick={onKeep}
            title={t("customBlock.html.keepHint")}
            className="underline hover:text-foreground"
            data-test="customBlockKeep"
          >
            {t("customBlock.html.keep")}
          </button>
        )}
        {keepState === "done" && <span role="status">{t("customBlock.html.kept")}</span>}
        {keepState === "failed" && <span role="alert">{t("customBlock.html.keepFailed")}</span>}
        {canEdit && editor && blockId && (
          <McpAppExtractButton props={props} tool={name} editor={editor} blockId={blockId} imageOverride={null} />
        )}
      </div>
      {changed && (
        <div className="mb-1 text-xs text-muted-foreground" role="note">
          {t("customBlock.html.changed")}
        </div>
      )}
      {loaded.status === "loading" && <div className="text-xs text-muted-foreground">{t("customBlock.html.loading")}</div>}
      {loaded.status === "failed" && (
        <div className="text-xs text-muted-foreground" role="note">
          {t("customBlock.html.loadFailed")}
        </div>
      )}
      {panel && htmlSource && <McpAppPanel panel={panel} htmlSource={htmlSource} />}
    </div>
  );
}

/** 素材の索引から、自作の HTML として使える素材（新しい順） */
function htmlMaterials(): { fileId: string; name: string }[] {
  const media = getLatestMediaIndex()?.media ?? [];
  return media
    .filter((m) => isHtmlMaterial(m))
    .map((m) => ({ fileId: m.fileId, name: m.name || m.fileId }))
    .reverse()
    .slice(0, 50);
}

/**
 * 設定の状態に出す「自作の HTML を使う」。素材の HTML を選ぶか、HTML ファイルを選んで素材に保存する。
 * 選んだら、ブロックを source="html" にする（名前とハッシュも入れる）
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
  materials?: { fileId: string; name: string }[];
}) {
  useLocaleSubscription();
  const [state, setState] = useState<"idle" | "busy" | "failed" | "tooLarge">("idle");
  const list = useMemo(() => materials ?? htmlMaterials(), [materials]);
  const upload = getMcpAppUploadCallback(editor);
  const fileRef = useRef<HTMLInputElement>(null);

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
    <div className="mb-2 border-b border-border pb-2 text-xs" data-test="customBlockHtmlPicker">
      <div className="mb-1 text-muted-foreground">{t("customBlock.picker.title")}</div>
      {list.length > 0 ? (
        <ul className="mb-1 flex flex-wrap gap-1">
          {list.map((m) => (
            <li key={m.fileId}>
              <button
                type="button"
                disabled={state === "busy"}
                onClick={() => void pickMaterial(m.fileId, m.name)}
                className="rounded border border-border px-2 py-0.5 text-foreground hover:bg-muted disabled:opacity-60"
              >
                {m.name}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <div className="mb-1 text-muted-foreground">{t("customBlock.picker.none")}</div>
      )}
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
            className="rounded border border-border px-2 py-0.5 text-foreground hover:bg-muted disabled:opacity-60"
          >
            {t("customBlock.picker.upload")}
          </button>
        </>
      )}
      {state === "busy" && <span className="ml-2 text-muted-foreground">{t("customBlock.picker.busy")}</span>}
      {state === "failed" && (
        <span className="ml-2" role="alert">
          {t("customBlock.picker.failed")}
        </span>
      )}
      {state === "tooLarge" && (
        <span className="ml-2" role="alert">
          {t("customBlock.picker.tooLarge")}
        </span>
      )}
    </div>
  );
}
