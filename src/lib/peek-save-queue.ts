// サイドピークの保存を、ノートごとに 1 本の列に並べる。
//
// ピークはアンマウントの瞬間に未保存の編集を書き出す（閉じるボタンと同じ扱い）。書き出しは
// 非同期なので、同じノートをすぐ開き直したピーク（素材ギャラリーで素材を切り替えると全画面ごと
// 作り直す）は、保存が終わる前の doc キャッシュから開き、初期化で走る自動保存で古い本文を
// 書き戻してしまう。そこで:
//   - 同じノートの保存は、先の保存（成否を問わず）が終わってから書く（追い越さない）
//   - 列に保存が残っている間は、最後の保存の結果（書いた doc と成否）を取り出せる。
//     開く側（ピーク・チャットの書き戻し）はそれを待ってから最新の doc を読む
//
// メインエディタで同じノートを開くときも同じ問題が起きる（開いた直後の自動保存が古い本文を
// 書き戻す）。メイン側はピークがまだ開いているうちに開き始めることがあるので、下の
// 「開いているピーク」の口で未保存を書き出させてから列を待つ（flushPeekSaves）。
//
// キーはピークの noteId そのまま（wiki:/skill: 付き。doc キャッシュのキーと同じ形）。
// メインエディタの保存はこの列に並ばないが、アンマウント時の書き出し（ノートを切り替えた・
// 一覧や素材ギャラリーへ移った瞬間に残っていた直前 3 秒の編集）は同じキーで並ぶ。移った先の
// ピークが同じノートを開くとき、書き出しの完了を待てるように（note-app.tsx NoteEditorInner）

import type { GraphiumDocument, PaperSize } from "./document-types";

/** 本文の幅（features/paper-mode/body-width の BodyWidth と同じ形。lib から features を参照しない） */
type BodyWidth = { fullWidth: boolean; paperSize: PaperSize | undefined };

export type PeekSaveOutcome = {
  /** 書いた（失敗なら書こうとした）doc */
  doc: GraphiumDocument;
  /** 保存に成功したか。失敗なら doc はどこにも書かれていない */
  saved: boolean;
};

/**
 * write が「書けなかった。どこにも保存されていない編集はこの doc」と伝えるための失敗。
 * 列に並べた時点では書く doc が決まっていない保存（別ウィンドウの代理。書こうとした doc は
 * 別ウィンドウが返事で教える）が使う。投げると、その doc が「書けずに残った編集」になる
 */
export class PeekSaveFailed extends Error {
  constructor(readonly doc: GraphiumDocument) {
    super("peek save failed");
    this.name = "PeekSaveFailed";
  }
}

const tails = new Map<string, Promise<PeekSaveOutcome>>();

// 書き出しに失敗し、まだ誰も引き取っていない doc（どこにも保存されていない編集）。
// メインエディタが開くときに引き取り、「未保存」から始めて自分の自動保存で書き直す。
// 同じノートの後の保存が成功したら消す（その保存の方が新しい。開いたままのピークなら
// 同じ編集も含んで書いている）
const unsavedDocs = new Map<string, GraphiumDocument>();

/**
 * 同じノートの先の保存が終わってから write を実行する。
 * 戻り値は write の結果（失敗なら reject する。呼び出し側が「未保存」に戻す）。
 * write が doc を返したら、それを「書いた doc」として結果に載せる（doc が書き込みの直前まで
 * 決まらない保存用。メインエディタは来歴を刻んでから書く）。返さなければ引数の doc
 */
export function queuePeekSave(
  noteId: string,
  doc: GraphiumDocument,
  write: () => Promise<GraphiumDocument | void>,
): Promise<GraphiumDocument | void> {
  const prev = tails.get(noteId);
  // prev（列の末尾）は reject しない
  const run = prev ? prev.then(() => write()) : write();
  const tail = run.then(
    (written): PeekSaveOutcome => {
      unsavedDocs.delete(noteId);
      return { doc: written ?? doc, saved: true };
    },
    (err): PeekSaveOutcome => {
      const failed = err instanceof PeekSaveFailed ? err.doc : doc;
      unsavedDocs.set(noteId, failed);
      return { doc: failed, saved: false };
    },
  );
  tails.set(noteId, tail);
  notifyAnyLivePeeksChanged();
  void tail.then(() => {
    // 後から並んだ保存があれば、列はそちらが持つ
    if (tails.get(noteId) === tail) tails.delete(noteId);
    notifyAnyLivePeeksChanged();
  });
  return run;
}

