// HTTP の状態番号に添える文（Reason-Phrase）
//
// Rust の net_fetch は状態番号だけを返すので、そのまま Response を作ると statusText が空になる。
// AI SDK は、エラーの本文が読めない形（例: LM Studio の {"error":"Channel Error"}）のとき
// statusText をエラーの文に使う。空だと文の無いエラーになり、画面に「Unknown error」と出ていた。
// ブラウザやデスクトップ版（Node の fetch）と同じ文を添えて、そろえる。

const REASON_PHRASES: Record<number, string> = {
  400: "Bad Request",
  401: "Unauthorized",
  402: "Payment Required",
  403: "Forbidden",
  404: "Not Found",
  405: "Method Not Allowed",
  408: "Request Timeout",
  409: "Conflict",
  413: "Payload Too Large",
  415: "Unsupported Media Type",
  422: "Unprocessable Entity",
  429: "Too Many Requests",
  500: "Internal Server Error",
  501: "Not Implemented",
  502: "Bad Gateway",
  503: "Service Unavailable",
  504: "Gateway Timeout",
};

/** 状態番号に合う文。知らない番号は「HTTP 418」のように番号だけを書く（空にはしない） */
export function statusTextFor(status: number): string {
  if (status >= 200 && status < 400) return REASON_PHRASES[status] ?? "";
  return REASON_PHRASES[status] ?? `HTTP ${status}`;
}
