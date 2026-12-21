// 装置・ロボットから届いた実行（server/routes/instrument.ts の InstrumentRun と同じ形）

export type InstrumentRunStatus = "queued" | "running" | "succeeded" | "failed" | "aborted" | "unknown";

/** まだ終わっていない実行（待ち・実行中）。取り込めるのは終わった実行だけ */
export function isRunFinished(run: { status: InstrumentRunStatus }): boolean {
  return run.status !== "queued" && run.status !== "running";
}
export type InstrumentParamValue = string | number | boolean;

export type InstrumentRun = {
  id: string;
  deviceId: string;
  deviceName: string;
  series: string;
  title: string;
  status: InstrumentRunStatus;
  startedAt?: string;
  endedAt?: string;
  /** 一覧（fetchInstrumentInbox）では空。取り込むときに fetchInstrumentRun で読む（note も同じ） */
  parameters: Record<string, InstrumentParamValue>;
  /** 結果の表。一覧（fetchInstrumentInbox）では省かれ、fetchInstrumentRun で読む */
  table?: string;
  /** 結果の表の文字数（一覧で表を省いたときの目安） */
  tableChars?: number;
  note?: string;
  idempotencyKey?: string;
  receivedAt: string;
  updatedAt?: string;
};

/** 実行の版（置き換えられるたびに変わる）。受け取り待ちから消すときに、読んだ版と同じかを確かめるのに使う */
export function runRev(run: { receivedAt: string; updatedAt?: string }): string {
  return run.updatedAt ?? run.receivedAt;
}

/** 登録した装置（合言葉は持たない） */
export type InstrumentDevice = {
  id: string;
  name: string;
  createdAt: string;
};
