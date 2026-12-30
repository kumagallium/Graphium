// 語彙インデックスを noteIndex / mediaIndex に追従させる React フック
//
// 配線の考え方（単一の入口）:
// - ノート・Wiki の「望ましい一覧」は noteIndex（ゴミ箱・アーカイブ除外済み）から導く。
//   保存・削除・復元・アーカイブはすべて noteIndex を動かすので、そこだけ見ていれば
//   個別ハンドラにフックを撒かなくて済む（撒くと埋め込み側のように削除漏れ = orphan が出る）
// - 本文は docCache 優先で読む。起動時は ensureMediaIndex が全ノート・全 Wiki を
//   docCache に載せ終えてから走らせるので、実質 I/O ゼロで初回構築が終わる
// - 素材は mediaIndex から導く。画像 OCR / URL 抜粋はインデックスに載っている
//   テキストをそのまま、PDF は 1 件ずつ背後で抽出する（一度索引すれば次回は不要）
//
// UI は lexicalSearch.subscribe で状態を購読できる（Settings の再構築ボタン等）。

import { useEffect, useRef, useState } from "react";
import type { GraphiumDocument } from "../../lib/document-types";
import type { GraphiumIndex } from "../navigation/index-file";
import type { MediaIndex } from "../asset-browser/media-index";
import { LEGACY_OFFICE_MAX_BYTES } from "../../lib/legacy-office";
import { getActiveProvider } from "../../lib/storage/registry";
import { holdBackgroundWork } from "../../lib/background-work";
import { getInProcessBackend } from "../../lib/in-process-backend";
import { getDemoId } from "../../lib/demo/demo-mode";
import { chunkNoteDocument, chunkPlainText } from "./chunk";
import { conversationSearchChunks } from "./conversation-chunks";
import { extractWikiSections } from "../wiki/section-extract";
import { joinPageTexts } from "../booklet/page-text-format";
import { loadPageTextsStrict } from "../booklet/page-text-store";
import { ALT_CHUNK_PREFIX, desiredAssetSources, desiredNoteSources } from "./sources";
import { lexicalSearch, type DesiredSource, type LexicalStatus, type SourceLoader } from "./service";

/** noteIndex が動いてから reconcile を走らせるまでの待ち（自動保存の連打を 1 回にまとめる） */
const NOTE_RECONCILE_DEBOUNCE_MS = 1200;
/** mediaIndex が動いてから素材 reconcile を走らせるまでの待ち */
const ASSET_RECONCILE_DEBOUNCE_MS = 2500;
/**
 * 素材の抽出で、これだけ働いたら 1 回画面に譲る。元は「PDF 抽出は重いので 1 件ごと
 * 300 ms 待つ」固定待ちだったが、目的は画面を固めないことだけで、件数に比例して
 * 待つと 3 万件で 2.5 時間が待ちだけで消える。譲る間隔を時間で決める形に変えた
 */
const ASSET_YIELD_BUDGET_MS = 16;
/**
 * 素材を同時に読む件数（デスクトップ・Web）。ファイルの読み・sidecar への問い合わせ・pdfjs
 * （ワーカー）の抽出は待ち時間が大きいので重ねる。索引への追加は 1 件ずつ一覧の順に行う
 */
const ASSET_LOAD_CONCURRENCY = 3;
/** iPad・iPhone は WebView のメモリが厳しいので同時 1 件（重ねない） */
const ASSET_LOAD_CONCURRENCY_MOBILE = 1;
/**
 * 同時に読んでいる素材のバイト数の合計の上限。40 MB 級の PDF が 3 件同時に載ってメモリが
 * 跳ねるのを避ける。1 件でこれを超えるものは単独で通す。
 */
const ASSET_LOAD_MAX_BYTES = 48 * 1024 * 1024;
/**
 * 大きさが分からない素材の重さ（素材の索引の行は大きさを持たない。分かるのはリンクした素材だけ）。
 * 上限の半分にして、同時 2 件までにする。抽出の上限は 40 MB 未満なので、最悪でも 2 件ぶんで済む。
 * 1 件ずつに倒すと、ほとんどの素材で並列が効かなくなる
 */
const ASSET_UNKNOWN_SIZE_WEIGHT = ASSET_LOAD_MAX_BYTES / 2;
/** loader 1 件の制限時間。大きな PDF の抽出にかかりうる時間を見込む。超えたらその 1 件は失敗扱いで先へ進む */
const ASSET_LOADER_TIMEOUT_MS = 120_000;
/** 残りがこれ以上の素材同期の間は、ウィンドウが隠れても WebView を止めさせない */
const ASSET_HOLD_THRESHOLD = 50;
/** 抽出対象にする PDF の上限サイズ（これより大きいものは飛ばす） */
const PDF_MAX_BYTES = 40 * 1024 * 1024;

