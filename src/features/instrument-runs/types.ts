// 装置・ロボットから届いた実行（server/routes/instrument.ts の InstrumentRun と同じ形）

export type InstrumentRunStatus = "succeeded" | "failed" | "aborted" | "unknown";
export type InstrumentParamValue = string | number | boolean;

export type InstrumentRun = {
  id: string;
  deviceId: string;
  deviceName: string;
  campaign: string;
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
};

/** 登録した装置（合言葉は持たない） */
export type InstrumentDevice = {
  id: string;
  name: string;
  createdAt: string;
};
