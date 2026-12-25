// 投入口の実行器（純関数）
//
// classify → Markdown インポート → 素材アップロードの順に処理を進める。
// UI に依存しない形にして、IntakeModal の running/done 表示や useIntake から
// 同じロジックを呼べるようにする。

import { classifyIntakeFiles } from "./classify";
import { commonRootOf, folderOf } from "./folders";
import type { IntakeFile, IntakeSelectionExtra } from "./types";
import type { BulkOcrTarget } from "../media-ocr";
import { ocrTargetOfUploaded } from "../media-ocr/upload-ocr-target";
import type { MediaIndexEntry } from "../asset-browser/media-index";
import { ownGet, ownSet } from "../../lib/own-table";
import { MAX_HASH_BYTES } from "../asset-browser/dedupe";

/**
 * path から拡張子を取り出す（小文字・ドット付き。例: ".pptx"）。
 * ドット始まりのパス（.obsidian/app.json 等）は先頭のドットではなく、
 * 中のファイル名（app.json）の拡張子を数える。拡張子が無ければ "(none)"
 */
function extOf(path: string): string {
  const base = path.split("/").pop() ?? path;
  const dotIndex = base.lastIndexOf(".");
  // dotIndex <= 0 は「拡張子が無い」（隠しファイル自体の . は拡張子ではない）
  if (dotIndex <= 0) return "(none)";
  return base.slice(dotIndex).toLowerCase();
}

/** Markdown インポート（importMarkdown 実装）が返す結果 */
export type MarkdownImportResult = {
  created: number;
  /** 中身が同じファイルが既にノートとして存在し、新規作成せず既存ノートを使い回した件数 */
  existing: number;
  linksResolved: number;
  linksUnresolved: number;
  failed: string[];
  lastNewId: string | null;
  /**
   * 新規作成したノートの ID 一覧（existing で使い回したノートは含まない）。
   * 完了画面の「まとめてナレッジ化」が対象を特定するために使う
   */
  createdIds: string[];
};

/** 投入口全体の進捗（notes + materials を合算した done/total） */
export type IntakeProgress = {
  done: number;
  total: number;
  current?: string;
  failed: string[];
  /** 済んだ分のバイト数（size が分かるファイルだけ足す）。残り時間の見積もりに使う */
  doneBytes?: number;
  /** 全体のバイト数（size が分かるファイルだけ足す）。1 件も分からなければ付けない */
  totalBytes?: number;
};

