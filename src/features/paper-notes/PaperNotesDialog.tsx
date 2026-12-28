// 手書きを取り込むダイアログ（状態・読み取り・ノートへの書き込みを持つ container）
// 見た目は PaperNotesDialogView。読み取りは read-service、確かめる画面の状態は review-state、
// ノートへの足し方は voice-routing の apply-records と共通。
// 読み方は 2 つ: additions（印刷した紙への書き足しだけ。今までの読み方）／ page（手書きのページ全体を書き起こす）。
// 白紙のノートは聞かずに page、本文があるノートは写真が決まったあとに紙の種類（kind）を聞く

import type { MemoCreateResult } from "../mobile-capture/memo-create-result";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { t, useLocaleSubscription } from "../../i18n";
import { toGenerationLanguage } from "../../lib/language";
import { localizeAiError } from "../../lib/ai-error";
import { getActiveProvider } from "../../lib/storage/registry";
import { readMediaIndex } from "../asset-browser/media-index";
import { ensureAiGate, mediaAiBlockReason, withoutAiExcludedMedia } from "../source-trust/ai-gate";
import { CleanupMessageError } from "../meeting-recorder/cleanup-service";
import { collectAllSteps } from "../../blocks/step/view";
import { insertPaperNotes, verifyInserted } from "./insert-at-place";
import { getTableProtection } from "../table-meta/column-protection";
import { buildPaperOutline, type PaperPlaceLine } from "./outline";
import { logPaperInput } from "./paper-input-log";
import type { FlowGraphData } from "../network-graph/activity-graph-adapter";
import type { MemoGeneratedBy, MemoSourceEdge } from "../mobile-capture";
import { buildPaperFlow, buildPlanPaperFlow, type PaperBoxTarget, type PaperFlow } from "./flow";
import type { AppliedSkill } from "../skill/skill-purpose";
import { carryLineBoxes, type LineBox } from "./page-lines";
import { locatePaperPageLines, prepareImage, readPaperNotes, transcribePaperPage, type PreparedImage } from "./read-service";
import { isBlankDocument } from "./blank-note";
import { parseAiMarkdownToBlocks } from "../../blocks/remote-content/ai-insert";
import {
  exclude,
  restore,
  setCell,
  setBoxMemo,
  setEdge,
  setPlace,
  setStepMemo,
  setText,
  toBoxMemoItems,
  toEdgeMemoItems,
  toInsertItems,
  toStepMemoItems,
} from "./review-state";
import type { PaperRecord, PaperStep } from "./types";
import { PaperNotesDialogView, type PageLocating, type PaperImageOption, type PaperNotesStage, type PaperReadMode } from "./PaperNotesDialogView";
import { isPaperPhotoCandidate } from "./photo-candidates";
import { imageMimeFromName, insertBelowImageAndCollapse, type ImageTranscribeSource } from "./image-transcribe";

/** その表で、紙から値を入れない列の名前（列の保護・計算が書き込む列） */
function lockedColumnNames(editor: any, blockId: string): Set<string> | undefined {
  const p = getTableProtection(editor, blockId);
  return p ? new Set([...p.columns, ...p.calcColumns]) : undefined;
}

