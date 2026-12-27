// linkedom が読む前の確認。入れ子や開閉の多い入力で読み込みが重くならないように、DOM を作る前に数える。
// 読み方を手書きでまねるとすり抜けが出るので、同じ解析器を同じ設定で先に走らせる。

import { Parser } from "htmlparser2";

/** maxElements は要素の数の上限（省けば数えない）。読み込みの時間は要素の数にも比例する */
export type ParseBudget = {
  maxDepth: number;
  maxWork: number;
  maxElements?: number;
  /** 1 つのタグの属性の数の上限（多すぎると読み込みや抽出が重くなる） */
  maxAttributes?: number;
  /** 全タグの属性の重みの合計の上限（上限内の要素を並べても重くならないように） */
  maxAttrWeight?: number;
  /**
   * 文字の節の数の上限（文字の区切り・実体参照・コメント。script / style の外にそのまま書かれた < > & と nbsp も数える。
   * これらは書き出すと実体参照になり、抽出が読み直すときに節が分かれる）
   */
  maxTextNodes?: number;
};

/**
 * 開くと、解析器の中の手間も増える要素（svg・math の内か外かの記録を持つ）。
 */
const CONTEXT_TAGS = new Set([
  "math", "svg", "mi", "mo", "mn", "ms", "mtext", "annotation-xml", "foreignobject", "desc", "title",
]);

/** 打ち切りの目印 */
const OVER_BUDGET = Symbol("over-budget");

class BudgetParser extends Parser {
  private depth = 0;
  private work = 0;
  private elements = 0;
  private finishing = false;
  private attributes = 0;
  private attrWeight = 0;
  private textNodes = 0;
  private rawText = false;
  private readonly budget: ParseBudget;

  constructor(budget: ParseBudget) {
    // onopentag は渡さない（渡すと属性の入れ物が作られて遅くなる）
    const callbacks = {
      onopentagname: (name: string) => this.countOpen(name),
      onclosetag: () => this.countClose(),
      ontext: (text: string) => this.countText(text),
      oncomment: () => this.addTextNodes(1),
      onprocessinginstruction: () => this.addTextNodes(1),
    };
    // 設定は linkedom（esm/shared/parse-from-string.js）と同じにする
    super(callbacks, { lowerCaseAttributeNames: false, decodeEntities: true, xmlMode: false });
    this.budget = budget;
  }

  private addWork(amount: number): void {
    this.work += amount;
    if (this.work > this.budget.maxWork) throw OVER_BUDGET;
  }

  private checkDepth(): void {
    if (this.depth > this.budget.maxDepth) throw OVER_BUDGET;
  }

  private addTextNodes(amount: number): void {
    this.textNodes += amount;
    if (this.budget.maxTextNodes !== undefined && this.textNodes > this.budget.maxTextNodes) throw OVER_BUDGET;
  }

  private countText(text: string): void {
    this.addTextNodes(1);
    // 実体参照は 1 文字ずつ届き、書き出しても数は変わらないので足さない（1 文字の区切りは要素などの数で抑えられる）
    if (this.budget.maxTextNodes === undefined || this.rawText || text.length < 2) return;
    const special = /[<>&\xA0]/g;
    while (special.test(text)) this.addTextNodes(1);
  }

  // 属性は、名前を読むたびに数える（重複した名前も数える）
  override onattribname(start: number, endIndex: number): void {
    this.attributes += 1;
    this.attrWeight += 2 * this.attributes - 1;
    const { maxAttributes, maxAttrWeight } = this.budget;
    if (maxAttributes !== undefined && this.attributes > maxAttributes) throw OVER_BUDGET;
    if (maxAttrWeight !== undefined && this.attrWeight > maxAttrWeight) throw OVER_BUDGET;
    super.onattribname(start, endIndex);
  }

  private countOpen(name: string): void {
    this.attributes = 0;
    this.rawText = name === "script" || name === "style";
    this.depth += 1;
    this.elements += 1;
    if (this.budget.maxElements !== undefined && this.elements > this.budget.maxElements) throw OVER_BUDGET;
    // 閉じタグの要らない要素は並びに積まれないので、手間は深さに比例しない
    this.addWork(this.isVoidElement(name) ? 1 : this.depth);
    if (CONTEXT_TAGS.has(name)) {
      this.addWork((this as unknown as { foreignContext: unknown[] }).foreignContext.length);
    }
  }

  private countClose(): void {
    // `</p>`・`</br>` で補われる要素は、開きタグの終わりを通らないのでここで確かめる。
    // 入力の終わりの後始末では、切れたタグ（linkedom は要素にしない）も閉じられるので確かめない
    if (!this.finishing) this.checkDepth();
    this.rawText = false;
    this.depth = Math.max(0, this.depth - 1);
  }

  // 深さは開きタグが最後まで読めた所で確かめる（末尾で切れたタグは linkedom の木に入らない）
  override onopentagend(endIndex: number): void {
    this.checkDepth();
    super.onopentagend(endIndex);
  }

  override onselfclosingtag(endIndex: number): void {
    this.checkDepth();
    super.onselfclosingtag(endIndex);
  }

  // 対応する開きタグの無い閉じタグも、並びを全部なぞる。利用側の onclosetag には届かないのでここで数える
  override onclosetag(start: number, endIndex: number): void {
    this.addWork(this.depth + 1);
    super.onclosetag(start, endIndex);
  }

  finish(): void {
    this.finishing = true;
    this.end();
  }
}

/** linkedom が読む前に、同じ解析器で入れ子と手間を数える。上限を超えたら true（読み込まずに断る） */
export function exceedsParseBudget(html: string, budget: ParseBudget): boolean {
  const parser = new BudgetParser(budget);
  try {
    parser.write(html);
    parser.finish();
  } catch (err) {
    if (err === OVER_BUDGET) return true;
    throw err;
  }
  return false;
}