export type IntakeDeps = {
  /**
   * notes を Graphium ノートとして取り込む。onProgress は notes 内の進捗
   * （done/total は notes 件数基準）。ctx.allFiles は classify 前の全ファイル
   * （notes + materials + skipped）で、Markdown 内の画像参照（![[img.png]] 等）を
   * 同じフォルダの他ファイルから解決するために使う。
   */
  importMarkdown: (
    files: IntakeFile[],
    onProgress: (p: IntakeProgress) => void,
    ctx: {
      allFiles: IntakeFile[];
      folderOf: (file: IntakeFile) => string | undefined;
      /**
       * ctx.allFiles に含まれる IntakeFile の実体を読む（getFile() の結果を返す）。
       * Markdown が参照する埋め込み画像（![[fig.png]]）は classifyIntakeFiles で
       * materials 側にも分類されるため、この画像は「本文の画像解決」と
       * 「素材としての登録（materials ループ）」の 2 経路から読まれる。
       * runIntake 側の共有キャッシュを経由することで、同じ IntakeFile への
       * getFile() 呼び出しを取り込み全体で 1 回に抑える
       * （ネイティブ走査では getFile() 呼び出し = ファイル読み込みそのもの＝
       * NAS ならネットワーク往復そのものなので、二重読みは実害になる）
       */
      readFile: (file: IntakeFile) => Promise<File>;
    },
  ) => Promise<MarkdownImportResult>;
  /**
   * 素材を 1 件アップロードする。戻り値の duplicate が true なら
   * 「新規登録ではなく既存の素材を返した」ことを表す（materialsExisting の集計に使う）。
   * entry は登録された（または既存の）素材そのもの — OCR 対象の判定（画像かどうか・
   * 既に読み取り済みか）に使う
   */
  /**
   * 保存先の空き（バイト）。分からなければ null。渡すと、空きが少なくなったところで
   * 素材の取り込みを止める（デスクトップ版だけ。ブラウザ版は調べられない）
   */
  freeBytes?: () => Promise<number | null>;
  uploadAsset: (
    file: File,
  ) => Promise<{ fileId?: string; entry?: MediaIndexEntry; duplicate?: boolean } | void | unknown>;
  /**
   * 素材のフォルダ（noteContexts）を差し替える。既にフォルダを持つ素材には
   * 呼ばない（尊重する）が、登録済みでもフォルダが無い素材には呼ぶ。
   * 失敗しても取り込み自体は続行する
   */
  setAssetFolder?: (fileId: string, folder: string) => Promise<void> | void;
  /**
   * まだ展開していない PowerPoint (.pptx) / Excel (.xlsx) を展開して
   * 派生素材（画像・CSV）を登録する。素材登録後、新規登録の pptx / xlsx には
   * 常に呼ぶ。既存（duplicate）は `isOfficeExpanded` が false のときだけ呼ぶ
   * （裏 OCR が「既存でも ocrText が無ければ対象にする」のと同じ考え方で、
   * 「まだ取り出していないものは、取り込みからでも素材の詳細からでも取り出せる」
   * という規則をここでも満たす）。失敗しても取り込み自体は続行する（warn するだけ）
   */
  expandOffice?: (file: File, fileId: string) => Promise<{ derived: number; skipped: number; truncated?: number }>;
  /**
   * 既存（duplicate）の素材が既に展開済みかどうかを判定する。
   * 渡されない場合は従来どおり新規登録のときだけ expandOffice を呼ぶ。
   */
  isOfficeExpanded?: (fileId: string) => boolean;
  /**
   * 実行の前後で索引の書き込みをまとめる入口。begin は実行の最初、end は afterRun の前
   * （または例外・停止のとき finally）に 1 回だけ呼ぶ。end が最後の書き残しを保存する
   */
  beginBatch?: () => void;
  endBatch?: () => Promise<void> | void;
  /**
   * 大きいファイル（MAX_HASH_BYTES 超 = ハッシュも解析もしない）を、中身を読まずに
   * uploadAsset へ渡せる File にする。できないときは null（従来どおり読む）
   */
  openWithoutReading?: (file: IntakeFile) => File | null;
  /** 全件終了後に 1 回だけ呼ぶ（インデックス再構築など） */
  afterRun?: () => Promise<void> | void;
};

export type IntakeOutcome = {
  notes: number;
  /**
   * notes とは別カウント: 中身が同じファイルが既に取り込み済みのノートとして
   * 存在し、新規作成せず既存ノートを使い回した件数（notes には含まれない。
   * 素材の materialsExisting は「アップロード扱いにした件数の内数」だが、
   * こちらはそもそも作成しないので notes の外側になる）
   */
  notesExisting: number;
  materials: number;
  /** materials のうち、新規登録ではなく既に登録済みだった件数（materials ⊇ materialsExisting） */
  materialsExisting: number;
  linksResolved: number;
  linksUnresolved: number;
  failed: string[];
  skipped: number;
  /** 対象外ファイルの内訳。キーは拡張子（小文字・ドット付き、無ければ "(none)"） */
  skippedByExt: Record<string, number>;
  lastNewId: string | null;
  /**
   * 今回新規作成したノートの ID 一覧（既存ノートを使い回した分は含まない）。
   * 完了画面の「まとめてナレッジ化」が対象を特定するために使う
   */
  createdNoteIds: string[];
  /**
   * 今回取り込んだ素材の fileId 一覧（既に登録済みだった素材も含む）。
   * 完了画面の「開く」「ナレッジ化」が対象を特定するために使う。
   * 同じファイルを入れ直したときも、入れたものに対して次の操作を出したいので
   * 登録済みを外さない（ナレッジ化済みで変わっていないものは、ナレッジ化の側が外す）
   */
  mediaFileIds: string[];
  /** フォルダを付けたファイルの「異なるフォルダ数」（ノート・素材あわせて重複なし） */
  folders: number;
  /**
   * 文字がまだ読めていない画像素材（新規登録、または既存でも ocrText が無いもの）。
   * 取り込み完了後、裏で順に OCR を回すための対象リスト
   */
  ocrTargets: BulkOcrTarget[];
  /** PowerPoint / Excel の展開で追加登録された派生素材（画像・CSV）の合計件数 */
  officeDerived: number;
  /** PowerPoint の展開で変換できずに捨てられた画像（EMF/WMF/TIFF 変換失敗等）の合計件数 */
  officeSkipped: number;
  /** Excel の展開で、上限のために下の行・後ろのシートを切ったシートの合計件数 */
  officeTruncated?: number;
  /** 保存先の空きが少なくなって止めたとき、取り込まなかった素材の件数 */
  stoppedForSpace?: number;
};

