/** Rust が返す録音のエラーを、案内の種類に分ける */
export function micErrorKind(message: string): "no-device" | "mic-denied" | "failed" {
  if (message.includes("mic-denied")) return "mic-denied";
  if (message.includes("no-input-device")) return "no-device";
  return "failed";
}