export type PaperNotesDialogProps = {
  open: boolean;
  onClose: () => void;
  getEditor: () => any;
  /** 開いているノートの id（入れた段落を編集履歴に残すのに使う。無ければ残さない） */
  noteId?: string | null;
  /** 入れた結果などを知らせる（呼び出し側のトーストに流す） */
  onNotify?: (message: string) => void;
  /** 写真を素材として保存する（素材の索引への登録まで含む。fm.handleUploadAsset） */
  uploadAsset?: (file: File) => Promise<{ fileId: string }>;
  /** 読み取りに足すスキル（用途 handwriting、明示したものだけ）。読み取りを始めるたびに呼ぶ。無ければ足さない */
  getSkills?: () => AppliedSkill[];
  /** 工程の図（ステップ間の矢印）の元になるグラフ。開いたときに 1 回読む。無ければ矢印は読まない */
  getFlowGraph?: () => FlowGraphData | null;
  /** 矢印（線）のメモを保存する。失敗は reject。無ければ矢印のメモは提案しない（読むだけの画面） */
  // generatedBy: 読んだ写真・モデル・直したか（メモの作り方。PROV の wasGeneratedBy）
  onCreateEdgeMemo?: (text: string, edge: MemoSourceEdge, generatedBy?: MemoGeneratedBy) => MemoCreateResult;
  /**
   * ステップのメモ（ブロックのメモ）を保存する。失敗は reject。
   * 無ければ図の箱の書き込みもステップのメモにせず、本文へ入れる
   */
  onCreateStepMemo?: (text: string, step: { blockId: string; title: string }, generatedBy?: MemoGeneratedBy) => MemoCreateResult;
  /**
   * 計画ノートの工程グラフ（表の 1 行 = 工程の箱）。開いたときに 1 回読む。箱が 1 つ以上あれば、
   * ステップの図の代わりに使う（計画ノートの印刷の末尾は工程グラフ）。無ければ今までのステップの図
   */
  getPlanFlowGraph?: () => FlowGraphData | null;
  /**
   * 工程のメモ（工程ノートのメモ、または工程ノートが無い行は計画ノートの表のブロックのメモ）を保存する。失敗は reject。
   * 無ければ工程の箱の書き込みを工程のメモにせず、本文へ入れる
   */
  onCreateBoxMemo?: (text: string, target: PaperBoxTarget, generatedBy?: MemoGeneratedBy) => MemoCreateResult;
  /**
   * ノートの中の画像（手書き）から開いたとき。写真は選ばせず、その画像をページとして書き起こす。
   * 入れる場所は画像のすぐ下で、入れたあと画像を畳む（消さない）
   */
  fromImage?: ImageTranscribeSource | null;
};

type Source = { fileId: string; name: string; blob?: Blob; mimeType?: string; prepared?: PreparedImage };