/**
 * このノートの保存が列に残っていれば、最後の保存が終わったときにその結果で解決する Promise。
 * 残っていなければ null（待たずに開いてよい）。
 */
export function pendingPeekSave(noteId: string): Promise<PeekSaveOutcome> | null {
  return tails.get(noteId) ?? null;
}

// ── 開いているピークの「未保存を今すぐ書き出す」口 ──
//
// ピークは最後の入力から 3 秒待って自動保存する。メインエディタが同じノートを開くとき、
// ピークはまだ画面にあることがある（本文のピークで開いているノートをサイドバーで押す・
// 一覧のピークで開いているノートの行をダブルクリックする）。ピークのアンマウント時の書き出しは
// メインが doc を決めた後になるので、開く側がこの口で先に書き出させる。
// ピークはノートを開いている間だけ登録する（SidePeek のレイアウト段階の effect）。

export type LivePeek = {
  /** 保存にまだ渡していない編集があるか */
  hasUnsaved: () => boolean;
  /**
   * 保存に渡したが、書けたかどうかがまだ分からない編集があるか（メインエディタのふだんの自動保存が
   * 書き込み中）。その保存が「書かなかった」で戻ると編集が残るので、書き出させる側はこれがある
   * ときも flush を呼ぶ（書けていたなら flush は何も書かない）。未保存があるかの答え
   * （hasPendingPeekEdits）には入れない
   */
  hasUndecided?: () => boolean;
  /** 未保存の編集を今すぐ保存の列に渡す（自動保存のタイマーは止める） */
  flush: () => void;
  /**
   * 保存の列に並ばない保存（メインエディタのふだんの自動保存）が書き込み中なら、終わったら
   * 解決する Promise。無ければ null。終了・リロードのときだけ見る（flushAllEditorSaves）
   */
  pendingSaves?: () => Promise<void> | null;
  /**
   * mention-live: このピーク（メイン・SidePeek のどちらでも）が表示しているノートの
   * 本文内の @メンションラベルを、renamedNoteId の改名に合わせて直接書き換える。
   * ファイルへは書き込まない（書き換えは通常のオートセーブ経路に乗る）。
   * 戻り値は「書き換えた（=ファイル直書きが不要）」か。false は「対象ラベルが
   * 見つからなかった」で、呼び出し側（propagateMentionRename）はファイルを直接
   * 書き換える必要がある。
   */
  applyMentionRename?: (
    renamedNoteId: string,
    oldTitle: string,
    newTitle: string,
    includeWikiLabels: boolean,
  ) => boolean;
  /**
   * 本文の幅（A4 / 幅いっぱい / 標準）が外から変わった（設定のまとめて変える操作が、ファイルを
   * 直接書き換えた）。開いているエディタは、自分の保持する幅を新しい値に合わせ、「最後に保存先に
   * あった形」も `savedDoc`（いまファイルにある doc）に合わせる。**未保存にはしない**（書き込みも
   * 版の記録もしない）。これを知らせないと、次の自動保存が古い幅で書き戻して元に戻してしまう。
   */
  applyBodyWidth?: (width: BodyWidth, savedDoc: GraphiumDocument) => void;
  /**
   * フォルダが外から変わった（一覧での付け外し・サイドバーでの改名や削除が、ファイルを直接書き換えた）。
   * applyBodyWidth と同じく、自分の保持する値を合わせるだけで、未保存にはしない。知らせないと、
   * 次の自動保存が古いフォルダを書き戻す。メインエディタは activeDoc から受け取るので持たない
   */
  applyNoteContexts?: (savedDoc: GraphiumDocument) => void;
  /**
   * 開いているページの内容が外から書き換わった（ナレッジの保守の取り消しが、ストレージと
   * キャッシュへ書き戻した）。開いているエディタは表示を `doc` に差し替え、自分の保持する doc と
   * 「最後に保存先にあった形」も `doc` に合わせる。**未保存にはしない**（書き込みもしない）。
   * これを知らせないと、次の自動保存が古い内容で書き戻して取り消しを上書きする。
   * 戻り値は差し替えたか。未保存の編集が残っている・まだ読み込み中などで安全に差し替えられない
   * ときは false（呼び出し側は先に flushPeekSaves で未保存を書き出しておく）。
   * メインエディタはこの口を持たない（呼び出し側が開き直す）。
   */
  applyExternalDoc?: (doc: GraphiumDocument) => boolean;
  /**
   * 別ウィンドウで開いているエディタの代理（features/viewer-window/main-bridge.ts）。
   * このウィンドウの中のエディタではないので、「このウィンドウがこのノートを開いているか」
   * （localLivePeekIds）には数えない
   */
  remote?: boolean;
};

