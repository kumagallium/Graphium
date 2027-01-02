// 投入口の受け皿（点線の箱＋アイコン＋2 行＋ボタン 2 つ）
//
// 元は IntakeModal の idle 本文に直書きしていたものを切り出した共通部品。
// 見た目は変えていない。IntakeModal のほか、フルスクリーンのドロップ案内とは
// 別に「モーダルを開かず直接この受け皿を置きたい」場面（例: ノート一覧の空状態）
// でも同じものを使い回せるようにする。

import { useEffect, useRef, useState, type DragEvent } from "react";
import { Import, Loader2 } from "lucide-react";
import { useT } from "@/i18n";
import { Button } from "@/ui/button";
import { collectDroppedFiles } from "./collect-dropped-files";
import {
  cancelFolderScanNative,
  createFolderScanId,
  isNativeScanAvailable,
  pickFolderNative,
  scanFolderNative,
} from "./native-scan";
import { toIntakeFiles, type IntakeFile, type IntakeSelectionExtra, type IntakeSource } from "./types";

type IntakeReceptacleProps = {
  /** 1 行目。未指定は intake.dropHere */
  lead?: string;
  /** 外側からの強調（ウィンドウのどこかでドラッグ中） */
  emphasized?: boolean;
  /** 「中身を確認しています」の表示を外から固定する（Storybook 用） */
  checking?: boolean;
  /** ネイティブ走査中で件数が分かっている状態を外から固定する（Storybook 用） */
  scanningCount?: number;
  /** ネイティブ走査中のフォルダ数を外から固定する（Storybook 用。scanningCount とセットで使う） */
  scanningFolders?: number;
  /** ネイティブ走査中の対象外件数を外から固定する（Storybook 用。scanningCount とセットで使う） */
  scanningSkipped?: number;
  /** 打ち切り確認の表示を件数だけ与えて固定する（Storybook 用） */
  truncatedCount?: number;
  onFilesSelected: (files: IntakeFile[], source: IntakeSource, extra?: IntakeSelectionExtra) => void;
};

/** 選ぶ窓が閉じてから「確認しています」を出すまでの間（ms）。すぐ終わるときに一瞬だけ光らせない */
const CHECKING_DELAY_MS = 400;

