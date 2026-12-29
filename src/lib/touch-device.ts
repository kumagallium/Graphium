/** 指で触る端末か（スマホ・タブレット）。画面のキーボードを使うので、⌘ や Shift の案内は出さない */
export function isTouchDevice(): boolean {
  return (
    typeof navigator !== "undefined" &&
    navigator.maxTouchPoints > 0 &&
    typeof window !== "undefined" &&
    !!window.matchMedia?.("(pointer: coarse)").matches
  );
}