/**
 * 2 回分の IntakeOutcome を 1 つに畳む。実行中に次のバッチが積まれたとき、
 * バッチごとの結果を合算して最終的な done を 1 回だけ出すために使う。
 * notes / materials / materialsExisting / linksResolved / linksUnresolved / skipped は
 * 加算、skippedByExt はキーごとに加算、failed は連結、lastNewId は後勝ち
 * （新しい方が null なら前を保つ）。
 * folders は本来「異なるフォルダ数」の集合和だが、この関数は集合を持たず件数しか
 * 持たないため、加算で近似する（バッチをまたいで同じフォルダ名が使われていても
 * 別カウントとして足してしまう）。復元レポートの目安表示なので許容する
 */
export function mergeOutcome(a: IntakeOutcome, b: IntakeOutcome): IntakeOutcome {
  const skippedByExt: Record<string, number> = { ...a.skippedByExt };
  for (const [ext, count] of Object.entries(b.skippedByExt)) {
    ownSet(skippedByExt, ext, (ownGet(skippedByExt, ext) ?? 0) + count);
  }
  return {
    notes: a.notes + b.notes,
    notesExisting: a.notesExisting + b.notesExisting,
    materials: a.materials + b.materials,
    materialsExisting: a.materialsExisting + b.materialsExisting,
    linksResolved: a.linksResolved + b.linksResolved,
    linksUnresolved: a.linksUnresolved + b.linksUnresolved,
    failed: [...a.failed, ...b.failed],
    skipped: a.skipped + b.skipped,
    skippedByExt,
    lastNewId: b.lastNewId ?? a.lastNewId,
    createdNoteIds: [...a.createdNoteIds, ...b.createdNoteIds],
    mediaFileIds: [...a.mediaFileIds, ...b.mediaFileIds],
    folders: a.folders + b.folders,
    ocrTargets: [...a.ocrTargets, ...b.ocrTargets],
    officeDerived: a.officeDerived + b.officeDerived,
    officeSkipped: a.officeSkipped + b.officeSkipped,
    ...(a.officeTruncated !== undefined || b.officeTruncated !== undefined
      ? { officeTruncated: (a.officeTruncated ?? 0) + (b.officeTruncated ?? 0) }
      : {}),
    ...(a.stoppedForSpace !== undefined || b.stoppedForSpace !== undefined
      ? { stoppedForSpace: (a.stoppedForSpace ?? 0) + (b.stoppedForSpace ?? 0) }
      : {}),
  };
}

/** 保存先の空きを確かめ直す間隔（素材の件数） */
const SPACE_CHECK_EVERY = 25;
/** 保存先に残しておく空き。これを割り込む素材は入れずに止める（2 GiB） */
export const SPACE_RESERVE_BYTES = 2 * 1024 ** 3;

/** PowerPoint (.pptx) / Excel (.xlsx) か（拡張子判定。旧形式 .ppt/.xls は対象外） */
function isExpandableOfficeFile(fileName: string): boolean {
  const lower = fileName.toLowerCase();
  return lower.endsWith(".pptx") || lower.endsWith(".xlsx");
}

