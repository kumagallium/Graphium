// 改ページの目安 — ページの始まりを決める純関数
//
// 印刷（pdf-export/print-note.ts の printNote）は、画面外に組んだ本文を Chromium が
// 紙の高さで区切る。区切る位置は、ブロックの上下と種類から次の決まりで決まる:
//   - 図の類（チャート・画像・数式・計算・段組み）: ページに収まる高さなら、ページをまたぐ
//     ときは丸ごと次のページへ（fitContentToPage の break-inside: avoid）
//   - 表: 丸ごとは送らず、行の間で分かれる。1 つの行は分けない（app.css の break-inside: avoid）。
//     ページより高い行だけは、セル内の行（孤立行 2 行）でも分かれる。
//     WebKit は行の break-inside を効かせないので、印刷の木で次のページの頭に来る行に
//     break-before: page を付ける（PageBreak.forceBefore・applyPrintPageBreaks）
//   - 見出し（h1〜h3）: 直後で改ページになるなら、見出しごと次のページへ（break-after: avoid）
//   - 段落・リストなど文字のブロック: 行の間で分かれる。孤立行・寡婦行は 2 行。両方を満たせない
//     3 行の塊は寡婦行を諦めて 2+1 行（実測。adjustSplit）
//   - ページより高い図: ページの頭から始まり、はみ出した分は次のページへ
// ここはそれを「測った寸法」から再現するだけで、DOM は触らない（測るのは measure-print-layout.ts）。
// 目安であり、Chromium の分割と数行ずれることがある。

/** 縦の区間（y は測る木の上端を 0 とした px） */
export type Span = { top: number; bottom: number };

/**
 * 表の行。lines は一番行数の多いセルの文字の行（行の途中で分かれる位置の候補。1 行なら無しでよい）。
 * hidden は画面で畳まれていて見えない行（長い取り込み表の「あと N 行」）。上下は畳み目（直前の見える行の下端）に置く
 */
export type RowSpan = Span & {
  lines?: Span[];
  hidden?: boolean;
  /** セルの余白（padding-top）の内側の上端。WebKit は行を送るとき、ここを次のページの頭にする（上の枠と余白は前のページに残る） */
  innerTop?: number;
};

/** break は改ページのブロック（その次のブロックから必ず次のページ） */
export type PageBlockKind = "text" | "heading" | "figure" | "table" | "break";

/**
 * 測ったブロック 1 つ。本文の並び順（入れ子の子は親の次）で並べる。
 * lines は文字の行（上下を隙間なく敷き詰めた区間）、rows は表の行（折り返したセルは行の中の行 lines も持つ）。
 * hidden は画面で畳まれていて寸法が無い（画面側の対応づけにだけ使う）。
 */
export type PageBlock = {
  id: string;
  kind: PageBlockKind;
  top: number;
  bottom: number;
  lines?: Span[];
  rows?: RowSpan[];
  /** 図の「またがせない部分」（img など）の下端。それより下（キャプション）は別に流れる。無ければ全体 */
  mediaBottom?: number;
  /**
   * スクロールする箱（overflow が visible でない。表の .tableWrapper・コードの pre）を含む。
   * WebKit はこの箱が 1 ページに収まるなら途中で分けず、丸ごと次のページへ送る（PageBreakOptions.scrollBoxesAreUnits）
   */
  scrollBox?: boolean;
  hidden?: boolean;
};

/**
 * ページの始まり。blockId のブロックの
 *   - line: その行から、row: その行から（表）、offset: ブロックの上端から offset px 下がった所から
 *   - row と line の両方: 表の row 行目の中の line 行目から（折り返したセルの途中）
 *   - どれも無い: ブロックの頭から
 * 次のページが始まる。
 */
export type PageBreak = {
  blockId: string;
  line?: number;
  row?: number;
  offset?: number;
  /** 図のキャプションの頭から（画面では画像の高さが印刷と違うので、offset でなく画像の下端に合わせる） */
  afterMedia?: boolean;
  /**
   * 見出し（blockId）を、直後で改ページにならないように次のページへ送った（break-after: avoid）。
   * WebKit はこれをしないので、印刷の木のこの見出しに break-before: page を付けて同じにする（applyPrintPageBreaks）
   */
  keptWithNext?: boolean;
  /**
   * 印刷の木で、このブロック（row があればその表の行）の前に break-before: page を付ける。
   * 表の行を丸ごと次のページへ送る所。Chromium は行の break-inside: avoid で自分で送るが、
   * WebKit はそれを効かせないので付けて揃える（PageBreakOptions.forceRowBreaks）
   */
  forceBefore?: boolean;
};

