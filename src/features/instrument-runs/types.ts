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
  parameters: Record<string, InstrumentParamValue>;
  table?: string;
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