export type LexicalSyncParams = {
  /** サインイン済みか。false の間は何もしない */
  authenticated: boolean;
  /** ゴミ箱・アーカイブ除外済みのノートインデックス */
  noteIndex: GraphiumIndex | null;
  /** メディアインデックス（null = まだ構築中）。null → 非 null になった時点で全ノートが docCache に載っている */
  mediaIndex: MediaIndex | null;
  /** docCache からの取得（ノートは id、Wiki は `wiki:${id}`） */
  getCachedDoc: (key: string) => GraphiumDocument | undefined;
  /** キャッシュ優先でノートを読む */
  loadDoc: (noteId: string) => Promise<GraphiumDocument | null>;
  /** 無効化したいとき（Storybook 等） */
  disabled?: boolean;
  /**
   * 録音・動画の文字起こしを索引に載せるときに渡す（デスクトップ版だけ）。
   * - load: 素材の文字起こしを 1 本の文章にして返す。無ければ null
   * - jobs: 素材ごとの直近の文字起こしジョブの終わり方。"done" に変わった素材を読み直す
   */
  transcripts?: {
    load: (fileId: string) => Promise<string | null>;
    jobs: Readonly<Record<string, string>>;
  };
};

/** どのストレージの索引か（provider + アカウント）。見本モードは本人の local と分ける（同じ provider id なので） */
export function currentScopeKey(): string | null {
  try {
    const p = getActiveProvider();
    const email = p.getAuthState?.().userEmail ?? "";
    const demo = getDemoId();
    return `${p.id}${demo ? `@demo-${demo}` : ""}:${email}`;
  } catch {
    return null;
  }
}

/** Wiki ドキュメントをキャッシュ優先で読む（無ければプロバイダーから） */
async function loadWikiDoc(
  wikiId: string,
  getCachedDoc: (key: string) => GraphiumDocument | undefined,
): Promise<GraphiumDocument | null> {
  const cached = getCachedDoc(`wiki:${wikiId}`);
  if (cached) return cached;
  try {
    const p = getActiveProvider();
    if (!p.loadWikiFile) return null;
    return await p.loadWikiFile(wikiId);
  } catch {
    return null;
  }
}

/** PDF のテキストを抽出する（pdfjs は遅延ロード）。失敗・巨大は null */
async function extractPdfTextForIndex(fileId: string): Promise<string | null> {
  try {
    const p = getActiveProvider();
    let blob: Blob | null = null;
    if (p.readMediaBytes) {
      const bytes = await p.readMediaBytes(fileId, PDF_MAX_BYTES);
      if (!bytes) return null;
      if (bytes.byteLength >= PDF_MAX_BYTES) return null;
      blob = new Blob([bytes as BlobPart], { type: "application/pdf" });
    } else {
      const url = await p.getMediaBlobUrl(fileId);
      const res = await fetch(url);
      blob = await res.blob();
      if (blob.size >= PDF_MAX_BYTES) return null;
    }
    const { extractPdfText } = await import("../wiki/pdf-text-extractor");
    const { text } = await extractPdfText(blob);
    return text?.trim() ? text : null;
  } catch {
    return null;
  }
}

/** 素材の実体を読む。上限（PDF_MAX_BYTES）以上なら null */
async function readMediaWithinLimit(fileId: string): Promise<ArrayBuffer | null> {
  const p = getActiveProvider();
  if (p.readMediaBytes) {
    const bytes = await p.readMediaBytes(fileId, PDF_MAX_BYTES);
    if (!bytes || bytes.byteLength >= PDF_MAX_BYTES) return null;
    return new Blob([bytes as BlobPart]).arrayBuffer();
  }
  const url = await p.getMediaBlobUrl(fileId);
  const res = await fetch(url);
  const blob = await res.blob();
  return blob.size >= PDF_MAX_BYTES ? null : blob.arrayBuffer();
}

/** 旧形式の Office（.doc / .xls / .ppt）の本文を抽出する。失敗・巨大・パスワード付き・空は null */
async function extractLegacyOfficeTextForIndex(fileId: string): Promise<string | null> {
  try {
    const buf = await readMediaWithinLimit(fileId);
    if (!buf || buf.byteLength >= LEGACY_OFFICE_MAX_BYTES) return null;
    const { extractLegacyOfficeText } = await import("../../lib/legacy-office/extract");
    return extractLegacyOfficeText(new Uint8Array(buf), { forSearch: true }) || null;
  } catch {
    return null;
  }
}

