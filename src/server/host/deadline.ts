// 時間の上限つきの実行（host.compute）で打ち切られたときのエラー。
// 中核（Node.js 無しで束ねる側）からも読むので、Node.js に頼らない。

export class DeadlineExceededError extends Error {
  constructor() {
    super("The operation exceeded its time limit");
    this.name = "DeadlineExceededError";
  }
}