const livePeeks = new Map<string, Set<LivePeek>>();

// 登録の増減を知りたい相手（別ウィンドウとの橋）。このウィンドウが開いているノートが
// 変わったら、別ウィンドウへ知らせる
const livePeekListeners = new Set<() => void>();
// 別ウィンドウの代理も含めた登録の増減を知りたい相手（MCP への「開いているページ」の知らせ）
const anyLivePeekListeners = new Set<() => void>();

function notifyAnyLivePeeksChanged(): void {
  for (const fn of [...anyLivePeekListeners]) {
    try {
      fn();
    } catch (e) {
      console.error("[peek-save-queue] any live peek listener failed", e);
    }
  }
}

function notifyLivePeeksChanged(): void {
  for (const fn of [...livePeekListeners]) {
    try {
      fn();
    } catch (e) {
      console.error("[peek-save-queue] live peek listener failed", e);
    }
  }
}

/** 開いているピークを登録する。戻り値で登録を外す */
export function registerLivePeek(noteId: string, peek: LivePeek): () => void {
  let peeks = livePeeks.get(noteId);
  if (!peeks) livePeeks.set(noteId, (peeks = new Set()));
  peeks.add(peek);
  if (!peek.remote) notifyLivePeeksChanged();
  notifyAnyLivePeeksChanged();
  return () => {
    const current = livePeeks.get(noteId);
    if (!current) return;
    // 列に並ばない保存（メインエディタのふだんの自動保存）が書き込み中なら、登録が外れた後も
    // 終わるまで追えるように控える（pendingLocalSaves）
    if (!peek.remote) {
      const saving = peek.pendingSaves?.();
      if (saving) trackClosingSave(noteId, saving);
    }
    current.delete(peek);
    if (current.size === 0) livePeeks.delete(noteId);
    if (!peek.remote) notifyLivePeeksChanged();
    notifyAnyLivePeeksChanged();
  };
}

// 登録を外した時点で書き込み中だった、列に並ばない保存
const closingSaves = new Map<string, Set<Promise<void>>>();

function trackClosingSave(noteId: string, saving: Promise<void>): void {
  let set = closingSaves.get(noteId);
  if (!set) closingSaves.set(noteId, (set = new Set()));
  const tracked = saving.then(
    () => {},
    () => {},
  );
  set.add(tracked);
  void tracked.then(() => {
    const cur = closingSaves.get(noteId);
    if (!cur) return;
    cur.delete(tracked);
    if (cur.size === 0) closingSaves.delete(noteId);
    notifyAnyLivePeeksChanged();
  });
}

/**
 * このウィンドウがこのノートへ書き込んでいる最中の保存（列に並んだ保存と、エディタを閉じた時点で
 * 書き込み中だった自動保存）がすべて終わったら解決する Promise。無ければ null。
 * 別ウィンドウへ「このノートを手放した」と知らせる前に待つ
 */