/** 孤立行・寡婦行の最小の行数（Chromium の既定） */
const ORPHANS = 2;
const WIDOWS = 2;
/** 寸法の誤差（Chromium は 1/64px 単位）。境目にぴったり収まる行を溢れ扱いにしない */
const EPS = 0.5;

/** 印刷エンジンによって違う決まり（print-engine.ts） */
export type PageBreakOptions = {
  /** 見出し（h1〜h3）の直後で改ページになるなら見出しごと次へ送る（break-after: avoid）。WebKit は効かない。既定 true */
  keepHeadingWithNext?: boolean;
  /**
   * 印刷（fitContentToPage）が「ページに収まる図」を決めるときの 1 ページの高さ。
   * 印刷は CSS px の決まった値で判定するので、エンジンでページの高さ（pageHeight）が変わっても、
   * またがせない塊かどうかはこの値で決まる。既定は pageHeight
   */
  avoidLimit?: number;
  /**
   * スクロールする箱を含むブロック（PageBlock.scrollBox）で 1 ページに収まるものを、分けない塊として扱う
   * （丸ごと次のページへ）。1 ページより高いものは、その場から始まってふつうに分かれる。WebKit。既定 false
   */
  scrollBoxesAreUnits?: boolean;
  /**
   * 表を行で分けるときの WebKit の決まり。行を送るときはセルの余白の内側（RowSpan.innerTop）を次のページの頭にし、
   * セルの中の文字の行は 1 行ずつでも分ける（孤立行・寡婦行が効かない）。既定 false（Chromium: 行の上端・2 行）
   */
  webkitTableRows?: boolean;
  /** 表の行を丸ごと次のページへ送る所に forceBefore を付ける（WebKit。印刷の木に break-before を付ける）。既定 false */
  forceRowBreaks?: boolean;
};

/**
 * ブロックの並びから、各ページの始まり（2 ページ目以降）を決める。
 * pageHeight は 1 ページの本文の高さ（297mm - 余白 15mm × 2 = 267mm の px）。
 * 1 ページ目は測る木の上端（題名・日時・ラベル・罫線の見出し部分）から始まるので、
 * ブロックの位置にその高さが含まれていること。
 */
