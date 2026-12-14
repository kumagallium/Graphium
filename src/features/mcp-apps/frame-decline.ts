// 画面（枠）からの道具の呼び出しを、利用者が断ったあとの扱い（純粋。画面・通信は持たない）
//
// 断ったあとも、画面は同じ呼び出しを繰り返すことがある（vastgrid は約 5 秒おきに「Follow a grid」を呼び直す）。
// そのたびにダイアログを出すと、断っても終わらない。そこで、一度断った枠では、確認の要る呼び出しを
// 聞かずに断り続ける（実行はしない。確認の要らない呼び出しは今までどおり通る）。
// 待っているダイアログ（同じ枠から続けて来たもの）も、断った時点で取り下げる。
// 利用者が「もう一度確かめる」を押したら（reset）、また聞く。覚えるのは枠ごとで、保存しない。
//
// 断ったあとの見せ方:
//   - "saved": まだこの枠で何も実行しておらず、利用者も画面に触れていない（開いただけ＝見るだけ）。
//     画面は中身を出せずにエラーを描くだけなので、枠を外し、保存した入力と結果で見せる
//   - "row": 何か実行した・画面に触れた。画面には出ているものがあるので、枠は残して下に一言だけ出す

export type DeclineView = "saved" | "row";

export type FrameDecline = {
  /** 今のダイアログを取り下げるための signal（断ったら abort され、次の reset で新しくなる） */
  readonly signal: AbortSignal;
  /** 確認の要る呼び出しを、聞かずに断るか（この枠で一度断った） */
  skip(needsApproval: boolean): boolean;
  /** 利用者が断った（または取り下げた）。待っているダイアログも取り下げる */
  declined(tool: string): void;
  /** 呼び出しを実行した（確認の有無を問わない） */
  ran(): void;
  /** 断った状態か */
  readonly isDeclined: boolean;
  /** 断ったときに最初に名前の出た道具と、そのあと聞かずに断った回数 */
  readonly tool: string | null;
  readonly skipped: number;
  /** 断ったあとの見せ方。touched は利用者が画面に触れたか */
  view(touched: boolean): DeclineView;
  /** 「もう一度確かめる」: 断った状態を解き、また聞く */
  reset(): void;
  /** 枠を閉じた: 待っているダイアログを取り下げる */
  dispose(): void;
};

export function createFrameDecline(): FrameDecline {
  let controller = new AbortController();
  let isDeclined = false;
  let anyRan = false;
  let tool: string | null = null;
  let skipped = 0;
  return {
    get signal() {
      return controller.signal;
    },
    skip(needsApproval) {
      if (!needsApproval || !isDeclined) return false;
      skipped += 1;
      return true;
    },
    declined(name) {
      if (!isDeclined) {
        isDeclined = true;
        tool = name;
      }
      controller.abort();
    },
    ran() {
      anyRan = true;
    },
    get isDeclined() {
      return isDeclined;
    },
    get tool() {
      return tool;
    },
    get skipped() {
      return skipped;
    },
    view(touched) {
      return !anyRan && !touched ? "saved" : "row";
    },
    reset() {
      isDeclined = false;
      tool = null;
      skipped = 0;
      if (controller.signal.aborted) controller = new AbortController();
    },
    dispose() {
      controller.abort();
    },
  };
}

/** 保存した結果 CallToolResult の文の部分（text だけ。上限で切る）。無ければ "" */
export function savedResultText(result: unknown, max = 600): string {
  if (!result || typeof result !== "object") return "";
  const content = (result as { content?: unknown }).content;
  if (!Array.isArray(content)) return "";
  const text = content
    .filter((c): c is { type: "text"; text: string } => !!c && typeof c === "object" && (c as { type?: unknown }).type === "text" && typeof (c as { text?: unknown }).text === "string")
    .map((c) => c.text.trim())
    .filter((s) => s !== "")
    .join("\n");
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

/** 断った道具の見せる名前。画面が選べる文字列なので、制御文字を除いて短く切る（文字として出すだけ） */
export function shortToolLabel(name: string, max = 60): string {
  // eslint-disable-next-line no-control-regex
  const clean = name.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, "").trim();
  return clean.length > max ? `${clean.slice(0, max)}…` : clean;
}