/** データ素材（CSV など）と、展開されていない .xlsx の、探せる行を取り出す。失敗・巨大・空は null */
async function extractTableTextForIndex(fileId: string, mode: "data" | "xlsx"): Promise<string | null> {
  try {
    const buf = await readMediaWithinLimit(fileId);
    if (!buf) return null;
    const { delimitedSearchText, xlsxSearchText } = await import("./table-text");
    const bytes = new Uint8Array(buf);
    return (mode === "data" ? delimitedSearchText(bytes) : await xlsxSearchText(bytes)) || null;
  } catch {
    return null;
  }
}

/** Word（.docx）の本文を抽出する（mammoth は遅延ロード）。失敗・巨大・空は null */
async function extractDocxTextForIndex(fileId: string): Promise<string | null> {
  try {
    const buf = await readMediaWithinLimit(fileId);
    if (!buf) return null;
    const [mammoth, { extractDocxText }] = await Promise.all([import("mammoth"), import("../../lib/docx-text")]);
    const { value } = await extractDocxText(mammoth, { arrayBuffer: buf });
    return value?.trim() ? value : null;
  } catch {
    return null;
  }
}

/** サービスの状態を購読する（Settings の表示・再構築ボタン用） */
export function useLexicalStatus(): LexicalStatus {
  const [status, setStatus] = useState<LexicalStatus>(() => lexicalSearch.getStatus());
  useEffect(() => lexicalSearch.subscribe(setStatus), []);
  return status;
}

/**
 * 世代番号（reset のたびに増える）だけを購読する。値が同じなら React は描き直さないので、
 * 索引づくりの進捗では描き直しが起きない。アプリ本体（NoteApp）から呼ぶフックはこちらを使う —
 * useLexicalStatus だと進捗のたびに NoteApp 全体が描き直される
 */
export function useLexicalGeneration(): number {
  const [generation, setGeneration] = useState(() => lexicalSearch.getStatus().generation);
  useEffect(() => lexicalSearch.subscribe((s) => setGeneration(s.generation)), []);
  return generation;
}