export function computePageBreaks(
  blocks: PageBlock[],
  pageHeight: number,
  options: PageBreakOptions = {},
): PageBreak[] {
  const keepHeadingWithNext = options.keepHeadingWithNext ?? true;
  const avoidLimit = options.avoidLimit ?? pageHeight;
  const scrollBoxesAreUnits = options.scrollBoxesAreUnits ?? false;
  const webkitTableRows = options.webkitTableRows ?? false;
  const forceRowBreaks = options.forceRowBreaks ?? false;
  const cellMin = webkitTableRows ? 1 : ORPHANS;
  const rowAnchor = (row: RowSpan) => (webkitTableRows ? (row.innerTop ?? row.top) : row.top);
  const breaks: PageBreak[] = [];
  // これまでの繰り下げで本文が下がった量。ブロックの y にこれを足すと、印刷での y になる
  let shift = 0;
  // 今のページの上端（繰り下げ後の座標）
  let pageStart = 0;
  const pageEnd = () => pageStart + pageHeight;

  // 次のページを始める。originalTop（繰り下げ前の y）の所が次のページの頭に来るように下げる
  // （ページの頭に来た要素の上の余白は、印刷でも捨てられる）
  // topGap はページの頭に残る上の余白（見出しの margin-top は、ページの頭でも捨てられない。実測）
  const startNextPage = (anchor: PageBreak, originalTop: number, topGap = 0) => {
    pageStart += pageHeight;
    shift = pageStart + topGap - originalTop;
    breaks.push(anchor);
  };

  // ブロックの頭で改ページする。直前に見出しが続いていて、それが今のページの頭でないなら、
  // 見出しごと次のページへ送る（break-after: avoid。keepHeadingWithNext のときだけ）
  // force は印刷の木にも break-before を付ける（WebKit が自分では送らない表の頭。見出しごと送るときは見出しに付く）
  const breakBeforeBlock = (index: number, force = false) => {
    let first = index;
    while (
      keepHeadingWithNext &&
      first > 0 &&
      blocks[first - 1].kind === "heading" &&
      blocks[first - 1].top + shift > pageStart + EPS
    ) {
      first--;
    }
    const target = blocks[first];
    // 見出しは上の余白（直前のブロックとの間の隙間）をページの頭に持ち越す
    const prev = first > 0 ? blocks[first - 1] : undefined;
    const topGap = target.kind === "heading" && prev && !prev.hidden ? Math.max(0, target.top - prev.bottom) : 0;
    startNextPage(
      first < index
        ? { blockId: target.id, keptWithNext: true }
        : force
          ? { blockId: target.id, forceBefore: true }
          : { blockId: target.id },
      target.top,
      topGap,
    );
  };

  // 改ページのブロックのあと: 次に見えるブロックから次のページ（印刷は break-after: page）。
  // 強制した改ページのあとは、次のブロックの上の余白が捨てられずにページの頭に残る（実測）
  let forcedBy: PageBlock | null = null;

  blocks.forEach((block, index) => {
    if (forcedBy && !block.hidden) {
      const by = forcedBy;
      forcedBy = null;
      // すでにページの頭なら、もう 1 ページは送らない
      if (block.top + shift > pageStart + EPS) {
        startNextPage({ blockId: block.id }, block.top, Math.max(0, block.top - by.bottom));
      }
    }
    if (block.kind === "break") {
      forcedBy = block;
      return;
    }
    // WebKit: 1 ページに収まるスクロールする箱（コード）は分けない（丸ごと次のページへ）。
    // 表は印刷で flex item でなくしてあるので、行で分ける（下）
    if (
      scrollBoxesAreUnits &&
      block.kind !== "table" &&
      block.scrollBox &&
      !block.hidden &&
      block.bottom - block.top <= pageHeight
    ) {
      placeUnit(block, index, pageHeight);
      return;
    }
    switch (block.kind) {
      case "figure":
        placeUnit(block, index);
        break;
      case "table": {
        const rows = block.rows ?? [];
        if (rows.length === 0) placeLines(block, index);
        else placeRows(block, index, rows);
        break;
      }
      default:
        placeLines(block, index);
    }
  });

  return breaks;

  /**
   * またがせない塊（図）。maxHeight より高ければ「高すぎる図」として扱う。
   * 画像のキャプションのように、またがせない部分（mediaBottom まで）のあとに続く部分は、
   * 収まらなければ単独で次のページの頭へ載る（印刷は img にだけ break-inside: avoid を付ける）。
   */
  function placeUnit(block: PageBlock, index: number, maxHeight = avoidLimit) {
    const unitBottom = block.mediaBottom ?? block.bottom;
    placeUnitBody(block, index, unitBottom, maxHeight);
    if (
      block.mediaBottom !== undefined &&
      block.bottom - block.mediaBottom > EPS &&
      block.mediaBottom + shift <= pageEnd() + EPS &&
      block.bottom + shift > pageEnd() + EPS
    ) {
      startNextPage({ blockId: block.id, offset: block.mediaBottom - block.top, afterMedia: true }, block.mediaBottom);
    }
  }

  function placeUnitBody(block: PageBlock, index: number, unitBottom: number, maxHeight: number) {
    const height = unitBottom - block.top;
    // 余白のぶんだけ次のページの頭にずれ込む場合
    if (block.top + shift >= pageEnd() - EPS) {
      breakBeforeBlock(index);
    }
    if (unitBottom + shift <= pageEnd() + EPS) return;
    if (height <= maxHeight) {
      breakBeforeBlock(index);
      return;
    }
    // ページより高い塊: ページの頭から始めて、はみ出した分はページを送る
    if (block.top + shift > pageStart + EPS) breakBeforeBlock(index);
    while (unitBottom + shift > pageEnd() + EPS) {
      pageStart += pageHeight;
      breaks.push({ blockId: block.id, offset: pageStart - (block.top + shift) });
    }
  }

  /** 表: 行の間で分かれる。1 ページに収まる行は分けずに丸ごと次のページへ */
  function placeRows(block: PageBlock, index: number, rows: RowSpan[]) {
    if (block.top + shift >= pageEnd() - EPS) breakBeforeBlock(index);
    for (let j = 0; j < rows.length; j++) {
      const row = rows[j];
      // 今のページに載っている、この行の最初のセル内の行（0 = 行の頭から）
      let seg = 0;
      // 行の途中で分けるたびに繰り返す（1 つの行が複数ページにわたる場合）
      for (;;) {
        const segTop = seg === 0 ? row.top : (row.lines?.[seg].top ?? row.top);
        const overflow = row.bottom + shift > pageEnd() + EPS || segTop + shift >= pageEnd() - EPS;
        if (!overflow) break;
        const atPageTop = (j === 0 && seg === 0 ? block.top : segTop) + shift <= pageStart + EPS;
        if (atPageTop) {
          // ページより高い行: 分けようがないので、はみ出した分のページを送る
          while (row.bottom + shift > pageEnd() + EPS) {
            pageStart += pageHeight;
            breaks.push({ blockId: block.id, row: j, offset: pageStart - (row.top + shift) });
          }
          break;
        }
        // 1 ページに収まる行は分けない（break-inside: avoid）。行の頭から次のページへ
        if (seg === 0 && row.bottom - row.top <= pageHeight + EPS) {
          if (j === 0) breakBeforeBlock(index, forceRowBreaks);
          else startNextPage({ blockId: block.id, row: j, ...(forceRowBreaks ? { forceBefore: true } : {}) }, row.top);
          break;
        }
        // ページより高い行は、セル内の行（孤立行 2 行）でも分かれる
        const k = splitLineInRow(row, seg);
        if (k !== null) {
          startNextPage({ blockId: block.id, row: j, line: k }, row.lines![k].top);
          seg = k;
          continue;
        }
        if (seg > 0) break; // 続きの断片は動かせない（行の頭へは戻らない）
        if (j === 0) breakBeforeBlock(index);
        else startNextPage({ blockId: block.id, row: j }, rowAnchor(row));
        break;
      }
    }
    // 最後の行のあとの表の下の余白（ブロックの下端との差）が今のページに収まらないときは、
    // 余白だけが次のページの頭に載り、続くブロックがその分（約 1 行）下がる
    const last = rows[rows.length - 1];
    if (block.bottom - last.bottom > EPS && last.bottom + shift <= pageEnd() + EPS && block.bottom + shift > pageEnd() + EPS) {
      startNextPage({ blockId: block.id, row: rows.length - 1, offset: last.bottom - last.top }, last.bottom);
    }
  }

  /**
   * 行 j から次のページへ送りたいブロック（n 行・今のページに載っている最初の行が seg）の、
   * 孤立行・寡婦行の決まりを通した分け目。寡婦行（残りが 2 行未満）は分け目を前へ動かすが、
   * それで孤立行を満たせなくなるときは、CSS の決まりどおり寡婦行を諦めて j のまま
   * （実測: 3 行の塊は 2+1 行で分かれ、4 行以上は 2+2 行などになる）。
   * 前のページに残る行が孤立行未満なら、ブロックごと次へ（seg）。
   */
  function adjustSplit(n: number, seg: number, j: number, orphans = ORPHANS, widows = WIDOWS): number {
    let k = j;
    if (n - k < widows && n - widows - seg >= orphans) k = n - widows;
    if (k - seg < orphans) k = seg;
    return k;
  }

  /**
   * 行 row の seg 行目から始まる断片を、今のページの下端で分ける位置（セル内の行の番号）。
   * 孤立行を満たせない・分ける行が無いときは null（= 行ごと次のページへ）。
   */
  function splitLineInRow(row: RowSpan, seg: number): number | null {
    const lines = row.lines;
    if (!lines || lines.length < 2) return null;
    let k = seg;
    while (
      k < lines.length &&
      !(lines[k].bottom + shift > pageEnd() + EPS || lines[k].top + shift >= pageEnd() - EPS)
    ) {
      k++;
    }
    if (k >= lines.length) return null;
    k = adjustSplit(lines.length, seg, k, cellMin, cellMin);
    return k > seg ? k : null;
  }

  /** 文字のブロック: 行の間で分かれる（孤立行・寡婦行は 2 行） */
  function placeLines(block: PageBlock, index: number) {
    const lines = block.lines && block.lines.length > 0 ? block.lines : [{ top: block.top, bottom: block.bottom }];
    const n = lines.length;
    // 今のページに載っている、このブロックの最初の行
    let seg = 0;
    let j = 0;
    while (j < n) {
      const line = lines[j];
      const overflow = line.bottom + shift > pageEnd() + EPS || line.top + shift >= pageEnd() - EPS;
      if (!overflow) {
        j++;
        continue;
      }
      // 行 j からが次のページ。寡婦行・孤立行の決まりに合わせて分け目を動かす
      let k = adjustSplit(n, seg, j);
      // ページの頭から始まっている断片は、これ以上頭へ戻せない。溢れた行で分ける
      if (k <= seg && lines[seg].top + shift <= pageStart + EPS) k = Math.max(j, seg + 1);
      if (k >= n) break;
      if (k === 0) breakBeforeBlock(index);
      else startNextPage({ blockId: block.id, line: k }, lines[k].top);
      seg = k;
      j = k;
    }
  }
}