/**
 * 投入口の実行本体。classify → notes（importMarkdown）→ materials（uploadAsset）
 * の順で処理し、進捗を全体の done/total に写像して onProgress に流す。
 */
export async function runIntake(
  files: IntakeFile[],
  deps: IntakeDeps,
  onProgress: (p: IntakeProgress) => void,
  extra?: IntakeSelectionExtra,
): Promise<IntakeOutcome> {
  // 実行中は索引の書き込みをまとめる。終わり・停止・例外のどれでも 1 回は書く（finally）。
  // afterRun（一覧の再読込）が最新の索引を見られるよう、afterRun の前にも閉じる（二重には閉じない）
  let batchEnded = false;
  const endBatchOnce = async () => {
    if (batchEnded) return;
    batchEnded = true;
    try {
      await deps.endBatch?.();
    } catch (err) {
      console.warn("[intake] 素材の索引の最終保存に失敗:", err);
    }
  };
  deps.beginBatch?.();
  try {
    const afterRun = deps.afterRun;
    return await runIntakeBody(
      files,
      afterRun ? { ...deps, afterRun: async () => { await endBatchOnce(); await afterRun(); } } : deps,
      onProgress,
      extra,
    );
  } finally {
    await endBatchOnce();
  }
}

async function runIntakeBody(
  files: IntakeFile[],
  deps: IntakeDeps,
  onProgress: (p: IntakeProgress) => void,
  extra?: IntakeSelectionExtra,
): Promise<IntakeOutcome> {
  const { notes, materials, skipped } = classifyIntakeFiles(files);
  const total = notes.length + materials.length;
  const failed: string[] = [];

  // 残り時間の見積もり用に、size が分かるファイルのバイト数を足していく。
  // notes は件数 done に対応する先頭 n 件ぶん、materials は処理に入った件の手前までを済みとする
  const sizeOf = (f: IntakeFile) => f.size ?? 0;
  const notesBytes = notes.reduce((sum, f) => sum + sizeOf(f), 0);
  const totalBytes = notesBytes + materials.reduce((sum, f) => sum + sizeOf(f), 0);
  // 1 件でも大きさが分からないと、分かった分だけの割合になって大きく外れる
  // （大きな数ファイルが済んだだけで「1 分未満」になる）。そのときは付けず、件数で見積もらせる
  const allSized = notes.every((f) => f.size !== undefined) && materials.every((f) => f.size !== undefined);
  const bytesFields = (doneBytes: number) => (allSized && totalBytes > 0 ? { doneBytes, totalBytes } : {});
  // 進捗のたびに先頭から足し直さないよう、累積を先に作っておく
  const notesBytesPrefix = [0];
  for (const f of notes) notesBytesPrefix.push(notesBytesPrefix[notesBytesPrefix.length - 1] + sizeOf(f));
  const noteBytesDone = (done: number) => notesBytesPrefix[Math.min(Math.max(done, 0), notes.length)];
  let materialsBytesDone = 0;

  // フォルダの引き継ぎ: 落としたファイル群に共通の根があれば 1 回だけ計算し、
  // 以降は folderOfFile(file) で「親/子」文字列（無ければ undefined=未分類）を引く
  const root = commonRootOf(files);
  const folderOfFile = (file: IntakeFile) => folderOf(file.path, root);
  const foldersSeen = new Set<string>();

  // 取り込み 1 回分のスコープを持つ、実体読み込みの共有キャッシュ。
  // Markdown が参照する埋め込み画像は notes 側の resolveImage と materials
  // ループの両方から読まれうるため、Promise をキャッシュして「同じ
  // IntakeFile には同じ Promise を返す」ことで getFile() の二重呼び出しを防ぐ
  // （File ではなく Promise をキャッシュするのは、同時に呼ばれた場合でも
  // 二重読みが起きないようにするため）
  const fileReadCache = new Map<IntakeFile, Promise<File>>();
  const readFile = (file: IntakeFile): Promise<File> => {
    let p = fileReadCache.get(file);
    if (!p) {
      p = file.getFile();
      fileReadCache.set(file, p);
    }
    return p;
  };

  // notes: importMarkdown 側の進捗（0..notes.length）をそのまま全体の done として流す。
  // 実装側が丸ごと throw しても（保存先が開けない等）素材の登録まで止めない。
  // その場合は notes 全件を失敗扱いにして先へ進む
  let markdownResult: MarkdownImportResult = {
    created: 0,
    existing: 0,
    linksResolved: 0,
    linksUnresolved: 0,
    failed: [],
    lastNewId: null,
    createdIds: [],
  };
  if (notes.length > 0) {
    try {
      markdownResult = await deps.importMarkdown(
        notes,
        (p) => {
          onProgress({
            done: p.done,
            total,
            current: p.current,
            failed: [...failed, ...p.failed],
            ...bytesFields(noteBytesDone(p.done)),
          });
        },
        // 確認の画面で画像の種類を外しても、ノートが参照している画像は一緒に入れる
        { allFiles: extra?.resolveFrom ?? files, folderOf: folderOfFile, readFile },
      );
    } catch (err) {
      console.warn("[intake] Markdown の取り込みが途中で失敗:", err);
      markdownResult = { ...markdownResult, failed: notes.map((n) => n.name) };
    }
  }
  failed.push(...markdownResult.failed);
  for (const n of notes) {
    const folder = folderOfFile(n);
    if (folder) foldersSeen.add(folder);
  }

  // materials: 1 件ずつアップロード。失敗しても続行する
  let materialsUploaded = 0;
  let materialsExisting = 0;
  const mediaFileIds: string[] = [];
  const ocrTargets: BulkOcrTarget[] = [];
  let officeDerived = 0;
  let officeSkipped = 0;
  let officeTruncated = 0;
  let stoppedForSpace = 0;
  let spaceBudget: number | null = null;
  const notesDone = notes.length;
  for (let i = 0; i < materials.length; i++) {
    const m = materials[i];
    onProgress({
      done: notesDone + i,
      total,
      current: m.name,
      failed,
      ...bytesFields(notesBytes + materialsBytesDone),
    });
    try {
      // 実体は共有キャッシュ経由で読む（notes 側の resolveImage が同じ
      // IntakeFile を先に読んでいれば、ここではその Promise を使い回すだけになる）
      // 大きいファイルは、できれば中身を読まずに登録する（大きさが分からないものは読む）
      const unread =
        m.size !== undefined && m.size > MAX_HASH_BYTES ? (deps.openWithoutReading?.(m) ?? null) : null;
      const rawFile = unread ?? (await readFile(m));
      // 保存先の空きを使い切ると、ノートの保存まで失敗する。少なくなったら残りは入れずに止める。
      // 空きは数件ごとに確かめ、その間は入れた分を引いて見積もる
      if (deps.freeBytes && i % SPACE_CHECK_EVERY === 0) {
        const free = await deps.freeBytes().catch(() => null);
        spaceBudget = free === null ? null : free - SPACE_RESERVE_BYTES;
      }
      if (spaceBudget !== null && spaceBudget < rawFile.size) {
        stoppedForSpace = materials.length - i;
        break;
      }
      const result = await deps.uploadAsset(rawFile);
      materialsUploaded += 1;
      const duplicate =
        result && typeof result === "object" && (result as { duplicate?: boolean }).duplicate === true;
      if (duplicate) {
        materialsExisting += 1;
      } else if (spaceBudget !== null) {
        spaceBudget -= rawFile.size;
      }
      // 文字がまだ読めていない画像だけを裏読み対象にする。新規登録した画像は
      // 常に対象、既存（duplicate）は ocrText が無いものだけ（読み済みを読み直さない）
      const entry =
        result && typeof result === "object" ? (result as { entry?: MediaIndexEntry }).entry : undefined;
      const ocrTarget = ocrTargetOfUploaded(entry, duplicate === true);
      if (ocrTarget) ocrTargets.push(ocrTarget);
      const fileId = result && typeof result === "object" ? (result as { fileId?: string }).fileId : undefined;
      // 登録済みだったもの（duplicate）も含める。入れ直したファイルにも「開く」「ナレッジ化」を出すため
      if (fileId) mediaFileIds.push(fileId);
      const folder = folderOfFile(m);
      if (folder) {
        foldersSeen.add(folder);
        // 既にフォルダを持っている素材は尊重して触らない。ただし「登録済み」でも
        // フォルダが無いものには付ける — ノートが参照している画像（![[fig.png]]）は
        // Markdown の取り込みが先に登録するので、素材のループに来たときには
        // 「フォルダ無しの登録済み」になっており、ここで弾くと画像だけ未分類に落ちる
        const alreadyFiled = duplicate && (entry?.noteContexts?.length ?? 0) > 0;
        if (!alreadyFiled && deps.setAssetFolder) {
          if (fileId) {
            try {
              await deps.setAssetFolder(fileId, folder);
            } catch (err) {
              console.warn(`[intake] 素材のフォルダ設定に失敗: ${m.name}`, err);
            }
          }
        }
      }
      // PowerPoint / Excel の展開: 新規登録は常に対象。既存（duplicate）は
      // isOfficeExpanded で未展開と分かったときだけ対象にする（未指定なら従来どおり新規のみ）
      const needsExpand = !duplicate || (deps.isOfficeExpanded ? !deps.isOfficeExpanded(fileId ?? "") : false);
      if (needsExpand && fileId && deps.expandOffice && isExpandableOfficeFile(m.name)) {
        try {
          // 展開には中身が要るので、読まずに登録したものはここで読む
          const content = unread ? await readFile(m) : rawFile;
          const { derived, skipped: officeSkippedCount, truncated } = await deps.expandOffice(content, fileId);
          officeDerived += derived;
          officeSkipped += officeSkippedCount;
          officeTruncated += truncated ?? 0;
        } catch (err) {
          console.warn(`[intake] Office ファイルの展開に失敗: ${m.name}`, err);
        }
      }
    } catch (err) {
      console.warn(`[intake] 素材のアップロードに失敗: ${m.name}`, err);
      failed.push(m.name);
    } finally {
      // この素材の処理が終わったらキャッシュから解放する。解放しないと
      // 取り込みが終わるまで全ファイルの実体（File オブジェクト）がメモリに
      // 残り続けてしまう。成功・失敗どちらでも解放して構わない
      // （notes 側は materials より先に完走しているため、ここで消しても
      // 二重読み防止の役目は既に終わっている）
      fileReadCache.delete(m);
      materialsBytesDone += sizeOf(m);
    }
  }
  onProgress({ done: total, total, failed, ...bytesFields(totalBytes) });

  // 対象外ファイルの内訳を拡張子ごとに数える。走査の段階で外された分
  // （デスクトップのネイティブ走査）は files に載っていないので、渡された内訳を足す
  const skippedByExt: Record<string, number> = { ...extra?.preSkippedByExt };
  let preSkipped = 0;
  for (const count of Object.values(extra?.preSkippedByExt ?? {})) preSkipped += count;
  for (const s of skipped) {
    const ext = extOf(s.path);
    ownSet(skippedByExt, ext, (ownGet(skippedByExt, ext) ?? 0) + 1);
  }

  // 後処理（一覧の再読込など）が失敗しても、入ったものは入っているので結果は返す
  if (deps.afterRun) {
    try {
      await deps.afterRun();
    } catch (err) {
      console.warn("[intake] 取り込み後の処理に失敗:", err);
    }
  }

  return {
    notes: markdownResult.created,
    notesExisting: markdownResult.existing,
    materials: materialsUploaded,
    materialsExisting,
    linksResolved: markdownResult.linksResolved,
    linksUnresolved: markdownResult.linksUnresolved,
    failed,
    skipped: skipped.length + preSkipped,
    skippedByExt,
    lastNewId: markdownResult.lastNewId,
    createdNoteIds: markdownResult.createdIds,
    mediaFileIds,
    folders: foldersSeen.size,
    ocrTargets,
    officeDerived,
    officeSkipped,
    officeTruncated,
    ...(stoppedForSpace > 0 ? { stoppedForSpace } : {}),
  };
}