export function useLexicalIndexSync(params: LexicalSyncParams): void {
  const { authenticated, noteIndex, mediaIndex, getCachedDoc, loadDoc, disabled, transcripts } = params;
  // 文字起こしが終わるたびに、その素材の番号を進める（印が変わり、その素材だけ読み直される）
  const transcriptLoadRef = useRef(transcripts?.load);
  transcriptLoadRef.current = transcripts?.load;
  const transcriptEpochs = useRef(new Map<string, number>());
  // この起動で読んで、文字起こしがまだ無かった素材（素材 → 読んだときの番号）。
  // 索引には何も残さないので、次の起動でもう一度読む（読み直しの前に終了した・同期で後から届いた、を拾う）
  const transcriptMissing = useRef(new Map<string, number>());
  const lastTranscriptJobs = useRef<Readonly<Record<string, string>>>({});
  const [transcriptRevision, setTranscriptRevision] = useState(0);
  const transcriptJobs = transcripts?.jobs;
  useEffect(() => {
    if (!transcriptJobs) return;
    let changed = false;
    for (const [fileId, status] of Object.entries(transcriptJobs)) {
      if (status === "done" && lastTranscriptJobs.current[fileId] !== "done") {
        transcriptEpochs.current.set(fileId, (transcriptEpochs.current.get(fileId) ?? 0) + 1);
        changed = true;
      }
    }
    lastTranscriptJobs.current = transcriptJobs;
    if (changed) setTranscriptRevision((n) => n + 1);
  }, [transcriptJobs]);
  const transcriptsEnabled = !!transcripts;
  // reset（再構築）で世代が進んだら reconcile をやり直す
  const generation = useLexicalGeneration();
  const getCachedDocRef = useRef(getCachedDoc);
  const loadDocRef = useRef(loadDoc);
  getCachedDocRef.current = getCachedDoc;
  loadDocRef.current = loadDoc;
  const noteIndexRef = useRef(noteIndex);
  noteIndexRef.current = noteIndex;
  const mediaIndexRef = useRef(mediaIndex);
  mediaIndexRef.current = mediaIndex;

  // 1. サインイン後にスコープを決めてロード
  const scopeKey = authenticated ? currentScopeKey() : null;
  useEffect(() => {
    if (disabled || !scopeKey) return;
    lexicalSearch.ensureLoaded(scopeKey).catch(() => {});
  }, [scopeKey, disabled]);

  // 2. ノート・Wiki: noteIndex の変化に追従（mediaIndex が出来てから = docCache が温まってから）
  useEffect(() => {
    if (disabled || !scopeKey || !noteIndex || !mediaIndex) return;
    let cancelled = false;
    // 待ち時間のあいだも「これから増える」と分かるように、先に知らせる
    const cancelExpectation = lexicalSearch.expect(desiredNoteSources(noteIndex.notes), ["note", "wiki"]);
    const timer = setTimeout(async () => {
      try {
        await lexicalSearch.ensureLoaded(scopeKey);
      } catch {
        cancelExpectation();
        return;
      }
      if (cancelled) return;
      const desired = desiredNoteSources(noteIndexRef.current?.notes ?? []);
      const titles = new Map((noteIndexRef.current?.notes ?? []).map((n) => [n.noteId, n.title] as const));
      const loader: SourceLoader = async (d: DesiredSource) => {
        const title = titles.get(d.sourceId) ?? "";
        if (d.kind === "wiki") {
          const doc = await loadWikiDoc(d.sourceId, getCachedDocRef.current);
          if (!doc) return null;
          const sections = extractWikiSections(d.sourceId, doc);
          return { kind: "wiki", sourceId: d.sourceId, title: doc.title || title, fingerprint: d.fingerprint, chunks: sections.map((s) => ({ chunkId: s.sectionId, text: s.text })) };
        }
        const doc = getCachedDocRef.current(d.sourceId) ?? (await loadDocRef.current(d.sourceId));
        if (!doc) return null;
        return { kind: "note", sourceId: d.sourceId, title: doc.title || title, fingerprint: d.fingerprint, chunks: chunkNoteDocument(doc) };
      };
      await lexicalSearch.reconcile(desired, loader, { kinds: ["note", "wiki"], delayMs: 0 });
    }, NOTE_RECONCILE_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      cancelExpectation();
    };
  }, [scopeKey, noteIndex, mediaIndex, disabled, generation]);

  // 3. 素材: mediaIndex の変化に追従（ノート側の reconcile と直列にはしない。別 kinds なので干渉しない）
  useEffect(() => {
    if (disabled || !scopeKey || !mediaIndex) return;
    let cancelled = false;
    // 背景作業の保持。effect の再実行・アンマウントでも必ず解放する（2 回呼んでも安全）
    let release: () => void = () => {};
    const cancelExpectation = lexicalSearch.expect(desiredAssetSources(mediaIndex.media).desired, ["asset"]);
    const timer = setTimeout(async () => {
      try {
        await lexicalSearch.ensureLoaded(scopeKey);
      } catch {
        cancelExpectation();
        return;
      }
      if (cancelled) return;
      const loadTranscript = transcriptLoadRef.current;
      const epochOf = (fileId: string) => transcriptEpochs.current.get(fileId) ?? 0;
      const { desired, plans, names } = desiredAssetSources(mediaIndexRef.current?.media ?? [], {
        transcriptEpoch: loadTranscript
          ? (fileId) => (transcriptMissing.current.get(fileId) === epochOf(fileId) ? null : epochOf(fileId))
          : undefined,
      });
      // いま文字起こしが終わった素材を先に読む（索引を作っている最中でも、PDF の列の後ろで待たせない）
      const justTranscribed = (d: DesiredSource) => plans.get(d.sourceId)?.mode === "transcript" && epochOf(d.sourceId) > 0;
      desired.sort((a, b) => Number(justTranscribed(b)) - Number(justTranscribed(a)));
      const loader: SourceLoader = async (d: DesiredSource) => {
        const plan = plans.get(d.sourceId);
        const name = names.get(d.sourceId) ?? "";
        if (!plan) return null;
        if (plan.mode === "inline") {
          // 別の読み（検索用）は alt 接頭辞の断片として足す。表示する文字（plan.text）の断片とは分ける
          const altChunks = plan.altText
            ? chunkPlainText(plan.altText).map((c, i) => ({ ...c, chunkId: `${ALT_CHUNK_PREFIX}${i}` }))
            : [];
          return { kind: "asset", sourceId: d.sourceId, title: name, fingerprint: d.fingerprint, chunks: [...chunkPlainText(plan.text), ...altChunks] };
        }
        if (plan.mode === "transcript") {
          const epoch = epochOf(d.sourceId);
          const transcript = loadTranscript ? await loadTranscript(d.sourceId).catch(() => null) : null;
          if (!transcript) {
            // まだ無い素材は索引に残さず、この起動のあいだは読み直さない（文字起こしが終わると番号が進んで読み直される）
            transcriptMissing.current.set(d.sourceId, epoch);
            return null;
          }
          return { kind: "asset", sourceId: d.sourceId, title: name, fingerprint: d.fingerprint, chunks: chunkPlainText(transcript) };
        }
        if (plan.mode === "pageText") {
          const entry = mediaIndexRef.current?.media.find((m) => m.fileId === d.sourceId);
          const pages = entry ? await loadPageTextsStrict(entry).catch(() => null) : null;
          // 読めなかったときは索引に残さない（欠けたまま「索引済み」にせず、次の同期で読み直す）
          if (!pages) return null;
          const text = joinPageTexts(pages);
          return { kind: "asset", sourceId: d.sourceId, title: name, fingerprint: d.fingerprint, chunks: text ? chunkPlainText(text) : [] };
        }
        if (plan.mode === "conversation") {
          const body = await getActiveProvider().loadMediaText?.(d.sourceId).catch(() => undefined);
          // 本文の無い端末（一覧だけ同期された場合など）では索引に残さない。取り込み直すと本文が戻る
          if (body === undefined) return null;
          const chunks = conversationSearchChunks(body).map((c, i) => ({ ...c, chunkId: `${ALT_CHUNK_PREFIX}${i}` }));
          return { kind: "asset", sourceId: d.sourceId, title: name, fingerprint: d.fingerprint, chunks };
        }
        const text =
          plan.mode === "docx"
            ? await extractDocxTextForIndex(d.sourceId)
            : plan.mode === "legacyOffice"
              ? await extractLegacyOfficeTextForIndex(d.sourceId)
              : plan.mode === "data" || plan.mode === "xlsx"
                ? await extractTableTextForIndex(d.sourceId, plan.mode)
              : await extractPdfTextForIndex(d.sourceId);
        // 抽出できなかった PDF / Office は「空で索引済み」にして毎回の再抽出を避ける（uploadedAt が変われば再試行）
        return { kind: "asset", sourceId: d.sourceId, title: name, fingerprint: d.fingerprint, chunks: text ? chunkPlainText(text) : [] };
      };
      // 大きな同期の間はウィンドウが隠れても止めない（終わったら必ず解放）
      // （件数は一覧全体。「これから読む件数」は索引側の判定が要るので、ここでは取っていない）
      if (desired.length >= ASSET_HOLD_THRESHOLD) release = holdBackgroundWork();
      // 読む前に分かる大きさ（リンクした素材の控え）。無いものは 1 件ずつ扱う。本体を読まない種類は 0
      const sizes = new Map((mediaIndexRef.current?.media ?? []).map((m) => [m.fileId, m.link?.size] as const));
      const weightOf = (d: DesiredSource) => {
        const mode = plans.get(d.sourceId)?.mode;
        if (mode === "inline" || mode === "transcript" || mode === "conversation" || mode === "pageText") return 0;
        return sizes.get(d.sourceId) ?? ASSET_UNKNOWN_SIZE_WEIGHT;
      };
      try {
        await lexicalSearch.reconcile(desired, loader, {
          kinds: ["asset"],
          yieldBudgetMs: ASSET_YIELD_BUDGET_MS,
          concurrency: getInProcessBackend() !== null ? ASSET_LOAD_CONCURRENCY_MOBILE : ASSET_LOAD_CONCURRENCY,
          weightOf,
          maxWeight: ASSET_LOAD_MAX_BYTES,
          loaderTimeoutMs: ASSET_LOADER_TIMEOUT_MS,
        });
      } finally {
        release();
      }
    }, ASSET_RECONCILE_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      cancelExpectation();
      release();
    };
  }, [scopeKey, mediaIndex, disabled, generation, transcriptsEnabled, transcriptRevision]);

  // 4. 終了前に未保存分を書く
  useEffect(() => {
    if (disabled) return;
    const onHide = () => {
      if (document.visibilityState === "hidden") void lexicalSearch.flush();
    };
    window.addEventListener("pagehide", onHide);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      window.removeEventListener("pagehide", onHide);
      document.removeEventListener("visibilitychange", onHide);
    };
  }, [disabled]);
}
