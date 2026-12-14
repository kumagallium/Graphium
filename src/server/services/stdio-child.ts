// stdio の MCP サーバー（子プロセス）を、このプロセスが終わるときに残さないための transport。
//
// SDK の close() は「stdin を閉じる → 2 秒待つ → SIGTERM → 2 秒待つ → SIGKILL」の順で、待ちのタイマーは
// unref されている。待っている間にこちらが終了すると合図は送られず、stdin が閉じても終わらない子は
// 親を失って残り続ける。生きている子を覚えておき、終了時にまとめて合図を送る。
//
// SIGKILL でこのプロセスごと落とされたときは exit が走らないので守れない。

import type { ChildProcess } from "node:child_process";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const liveChildren = new Set<ChildProcess>();
let exitHookInstalled = false;

/** 生きている子すべてに終了の合図を送る（exit の中で呼ぶので同期だけ）。終了済みの子には送られない */
function terminateLiveChildren(): void {
  for (const child of liveChildren) {
    try {
      child.kill("SIGTERM");
    } catch {
      // 合図を送れない子のために、残りの子を諦めない
    }
  }
}

function track(child: ChildProcess): void {
  if (!exitHookInstalled) {
    exitHookInstalled = true;
    process.once("exit", terminateLiveChildren);
  }
  liveChildren.add(child);
  child.once("exit", () => liveChildren.delete(child));
}

export class TrackedStdioTransport extends StdioClientTransport {
  private child: ChildProcess | undefined;

  override async start(): Promise<void> {
    const started = super.start();
    // SDK は ChildProcess を公開していない。pid だけで覚えると、終了後に別のプロセスへ使い回された番号へ
    // 合図を送りうるので、ChildProcess そのものを持つ（spawn は start() の中で同期に済んでいる）
    const child = (this as unknown as { _process?: ChildProcess })._process;
    if (child?.pid !== undefined) {
      this.child = child;
      track(child);
    }
    return started;
  }

  /** 握手が済んでいない子を待たずに止める。従わなければ close() の続きが SIGKILL を送る */
  async closeWithoutGrace(): Promise<void> {
    const closed = this.close();
    // 時間切れと後始末の両方から呼ばれる。片付け中の子へ合図を重ねない
    if (this.child && !this.child.killed) this.child.kill("SIGTERM");
    return closed;
  }
}