export function PaperNotesDialog({ open, onClose, getEditor, noteId, onNotify, uploadAsset, getFlowGraph, onCreateEdgeMemo, onCreateStepMemo, getPlanFlowGraph, onCreateBoxMemo, getSkills, fromImage }: PaperNotesDialogProps) {
  const language = toGenerationLanguage(useLocaleSubscription());
  const [stage, setStage] = useState<PaperNotesStage>("pick");
  const [images, setImages] = useState<PaperImageOption[]>([]);
  const [steps, setSteps] = useState<PaperStep[]>([]);
  const [outline, setOutline] = useState<PaperPlaceLine[]>([]);
  const [flow, setFlow] = useState<PaperFlow>({ edges: [], printed: false, targetOf: () => null, boxes: null, boxTarget: () => null, boxKeys: null });
  const [applying, setApplying] = useState(false);
  const applyingRef = useRef(false);
  const [pickMessage, setPickMessage] = useState("");
  const [source, setSource] = useState<Source | null>(null);
  const [photoUrl, setPhotoUrl] = useState<string | undefined>(undefined);
  const [records, setRecords] = useState<PaperRecord[]>([]);
  const [model, setModel] = useState("");
  const [fellBack, setFellBack] = useState<{ from: string; to: string } | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // 開いたときに白紙のノートか（白紙なら紙の種類は聞かず、ページ全体を読む）
  const [blank, setBlank] = useState(false);
  // 今の読み方（「もう一度」で同じ読み方をやり直す・読み取り中の文言を変える）
  const [readMode, setReadMode] = useState<PaperReadMode>("additions");
  // 手書きのページの書き起こし（Markdown）と、AI が返したままの文（直したかの判定に使う）
  const [pageText, setPageText] = useState("");
  const [pageRead, setPageRead] = useState("");
  // 書き起こしたままの各行（pageRead の行）の写真の中の位置。書き起こしを見せたあとに裏で聞く
  const [pageBoxes, setPageBoxes] = useState<LineBox[]>([]);
  const [locating, setLocating] = useState<PageLocating>("idle");
  const [errorMessage, setErrorMessage] = useState("");
  const abortRef = useRef<AbortController | null>(null);
  const photoUrlRef = useRef<string | undefined>(undefined);

  const setPhoto = useCallback((url: string | undefined) => {
    if (photoUrlRef.current?.startsWith("blob:")) URL.revokeObjectURL(photoUrlRef.current);
    photoUrlRef.current = url;
    setPhotoUrl(url);
  }, []);

  const stopAll = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
  }, []);
  useEffect(
    () => () => {
      stopAll();
      if (photoUrlRef.current?.startsWith("blob:")) URL.revokeObjectURL(photoUrlRef.current);
    },
    [stopAll],
  );

  /**
   * 開いた（保存の直前に引き直す）時点の図。印刷と同じく、計画ノートで工程グラフが印刷されるならそれ、
   * そうでなければステップの図（pdf-export/print-flow.ts の choosePrintFlow と同じ順）
   */
  const openFlow = (openSteps: PaperStep[]): PaperFlow => {
    const plan = getPlanFlowGraph ? buildPlanPaperFlow(getPlanFlowGraph()) : null;
    return plan?.printed && plan.boxes && plan.boxes.length > 0 ? plan : buildPaperFlow(getFlowGraph?.(), openSteps);
  };

  /**
   * 開いたときの図の番号を、保存の直前に作り直した図の番号へ引き直す（箱のキー＝行の安定 ID で突き合わせる）。
   * 工程グラフでないとき（ステップの図）は番号のまま。見つからなければ null（行が消えた・並びが変わって無くなった）
   */
  const remapBox = (fresh: PaperFlow, n: number): number | null => {
    if (!flow.boxKeys || !fresh.boxKeys) return flow.boxKeys || fresh.boxKeys ? null : n;
    const key = flow.boxKeys[n - 1];
    const i = key ? fresh.boxKeys.indexOf(key) : -1;
    return i >= 0 ? i + 1 : null;
  };

  // 開いたとき: ステップ（開いた時点のもの）と画像の素材（新しい順）を取る
  useEffect(() => {
    if (!open) {
      stopAll();
      return;
    }
    let cancelled = false;
    setStage("pick");
    setPickMessage("");
    setSource(null);
    setRecords([]);
    setFellBack(null);
    setSelectedId(null);
    setPageText("");
    setPageRead("");
    setPageBoxes([]);
    setLocating("idle");
    setPhoto(undefined);
    const isBlank = isBlankDocument(getEditor()?.document ?? []);
    setBlank(isBlank);
    setReadMode(isBlank ? "page" : "additions");
    const openSteps = collectAllSteps(getEditor()?.document ?? []).map((s) => ({ blockId: s.blockId, title: s.title }));
    setSteps(openSteps);
    setFlow(openFlow(openSteps));
    setApplying(false);
    applyingRef.current = false;
    setOutline(buildPaperOutline(getEditor()?.document ?? [], { lockedColumnNames: (id) => lockedColumnNames(getEditor(), id) }));
    // 「参照しない」の写真は選ばせない。印を確かめられないうちは 1 枚も出さない
    void Promise.all([readMediaIndex(), ensureAiGate().then(() => true, () => false)]).then(([index, gateOk]) => {
      if (cancelled) return;
      if (!gateOk) setPickMessage(t("trust.loadFailed"));
      const list = withoutAiExcludedMedia(index?.media ?? [])
        .filter(isPaperPhotoCandidate)
        .sort((a, b) => (a.uploadedAt < b.uploadedAt ? 1 : a.uploadedAt > b.uploadedAt ? -1 : 0));
      setImages(list);
    });
    return () => {
      cancelled = true;
    };
    // open の切り替わりだけで取り直す（getEditor は参照が変わっても意味が変わらない）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const errorText = (e: unknown) =>
    e instanceof CleanupMessageError ? e.message : t("paperNotes.failed", { reason: localizeAiError(e) });

  /** 写真（blob）を読み取りへ回す。blob が無ければ素材から取る。mode は読み方（additions / page） */
  const read = useCallback(
    async (src: Source, mode: PaperReadMode = "additions") => {
      setSource(src);
      setReadMode(mode);
      setStage("reading");
      const ac = new AbortController();
      abortRef.current = ac;
      try {
        // 送る直前に確かめる（ノートの中の画像から開いた場合は、一覧を通らない）
        const blocked = await mediaAiBlockReason(src.fileId);
        if (ac.signal.aborted) return;
        if (blocked) {
          setErrorMessage(t(blocked === "excluded" ? "trust.materialBlocked" : "trust.loadFailed"));
          setStage("error");
          return;
        }
        let blob = src.blob;
        if (!blob) {
          const url = await getActiveProvider().getMediaBlobUrl(src.fileId, src.mimeType ?? "image/jpeg");
          blob = await (await fetch(url, { signal: ac.signal })).blob();
        }
        if (ac.signal.aborted) return;
        setPhoto(URL.createObjectURL(blob));
        let image = src.prepared;
        if (!image) {
          try {
            image = await prepareImage(blob);
          } catch {
            // この環境で開けない形式（ブラウザ版の HEIC など）。AI には送らない
            if (ac.signal.aborted) return;
            setErrorMessage(t("paperNotes.cannotOpen"));
            setStage("error");
            return;
          }
        }
        if (ac.signal.aborted) return;
        if (mode === "page") {
          const page = await transcribePaperPage({ image, language, signal: ac.signal, skills: getSkills?.() });
          if (ac.signal.aborted) return;
          setPageText(page.markdown);
          setPageRead(page.markdown);
          setModel(page.model);
          setFellBack(page.fellBack);
          setPageBoxes([]);
          setLocating("running");
          setStage("pageReview");
          // 位置は待たせずに裏で聞く。取れなくても書き起こしは使えるので、エラーの画面にはしない
          void locatePaperPageLines({ image, markdown: page.markdown, signal: ac.signal }).then(
            (boxes) => {
              if (ac.signal.aborted) return;
              setPageBoxes(boxes);
              setLocating(boxes.some((b) => b !== null) ? "done" : "failed");
            },
            () => {
              if (!ac.signal.aborted) setLocating("failed");
            },
          );
          return;
        }
        const out = await readPaperNotes({
          steps,
          outline,
          image,
          language,
          signal: ac.signal,
          skills: getSkills?.(),
          // 図が印刷されていて、線のメモかステップ（工程）のメモを残せるときだけ図を送る（矢印が 0 本なら空の並び）。
          // 残せない画面では送らない（今までの読みのまま）。工程の図のときは箱の一覧も送る
          flow:
            flow.printed && (onCreateEdgeMemo || (flow.boxes ? onCreateBoxMemo : onCreateStepMemo))
              ? (onCreateEdgeMemo ? flow.edges : [])
              : null,
          canEdgeMemo: !!onCreateEdgeMemo,
          canStepMemo: !flow.boxes && !!onCreateStepMemo,
          ...(flow.boxes ? { flowBoxes: flow.boxes, canBoxMemo: !!onCreateBoxMemo } : {}),
        });
        if (ac.signal.aborted) return;
        setRecords(out.records);
        setModel(out.model);
        setFellBack(out.fellBack);
        setSelectedId(out.records.find((r) => r.kind !== "skip")?.id ?? null);
        setStage("review");
      } catch (e) {
        if (ac.signal.aborted) return;
        setErrorMessage(errorText(e));
        setStage("error");
      } finally {
        if (abortRef.current === ac) abortRef.current = null;
      }
    },
    // errorText は t だけに依存する
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [steps, outline, flow, onCreateEdgeMemo, onCreateStepMemo, onCreateBoxMemo, language, setPhoto],
  );

  // ノートの中の画像から開いたとき: 選ぶ画面を飛ばして、その画像をページとして読む。
  // read は開いた回ごとに 1 回だけ呼ぶ（read の作り直しで読み直さないよう、最新を ref 越しに呼ぶ）
  const readRef = useRef(read);
  readRef.current = read;
  const fromImageFileId = fromImage?.fileId ?? null;
  useEffect(() => {
    if (!open || !fromImage) return;
    void readRef.current(
      { fileId: fromImage.fileId, name: fromImage.name, mimeType: imageMimeFromName(fromImage.name) },
      "page",
    );
    // 開いたとき（と、別の画像に替わったとき）だけ
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, fromImageFileId]);

  /** 写真が決まったあと。白紙のノートは聞かずにページ全体を読み、本文があるノートは紙の種類を聞く */
  const decide = useCallback(
    (src: Source) => {
      if (blank) {
        void read(src, "page");
        return;
      }
      setSource(src);
      // 手元に写真があれば、種類を選ぶ画面に小さく出す（素材から選んだときは読み取りの中で取る）
      if (src.blob) setPhoto(URL.createObjectURL(src.blob));
      setStage("kind");
    },
    [blank, read, setPhoto],
  );

  // ファイルを選んだ・ドロップした: まず素材として保存し、その fileId を出どころにして読む
  const pickFile = useCallback(
    async (file: File) => {
      if (!file.type.startsWith("image/")) {
        setPickMessage(t("paperNotes.notImage"));
        return;
      }
      setPickMessage("");
      if (!uploadAsset) {
        setPickMessage(t("paperNotes.uploadFailed"));
        return;
      }
      setStage("reading");
      // 先に開けるか確かめる。開けない形式（ブラウザ版の HEIC など）は素材に保存せず、選び直してもらう
      let prepared: PreparedImage;
      try {
        prepared = await prepareImage(file);
      } catch {
        setStage("pick");
        setPickMessage(t("paperNotes.cannotOpen"));
        return;
      }
      // 素材への保存中に「やめる」・閉じるが押されたら、そのあと読み取り（AI への送信）を始めない
      const ac = new AbortController();
      abortRef.current = ac;
      let fileId: string;
      try {
        ({ fileId } = await uploadAsset(file));
      } catch {
        if (ac.signal.aborted) return;
        abortRef.current = null;
        setStage("pick");
        setPickMessage(t("paperNotes.uploadFailed"));
        return;
      }
      if (ac.signal.aborted) return;
      abortRef.current = null;
      decide({ fileId, name: file.name, blob: file, prepared });
    },
    [uploadAsset, decide],
  );

  const pickMaterial = useCallback(
    (fileId: string) => {
      const im = images.find((i) => i.fileId === fileId);
      if (im) decide({ fileId, name: im.name, mimeType: im.mimeType });
    },
    [images, decide],
  );

  // 紙の種類が選ばれた: 印刷した紙は今までの読み方、手書きのページは書き起こし
  const pickKind = useCallback(
    (kind: "printed" | "page") => {
      if (source) void read(source, kind === "page" ? "page" : "additions");
    },
    [source, read],
  );

  // 「やめる」: 読み取り中なら止めて選び直しへ
  const cancelReading = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setStage("pick");
  }, []);

  const close = useCallback(() => {
    stopAll();
    onClose();
  }, [stopAll, onClose]);

  const apply = useCallback(async () => {
    // 二度押しを防ぐ（線のメモの保存を待つ間も、本文へ重ねて入れない）
    if (applyingRef.current) return;
    applyingRef.current = true;
    setApplying(true);
    try {
      const editor = getEditor();
      const items = toInsertItems(records, outline);
      // 入れる直前に editor から探す。消えたブロックは missing に数えられる
      const result = insertPaperNotes(editor, outline, items, { lockedColumnNames: (id) => lockedColumnNames(editor, id) });
      // エディタの守りが変更を黙って捨てることがあるので、入れたあとの文書で確かめ、無いものは入れられなかった数に回す
      const checked = verifyInserted(editor, result.insertedBlocks);
      const insertedBlocks = checked.ok;
      const inserted = insertedBlocks.length;
      const missing = result.missing + checked.lost.length;
      // 入れた段落を編集履歴の素に溜める（本文には何も足さない）
      if (noteId && source) {
        for (const b of insertedBlocks) {
          const item = items.find((it) => it.recordId === b.recordId);
          logPaperInput(noteId, {
            blockId: b.id,
            sourceFileId: source.fileId,
            model,
            ...(item?.edited ? { edited: true as const } : {}),
            ...(b.cell ? { cell: { row: b.cell[0], col: b.cell[1] } } : {}),
          });
        }
      }
      // 矢印の横の書き込みは、確かめた線のメモとして 1 件ずつ保存する。
      // 線が消えていた・保存に失敗したものは入れられなかった数に足す。保存の対象は開いたときの steps の番号で引き直す
      // メモの作り方: どの写真を、どのモデルが読み、利用者が直したか（本文側の logPaperInput と同じ項目）
      const generatedBy = (edited: boolean): MemoGeneratedBy => ({
        activity: "paper-read",
        ...(source ? { sourceFileId: source.fileId } : {}),
        ...(model ? { model } : {}),
        ...(edited ? { edited: true as const } : {}),
      });
      const memoItems = toEdgeMemoItems(records);
      let memos = 0;
      let memoMissing = 0;
      // 残せなかった矢印のメモの行。確かめた文を捨てないよう、この行だけ一覧に残して閉じない
      const failedIds = new Set<string>();
      if (memoItems.length > 0) {
        const fresh = openFlow(steps);
        for (const it of memoItems) {
          const from = remapBox(fresh, it.edge.from);
          const to = remapBox(fresh, it.edge.to);
          const target = onCreateEdgeMemo && from !== null && to !== null ? fresh.targetOf(from, to) : null;
          if (!target || !onCreateEdgeMemo) {
            memoMissing += 1;
            failedIds.add(it.recordId);
            continue;
          }
          try {
            await onCreateEdgeMemo(it.text, target, generatedBy(it.edited));
            memos += 1;
          } catch {
            memoMissing += 1;
            failedIds.add(it.recordId);
          }
        }
      }
      // ステップのメモ: 保存の直前に、そのブロックがまだ文書にあるかを確かめる。無い・保存に失敗したものは入れられなかった数に足す
      const stepItems = toStepMemoItems(records);
      if (stepItems.length > 0) {
        const liveBlockIds = new Set(collectAllSteps(editor?.document ?? []).map((s) => s.blockId));
        for (const it of stepItems) {
          const target = steps[it.step - 1];
          if (!target || !onCreateStepMemo || !liveBlockIds.has(target.blockId)) {
            memoMissing += 1;
            failedIds.add(it.recordId);
            continue;
          }
          try {
            await onCreateStepMemo(it.text, target, generatedBy(it.edited));
            memos += 1;
          } catch {
            memoMissing += 1;
            failedIds.add(it.recordId);
          }
        }
      }
      // 工程のメモ: 保存の直前に、図を作り直して箱の付け先を引き直す（行が消えていれば失敗）。1 件ずつ保存する
      const boxItems = toBoxMemoItems(records);
      if (boxItems.length > 0) {
        const fresh = openFlow(steps);
        for (const it of boxItems) {
          const n = remapBox(fresh, it.box);
          const target = onCreateBoxMemo && n !== null ? fresh.boxTarget(n) : null;
          if (!target || !onCreateBoxMemo) {
            memoMissing += 1;
            failedIds.add(it.recordId);
            continue;
          }
          try {
            await onCreateBoxMemo(it.text, target, generatedBy(it.edited));
            memos += 1;
          } catch {
            memoMissing += 1;
            failedIds.add(it.recordId);
          }
        }
      }
      let message = "";
      if (inserted > 0 || memos === 0) {
        message = t("paperNotes.applied", { n: String(inserted) });
        if (missing + memoMissing > 0) message += t("paperNotes.appliedMissing", { m: String(missing + memoMissing) });
        if (memos > 0) message += t("paperNotes.appliedMemos", { k: String(memos) });
      } else {
        // メモだけのとき。本文の「0 件」は出さない
        message = t("paperNotes.appliedMemos", { k: String(memos) }).replace(/^[\s。.]+/, "");
        if (missing + memoMissing > 0) message += t("paperNotes.appliedMissing", { m: String(missing + memoMissing) });
      }
      onNotify?.(message);
      if (failedIds.size > 0) {
        // 入った行は一覧から外す（もう一度押しても本文へ重ねて入らない）。残った行は、本文の場所を選び直して入れられる
        setRecords((rs) => rs.filter((r) => failedIds.has(r.id)).map((r) => ({ ...r, edge: null, readEdge: null, stepMemo: null, readStepMemo: null, boxMemo: null, readBoxMemo: null })));
        setSelectedId(null);
        return;
      }
      close();
    } finally {
      // 途中で例外が出ても、ボタンが押せないまま固まらないようにする
      applyingRef.current = false;
      setApplying(false);
    }
  }, [getEditor, noteId, records, outline, steps, source, model, onNotify, close, getFlowGraph, onCreateEdgeMemo, onCreateStepMemo, getPlanFlowGraph, onCreateBoxMemo]);

  // 手書きのページの書き起こしをノートに入れる
  const applyPage = useCallback(() => {
    if (applyingRef.current) return;
    const markdown = pageText.trim();
    if (!markdown) return;
    applyingRef.current = true;
    setApplying(true);
    try {
      const editor = getEditor();
      let blocks: any[] = [];
      try {
        blocks = parseAiMarkdownToBlocks(editor, markdown).map((b) => ({
          ...b,
          id: typeof b?.id === "string" && b.id ? b.id : (globalThis.crypto?.randomUUID?.() ?? `paper-page-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`),
        }));
      } catch {
        blocks = [];
      }
      if (blocks.length === 0) {
        onNotify?.(t("paperNotes.pageApplyFailed"));
        return;
      }
      // 入れる直前にも白紙か見直す（開いたあとに本文が書かれていたら、置き換えずに末尾へ足す）
      const doc: any[] = editor?.document ?? [];
      const replaceAll = isBlankDocument(doc);
      try {
        // ノートの中の画像から開いたときは、画像のすぐ下に入れて画像を畳む。
        // 読んでいる写真がその画像のままのときだけ（「やめる」で別の写真を選び直したら、今までどおり）。
        // 画像がもう無ければ、今までどおり末尾（白紙なら置き換え）
        const belowImage =
          !!fromImage && source?.fileId === fromImage.fileId && insertBelowImageAndCollapse(editor, fromImage.blockId, blocks);
        if (!belowImage) {
          const run = () => {
            if (replaceAll) editor.replaceBlocks(doc, blocks);
            else editor.insertBlocks(blocks, doc[doc.length - 1], "after");
          };
          if (typeof editor.transact === "function") editor.transact(run);
          else run();
        }
      } catch {
        onNotify?.(t("paperNotes.pageApplyFailed"));
        return;
      }
      // エディタの守りが変更を黙って捨てることがあるので、入れたあとの文書で確かめる
      const checked = verifyInserted(editor, blocks.map((b) => ({ id: b.id as string, recordId: b.id as string })));
      if (checked.ok.length === 0) {
        onNotify?.(t("paperNotes.pageApplyFailed"));
        return;
      }
      if (noteId && source) {
        for (const b of checked.ok) {
          logPaperInput(noteId, {
            blockId: b.id,
            sourceFileId: source.fileId,
            model,
            ...(pageText !== pageRead ? { edited: true as const } : {}),
          });
        }
      }
      onNotify?.(t("paperNotes.pageApplied"));
      close();
    } finally {
      applyingRef.current = false;
      setApplying(false);
    }
  }, [getEditor, pageText, pageRead, noteId, source, model, onNotify, close, fromImage]);

  // 直したあとの各行の位置（書き起こしたままの行から引き継ぐ）
  const lineBoxes = useMemo(() => carryLineBoxes(pageRead, pageText, pageBoxes), [pageRead, pageText, pageBoxes]);

  // Esc で閉じる（読み取り中は「やめる」と同じ）。確かめている間は閉じない
  useEffect(() => {
    if (!open) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (stage === "reading") cancelReading();
      else if (stage !== "review" && stage !== "pageReview") close();
    };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, [open, stage, close, cancelReading]);

  if (!open) return null;
  return (
    <PaperNotesDialogView
      stage={stage}
      // 画像ブロックの「テキストにする」から開いたときは、画面に書いた手書きのこともあるので「紙の」を付けない
      title={fromImage ? t("paperNotes.title") : undefined}
      onClose={close}
      images={images}
      onPickFile={(f) => void pickFile(f)}
      onPickMaterial={pickMaterial}
      pickMessage={pickMessage}
      blank={blank}
      onPickKind={pickKind}
      readMode={readMode}
      pageText={pageText}
      onPageTextChange={setPageText}
      lineBoxes={lineBoxes}
      locating={locating}
      onCancel={cancelReading}
      photoName={source?.name}
      photoUrl={photoUrl}
      records={records}
      fellBack={fellBack}
      outline={outline}
      selectedId={selectedId}
      onSelect={setSelectedId}
      onTextChange={(id, text) => setRecords((rs) => setText(rs, id, text))}
      onPlaceChange={(id, place) => setRecords((rs) => setPlace(rs, id, place))}
      onCellChange={(id, cell) => setRecords((rs) => setCell(rs, id, cell))}
      onExclude={(id) => setRecords((rs) => exclude(rs, id))}
      onRestore={(id) => setRecords((rs) => restore(rs, id))}
      onEdgeChange={(id, edge) => setRecords((rs) => setEdge(rs, id, edge))}
      onStepMemoChange={(id, step) => setRecords((rs) => setStepMemo(rs, id, step))}
      onBoxMemoChange={(id, box) => setRecords((rs) => setBoxMemo(rs, id, box))}
      memoTargets={
        flow.printed
          ? flow.boxes
            ? { steps: false, edges: onCreateEdgeMemo ? flow.edges : [], boxes: flow.boxes.map((b) => b.title), boxMemos: !!onCreateBoxMemo }
            : { steps: !!onCreateStepMemo, edges: onCreateEdgeMemo ? flow.edges : [] }
          : undefined
      }
      steps={steps}
      applying={applying}
      onApply={() => (stage === "pageReview" ? applyPage() : void apply())}
      errorMessage={errorMessage}
      onRetry={() => source && void read(source, readMode)}
    />
  );
}