// ── 画面の位置への写し ──

/**
 * 画面に引く線 1 本（y は用紙の目印の上端から、page は次のページの番号）。
 * lastPage は、畳んだ所（見出し・長い表の隠れた行）の中で何ページも変わり、同じ y にまとめたときの最後のページ
 */
export type GuideLine = { top: number; page: number; lastPage?: number };

/**
 * 印刷側で決めたページの始まりを、画面の同じブロックの同じ行に対応させて y を返す。
 * 線は「その行の上端と前の行の下端の間」に引く（行は隙間なく敷き詰めてあるので行の上端）。
 * ブロックの頭は、前のブロックの下端との真ん中。行数が合わないときは近い行に寄せる。
 * 畳まれたブロック（hidden）の中で改ページになるときは、畳んである見出し（直前の見えるブロック）の下に出す。
 * 表の畳まれた行（hidden）の中なら、畳み目（最後に見える行の下端）に出す。
 * 同じ y に何本も重なるもの（畳んだ所の中の改ページ）は 1 本にまとめ、ページの範囲（page〜lastPage）にする。
 * 対応するブロックが画面に無いものは出さない。
 */
export function placeBreaksOnScreen(screenBlocks: PageBlock[], breaks: PageBreak[]): GuideLine[] {
  const indexById = new Map<string, number>();
  screenBlocks.forEach((b, i) => indexById.set(b.id, i));

  // 直前の見えるブロックの下端
  const prevBottom = (index: number): number | null => {
    for (let i = index - 1; i >= 0; i--) {
      if (!screenBlocks[i].hidden) return screenBlocks[i].bottom;
    }
    return null;
  };

  const out: GuideLine[] = [];
  breaks.forEach((br, i) => {
    const index = indexById.get(br.blockId);
    if (index === undefined) return;
    const block = screenBlocks[index];
    const page = i + 2;
    if (block.hidden) {
      const y = prevBottom(index);
      if (y !== null) out.push({ top: y, page });
      return;
    }
    const gapMid = () => {
      const prev = prevBottom(index);
      return prev === null ? block.top : (prev + block.top) / 2;
    };
    if (br.afterMedia && block.mediaBottom !== undefined) {
      // 図のキャプションの頭（画像の下端）
      out.push({ top: block.mediaBottom, page });
    } else if (br.offset !== undefined) {
      // 高すぎる塊の途中
      const rows = br.row !== undefined ? block.rows : undefined;
      const row = rows && rows.length > 0 ? rows[Math.min(br.row ?? 0, rows.length - 1)] : undefined;
      // 畳まれた行の中なら畳み目に（その先の寸法は画面に無い）
      out.push({ top: row ? (row.hidden ? row.top : row.top + br.offset) : block.top + br.offset, page });
    } else if (br.row !== undefined && br.line !== undefined && block.rows && block.rows.length > 0) {
      // 表の行の途中（セル内の行）。画面にセル内の行が無いときは行の上端
      const r = block.rows[Math.min(br.row, block.rows.length - 1)];
      const cellLines = r.lines;
      out.push({
        top: cellLines && cellLines.length > 0 ? cellLines[Math.min(br.line, cellLines.length - 1)].top : r.top,
        page,
      });
    } else if (br.row !== undefined && block.rows && block.rows.length > 0) {
      const row = Math.min(br.row, block.rows.length - 1);
      out.push({ top: row === 0 ? gapMid() : block.rows[row].top, page });
    } else if (br.line !== undefined && block.lines && block.lines.length > 0) {
      const line = Math.min(br.line, block.lines.length - 1);
      out.push({ top: line === 0 ? gapMid() : block.lines[line].top, page });
    } else {
      out.push({ top: gapMid(), page });
    }
  });
  return mergeStackedLines(out);
}

/** 同じ y（0.5px 以内）に続けて並ぶ線を 1 本にまとめる（最初のページから最後のページまで） */
function mergeStackedLines(lines: GuideLine[]): GuideLine[] {
  const merged: GuideLine[] = [];
  for (const l of lines) {
    const last = merged[merged.length - 1];
    if (last && Math.abs(last.top - l.top) < 0.5) {
      last.lastPage = l.lastPage ?? l.page;
    } else {
      merged.push({ ...l });
    }
  }
  return merged;
}