export function pendingLocalSaves(noteId: string): Promise<void> | null {
  const waits: Promise<unknown>[] = [];
  const tail = tails.get(noteId);
  if (tail) waits.push(tail);
  for (const saving of closingSaves.get(noteId) ?? []) waits.push(saving);
  for (const peek of livePeeks.get(noteId) ?? []) {
    if (peek.remote) continue;
    const saving = peek.pendingSaves?.();
    if (saving) waits.push(saving.then(() => {}, () => {}));
  }
  if (waits.length === 0) return null;
  return Promise.allSettled(waits).then(() => {});
}

/** このウィンドウの中のエディタ（メイン・サイドピーク）が開いているノートの ID。代理は数えない */
export function localLivePeekIds(): string[] {
  const ids: string[] = [];
  for (const [noteId, peeks] of livePeeks) {
    for (const peek of peeks) {
      if (!peek.remote) {
        ids.push(noteId);
        break;
      }
    }
  }
  return ids;
}

/** このウィンドウの中のエディタの登録が増減したときに呼ぶ。戻り値で解除する */
export function onLocalLivePeeksChange(fn: () => void): () => void {
  livePeekListeners.add(fn);
  return () => {
    livePeekListeners.delete(fn);
  };
}

/** 別ウィンドウの代理も含めて、エディタが開いているノートの ID */
export function allLivePeekIds(): string[] {
  return [...livePeeks.keys()];
}

/**
 * エディタを閉じた後も、保存がまだ終わっていない（書き込み中・書けずに残った）ノートの ID。
 * 保存の列（tails）・閉じた時点で書き込み中だった自動保存（closingSaves）・書けずに残った
 * 編集（unsavedDocs）を合わせる。開いているエディタ（allLivePeekIds）には載らないが、
 * このノートをファイルへ書く人（外の AI）がいると、人の編集と衝突する
 */
export function pendingEditorWorkIds(): string[] {
  return [...new Set([...tails.keys(), ...closingSaves.keys(), ...unsavedDocs.keys()])];
}

/** 登録の増減（別ウィンドウの代理も含む）のたびに呼ぶ。戻り値で解除する */
export function onAnyLivePeeksChange(fn: () => void): () => void {
  anyLivePeekListeners.add(fn);
  return () => {
    anyLivePeekListeners.delete(fn);
  };
}

/**
 * このノートに、開いているピークの未保存の編集か、列に残った保存があるか。
 * 読むだけなので描画中に呼んでよい。
 */
export function hasPendingPeekEdits(noteId: string): boolean {
  if (tails.has(noteId)) return true;
  for (const peek of livePeeks.get(noteId) ?? []) {
    if (peek.hasUnsaved()) return true;
  }
  return false;
}

/**
 * mention-live: このノートを開いているエディタ（メイン・SidePeek、どこから開いたかは
 * 問わない。複数開いていれば全部）に、@メンションラベルの書き換えを試みさせる。
 * 口を持つピークが 1 つ以上あり、そのすべてが書き換えられたら true（呼び出し側は
 * ファイルを直接書き換えない。それぞれのエディタの通常のオートセーブ経路で永続化される）。
 * 誰も開いていない・口を持つピークが 1 つも無い場合は false（呼び出し側がファイルを
 * 書き換える）。
 *
 * 「1 つでも true なら true」にしない理由: 同じノートを 2 つ開いている（例:
 * ノートが自分自身を @ で参照していて、そのメンションをクリックしてサイドピークで
 * 自分を開く）ケースで、片方が書き換えに成功し、もう片方が失敗（本文がまだ読み込み中
 * 等）した場合、OR で集約すると失敗した側は古いラベルを持ったまま残り、ファイルへの
 * 書き込みも起きない。その状態で失敗した側が後から自動保存すると、成功した側が
 * つけた新ラベルを古いラベルで巻き戻してしまう（このコミットが塞いだのと同じ症状が
 * 別条件で再発する）。すべて成功したときだけ true にすれば、1 つでも失敗した場合は
 * ファイルへの直接書き換えにも回る（成功した側は自分の自動保存で同じ新ラベルを
 * 書くので、二重に書いても内容は食い違わない）。
 */