export function IntakeReceptacle({
  lead,
  emphasized = false,
  checking = false,
  scanningCount,
  scanningFolders,
  scanningSkipped,
  truncatedCount,
  onFilesSelected,
}: IntakeReceptacleProps) {
  const t = useT();
  const folderInputRef = useRef<HTMLInputElement>(null);
  const filesInputRef = useRef<HTMLInputElement>(null);
  // 受け皿の中に入っているかどうか（外側の emphasized とは独立に、
  // 部品内のドラッグ判定でも強調できるようにする）
  const [internalOver, setInternalOver] = useState(false);
  // OS の選ぶ窓が閉じてから change が来るまで。フォルダを選ぶと、ブラウザが中身を全部
  // たどってから change を起こすので、NAS のような遅い場所では選んだ後に数十秒〜
  // 数分の空白ができる。その間「動いていない」と見えないよう表示を切り替える。
  // 窓を開いている間は出さない（まだ何も選んでいないのに「確認しています」と出て驚かせる）
  const [picking, setPicking] = useState(false);
  const stopWaitingRef = useRef<(() => void) | null>(null);
  // フォルダを選び終えて Rust 側の走査が動いている間だけ true。
  // ダイアログを開いている間（picking は true だがこれはまだ false）は
  // 件数も停止ボタンも出さない
  const [isNativeScanning, setIsNativeScanning] = useState(false);
  // 走査中に "intake-scan-progress" イベントで随時更新される、見つかった件数とフォルダ数
  const [nativeScanFound, setNativeScanFound] = useState(0);
  const [nativeScanFolders, setNativeScanFolders] = useState(0);
  const [nativeScanSkipped, setNativeScanSkipped] = useState(0);
  // ネイティブ走査が上限で打ち切られたとき、そのまま黙って一部だけ入れると
  // 「全部入った」と誤解されるので、続けるかどうかを一度確かめる
  const [truncatedFiles, setTruncatedFiles] = useState<IntakeFile[] | null>(null);
  // 打ち切り確認を挟んだ場合に、確認後の取り込みへ一緒に渡す対象外の内訳
  const truncatedSkippedRef = useRef<Record<string, number>>({});
  // このインスタンスがいま走らせている走査の ID。IntakeReceptacle はノート一覧の
  // 空状態・素材ギャラリーの空状態・IntakeModal の 3 か所に同時にマウントされうる
  // （モーダルはオーバーレイなので重なって存在できる）。プロセス全体で 1 つの
  // 中止フラグを共有すると、片方の「停止」がもう片方の走査まで止めてしまう
  // （逆に片方の停止直後にもう片方が走査を始めると、開始時のフラグ初期化で
  // 停止要求が消えてしまう）ため、走査ごとに ID を発行してインスタンスに紐付ける
  const scanIdRef = useRef<string | null>(null);
  // アンマウント後に setState しないためのガード
  const mountedRef = useRef(true);

  /** 選ぶ窓を開き、閉じた（画面にフォーカスが戻った）のに change が来ないときだけ「確認しています」を出す */
  const openPicker = (input: HTMLInputElement | null) => {
    stopWaitingRef.current?.();
    let timer: number | undefined;
    const onFocus = () => {
      window.clearTimeout(timer);
      // 取り消しや少数のファイルなら、この間に cancel / change が来て何も出ない
      timer = window.setTimeout(() => setPicking(true), CHECKING_DELAY_MS);
    };
    window.addEventListener("focus", onFocus, { once: true });
    // iPad では、窓が閉じても focus が来ないことがある。画面に触れたら閉じている
    window.addEventListener("pointerdown", onFocus, { once: true });
    stopWaitingRef.current = () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("pointerdown", onFocus);
      stopWaitingRef.current = null;
    };
    input?.click();
  };
  const closePicker = () => {
    stopWaitingRef.current?.();
    setPicking(false);
  };

  // input の cancel イベントは React 18 の型に無いので、直接購読する
  useEffect(() => {
    const inputs = [folderInputRef.current, filesInputRef.current];
    const onCancel = () => {
      stopWaitingRef.current?.();
      setPicking(false);
    };
    for (const el of inputs) el?.addEventListener("cancel", onCancel);
    return () => {
      for (const el of inputs) el?.removeEventListener("cancel", onCancel);
      stopWaitingRef.current?.();
    };
  }, []);

  // アンマウント時、自分が走らせている走査があれば中止する
  useEffect(() => {
    // マウントのたびに立て直す。開発ビルドの StrictMode はマウント → アンマウント →
    // 再マウントを 1 回行うので、クリーンアップで倒したままにすると以降の setState が
    // すべて捨てられ、件数も出ず「停止」も効かないまま受け皿が固まる
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (scanIdRef.current) {
        cancelFolderScanNative(scanIdRef.current).catch((err) => {
          console.warn("[intake] アンマウント時の走査中止に失敗:", err);
        });
      }
    };
  }, []);

  const emphasize = emphasized || internalOver;
  // 実際に打ち切られた件数を優先し、無ければ Storybook から渡された件数を見る
  const shownTruncatedCount = truncatedFiles?.length ?? truncatedCount;
  // Storybook から scanningCount / scanningFolders が渡されたときは、実際の走査が
  // 動いていなくても「走査中で件数が分かっている」表示を固定する
  const scanningActive = isNativeScanning || scanningCount != null || scanningFolders != null;
  const shownScanningCount = scanningCount ?? (isNativeScanning ? nativeScanFound : undefined);
  const shownScanningFolders =
    scanningFolders ?? (isNativeScanning ? nativeScanFolders : undefined);
  const shownScanningSkipped = scanningSkipped ?? (isNativeScanning ? nativeScanSkipped : undefined);
  const showChecking = checking || picking || scanningActive;

  // デスクトップではブラウザの webkitdirectory を通さず、Rust に列挙させる。
  // webkitdirectory は全ファイルに OS 問い合わせを行うため、NAS 越しだと
  // ファイル数に比例して待たされる（native-scan.ts の冒頭に経緯）
  const handleNativeFolderPick = async () => {
    try {
      const root = await pickFolderNative();
      if (!root) return;
      // ここから先が実際の走査区間。件数表示と停止ボタンはこの間だけ出す
      const scanId = createFolderScanId();
      scanIdRef.current = scanId;
      setNativeScanFound(0);
      setNativeScanFolders(0);
      setNativeScanSkipped(0);
      setIsNativeScanning(true);
      const { files, truncated, cancelled, skippedByExt } = await scanFolderNative(root, {
        scanId,
        onProgress: ({ found, folders, skipped }) => {
          if (!mountedRef.current) return;
          setNativeScanFound(found);
          setNativeScanFolders(folders);
          setNativeScanSkipped(skipped);
        },
      });
      // 停止して別フォルダを選び直した等で、この結果がもう自分がいま持っている
      // 走査のものでなければ無視する（古い結果で状態を上書きしない）
      if (scanIdRef.current !== scanId) return;
      scanIdRef.current = null;
      if (!mountedRef.current) return;
      setIsNativeScanning(false);
      // 中止された場合は files が空で返ってくる。受け皿は既に最初の表示に戻っている
      if (cancelled) return;
      // 取り込める形式が 1 件も無くても、対象外の内訳があれば結果として見せる
      // （黙って何も起きないと、フォルダを選び間違えたのか分からない）
      if (files.length === 0 && Object.keys(skippedByExt).length === 0) return;
      if (truncated) {
        truncatedSkippedRef.current = skippedByExt;
        setTruncatedFiles(files);
        return;
      }
      onFilesSelected(files, "folder", { preSkippedByExt: skippedByExt });
    } catch (err) {
      if (scanIdRef.current) scanIdRef.current = null;
      if (!mountedRef.current) return;
      // ネイティブ側で失敗しても取り込みを諦めず、ブラウザ標準の経路に戻す
      console.warn("[intake] ネイティブのフォルダ走査に失敗。input に切り替えます:", err);
      setIsNativeScanning(false);
      openPicker(folderInputRef.current);
    }
  };

  /** 走査中止ボタン。押した後の受け皿の巻き戻しは scanFolderNative の戻り値（cancelled）側で行う */
  const handleCancelScan = () => {
    const scanId = scanIdRef.current;
    if (!scanId) return;
    cancelFolderScanNative(scanId).catch((err) => {
      console.warn("[intake] 走査の中止に失敗:", err);
    });
  };

  const handleDrop = async (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setInternalOver(false);
    const files = await collectDroppedFiles(e.dataTransfer);
    if (files.length > 0) onFilesSelected(files, "drop");
  };

  return (
    <div
      data-intake-drop=""
      onDragOver={(e) => {
        e.preventDefault();
        setInternalOver(true);
      }}
      onDragLeave={() => setInternalOver(false)}
      onDrop={handleDrop}
      className={`rounded-xl border border-dashed px-6 py-8 flex flex-col items-center text-center gap-3 transition-colors ${
        emphasize ? "border-primary bg-accent" : "border-border bg-muted/30"
      }`}
    >
      {shownTruncatedCount != null ? (
        <>
          <div className="h-12 w-12 rounded-full bg-secondary text-primary flex items-center justify-center">
            <Import size={24} />
          </div>
          <p className="text-sm font-medium text-foreground">
            {t("intake.scanLimit", { count: String(shownTruncatedCount) })}
          </p>
          <p className="text-xs text-muted-foreground">{t("intake.scanLimitHint")}</p>
          <div className="flex gap-3 mt-1">
            <Button
              variant="primary"
              onClick={() => {
                const files = truncatedFiles;
                setTruncatedFiles(null);
                if (files) {
                  onFilesSelected(files, "folder", { preSkippedByExt: truncatedSkippedRef.current });
                }
              }}
            >
              {t("intake.scanLimitContinue", { count: String(shownTruncatedCount) })}
            </Button>
            <Button variant="outline" onClick={() => setTruncatedFiles(null)}>
              {t("intake.scanLimitCancel")}
            </Button>
          </div>
        </>
      ) : showChecking ? (
        <>
          <div className="h-12 w-12 rounded-full bg-secondary text-primary flex items-center justify-center">
            <Loader2 size={24} className="animate-spin" />
          </div>
          <p className="text-sm font-medium text-foreground">{t("intake.checking")}</p>
          <p className="text-xs text-muted-foreground">{t("intake.checkingHint")}</p>
          {((shownScanningCount != null && shownScanningCount > 0) ||
            (shownScanningFolders != null && shownScanningFolders > 0) ||
            (shownScanningSkipped != null && shownScanningSkipped > 0)) && (
            <p className="text-xs text-muted-foreground">
              {shownScanningSkipped != null && shownScanningSkipped > 0
                ? t("intake.scanningProgressWithSkipped", {
                    files: String(shownScanningCount ?? 0),
                    folders: String(shownScanningFolders ?? 0),
                    skipped: String(shownScanningSkipped),
                  })
                : t("intake.scanningProgress", {
                    files: String(shownScanningCount ?? 0),
                    folders: String(shownScanningFolders ?? 0),
                  })}
            </p>
          )}
          {scanningActive && (
            <Button variant="outline" onClick={handleCancelScan} className="mt-1">
              {t("intake.scanStop")}
            </Button>
          )}
        </>
      ) : (
        <>
          <div className="h-12 w-12 rounded-full bg-secondary text-primary flex items-center justify-center">
            <Import size={24} />
          </div>
          <p className="text-sm font-medium text-foreground">{lead ?? t("intake.dropHere")}</p>
          <p className="text-xs text-muted-foreground">{t("intake.rule")}</p>
          {/* OS の選ぶ窓は、ファイル用とフォルダ用のどちらかでしか開けない（両方選べる窓は作れない）。
              同じ強さのボタンを 2 つ並べると迷うので、主役はファイルの 1 つにし、フォルダは文字のリンクにする */}
          <div className="mt-1 flex flex-col items-center gap-2">
            <Button
              variant="primary"
              onClick={() => openPicker(filesInputRef.current)}
            >
              {t("intake.chooseFiles")}
            </Button>
            <button
              type="button"
              className="px-2 py-1 text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground"
              onClick={() => {
                if (isNativeScanAvailable()) {
                  void handleNativeFolderPick();
                  return;
                }
                openPicker(folderInputRef.current);
              }}
            >
              {t("intake.chooseFolder")}
            </button>
          </div>
        </>
      )}

      {/* フォルダ選択用（Markdown インポートの既存実装と同じ書き方） */}
      <input
        ref={folderInputRef}
        type="file"
        // webkitdirectory はフォルダ全体を渡す（型に存在しないので型上は ignore）
        {...({ webkitdirectory: "", directory: "" } as Record<string, string>)}
        multiple
        className="hidden"
        onChange={(e) => {
          const files = toIntakeFiles(e.target.files ?? []);
          e.target.value = "";
          closePicker();
          if (files.length > 0) onFilesSelected(files, "folder");
        }}
      />
      {/* ファイル選択用 */}
      <input
        ref={filesInputRef}
        type="file"
        multiple
        accept=".md,.markdown,.pdf,.docx,.doc,.pptx,.ppt,.xlsx,.xls,.txt,.csv,.tsv,.dat,image/*,audio/*,video/*"
        className="hidden"
        onChange={(e) => {
          const files = toIntakeFiles(e.target.files ?? []);
          e.target.value = "";
          closePicker();
          if (files.length > 0) onFilesSelected(files, "files");
        }}
      />
    </div>
  );
}