export function applyLiveMentionRename(
  noteId: string,
  renamedNoteId: string,
  oldTitle: string,
  newTitle: string,
  includeWikiLabels: boolean,
): boolean {
  let hasPort = false;
  let allApplied = true;
  for (const peek of livePeeks.get(noteId) ?? []) {
    if (!peek.applyMentionRename) continue;
    hasPort = true;
    if (!peek.applyMentionRename(renamedNoteId, oldTitle, newTitle, includeWikiLabels)) {
      allApplied = false;
    }
  }
  return hasPort && allApplied;
}

/**
 * このノートを開いているエディタ（メイン・SidePeek、複数開いていれば全部）に、外から変わった
 * 本文の幅を知らせる。戻り値は知らせたエディタの数。
 */
export function applyLiveBodyWidth(noteId: string, width: BodyWidth, savedDoc: GraphiumDocument): number {
  let applied = 0;
  for (const peek of livePeeks.get(noteId) ?? []) {
    if (!peek.applyBodyWidth) continue;
    peek.applyBodyWidth(width, savedDoc);
    applied++;
  }
  return applied;
}

/** このノートを開いているサイドピークに、外から変わったフォルダを知らせる。戻り値は知らせた数 */
export function applyLiveNoteContexts(noteId: string, savedDoc: GraphiumDocument): number {
  let applied = 0;
  for (const peek of livePeeks.get(noteId) ?? []) {
    if (!peek.applyNoteContexts) continue;
    peek.applyNoteContexts(savedDoc);
    applied++;
  }
  return applied;
}

/**
 * このノートを開いているエディタ（SidePeek、複数開いていれば全部）に、外から書き換わった内容を
 * 渡して差し替えさせる。戻り値は差し替えに成功したエディタの数（口を持たない・差し替えを
 * 断ったエディタは数えない）。呼び出し側は先に flushPeekSaves で未保存の編集を書き出しておく。
 */
export function applyLiveExternalDoc(noteId: string, doc: GraphiumDocument): number {
  return applyLiveExternalDocDetailed(noteId, doc).applied;
}

/**
 * applyLiveExternalDoc の詳細版。断ったエディタの数（refused）も返す。呼び出し側は
 * refused > 0 のとき「開いているピークに反映できなかった」と知らせられる
 * （口を持たないエディタは数えない）。
 */
export function applyLiveExternalDocDetailed(
  noteId: string,
  doc: GraphiumDocument,
): { applied: number; refused: number } {
  let applied = 0;
  let refused = 0;
  // 差し替えの途中で登録が増減しても回れるよう、写しを回す
  for (const peek of [...(livePeeks.get(noteId) ?? [])]) {
    if (!peek.applyExternalDoc) continue;
    if (peek.applyExternalDoc(doc)) applied++;
    else refused++;
  }
  return { applied, refused };
}

function flushLivePeeks(noteId: string): Promise<PeekSaveOutcome> | null {
  for (const peek of livePeeks.get(noteId) ?? []) {
    if (peek.hasUnsaved() || peek.hasUndecided?.()) peek.flush();
  }
  return pendingPeekSave(noteId);
}

/**
 * 開いているピークに未保存の編集を書き出させ、このノートの保存が列から無くなるまで待つ。
 * 待つものが無ければ null（呼び出し側は同期のまま進めてよい）。
 * 解決値は最後の保存の結果。書き終えた doc は保存の onSaved が親のキャッシュに載せている。
 */
export function flushPeekSaves(noteId: string): Promise<PeekSaveOutcome> | null {
  const first = flushLivePeeks(noteId);
  if (!first) return null;
  return (async () => {
    let outcome = await first;
    // 待つ間に次の保存が並ぶことがある（まだ開いているピークに打たれた・ピークが閉じて書き出した）。
    // 保存に失敗したらそこで止める — ピークは書けなかった編集を「未保存」に戻すので、書き出させ
    // 直すと保存先が落ちている間ずっと回る。書けなかった doc は unsavedDocs に残り、開く側が引き取る
    while (outcome.saved) {
      const next = flushLivePeeks(noteId);
      if (!next) break;
      outcome = await next;
    }
    return outcome;
  })();
}

/** 書き出しに失敗し、まだ誰も引き取っていない doc。読むだけ */
export function unsavedPeekDoc(noteId: string): GraphiumDocument | null {
  return unsavedDocs.get(noteId) ?? null;
}

/** doc を引き取ったら消す（別の失敗で差し替わっていれば残す） */
export function releaseUnsavedPeekDoc(noteId: string, doc: GraphiumDocument): void {
  if (unsavedDocs.get(noteId) === doc) unsavedDocs.delete(noteId);
}

// ── ウィンドウを閉じる・アプリを終える・リロードするとき ──
//
// 開いているエディタ（メイン・サイドピーク）すべてに、未保存の編集を書き出させる。新しい保存の
// 経路は作らず、各エディタの「今すぐ書き出す」口と上の列にそのまま乗せる（同じノートの保存を
// 追い越さない）。待つ時間の上限は呼び出し側が決める（lib/flush-on-exit.ts）。

function livePendingSaves(noteId: string): Promise<void>[] {
  const waits: Promise<void>[] = [];
  for (const peek of livePeeks.get(noteId) ?? []) {
    const saving = peek.pendingSaves?.();
    if (saving) waits.push(saving);
  }
  return waits;
}

/**
 * 開いているエディタの未保存の編集・書き込み中の保存・書けずに残った編集のどれかがあるか。
 * 読むだけ（離れる前の確認ダイアログを出すかの判定に使う）
 */
export function hasUnsavedEditorWork(): boolean {
  if (tails.size > 0 || unsavedDocs.size > 0) return true;
  for (const [noteId, peeks] of livePeeks) {
    for (const peek of peeks) {
      if (peek.hasUnsaved()) return true;
    }
    if (livePendingSaves(noteId).length > 0) return true;
  }
  return false;
}

/**
 * 開いているすべてのエディタに未保存の編集を書き出させ、書き込み中の保存も含めて終わるまで待つ。
 * 待つものが無ければ null。保存の失敗では reject しない（失敗は各エディタが知らせている）。
 * once: 今ある未保存を 1 回書き出させるだけ（タブが隠れたとき用）。指定しなければ、待つ間に
 * 打たれた分も書き出させ直す（終了するとき用。この後に自動保存が走る機会は無い）。
 * ページが残るなら、待つ間に打った分はエディタの自動保存に任せる — 書き出させ直すと、
 * 先の書き込みを待っている自動保存と同じ本文を二重に書く
 */
export function flushAllEditorSaves(opts?: { once?: boolean }): Promise<void> | null {
  const flush = opts?.once ? flushLivePeeks : flushPeekSaves;
  const waits: Promise<unknown>[] = [];
  for (const noteId of new Set([...livePeeks.keys(), ...tails.keys()])) {
    // 書き込み中の保存は、書き出させる前に捕まえる
    const saving = livePendingSaves(noteId);
    waits.push(...saving);
    if (saving.length > 0 && (livePeeks.get(noteId)?.size ?? 0) > 1) {
      // 同じノートをメインとピークの両方で開いている。メインのふだんの自動保存は列に並ばない
      // ので、ピークをすぐ書き出させると書き込み中の保存を追い越し、後から届いた古い本文が残る。
      // 書き込み中の保存が終わってから書き出させる（エディタが 1 つなら、そのエディタ自身が
      // 自分の保存を待ってから書くので、同期のまま始めてよい）
      waits.push(Promise.allSettled(saving).then(() => flush(noteId)));
      continue;
    }
    const saves = flush(noteId);
    if (saves) waits.push(saves);
  }
  if (waits.length === 0) return null;
  return Promise.allSettled(waits).then(() => {});
}
