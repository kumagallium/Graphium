import { isIpadBuild } from "../../lib/storage/shared/picker";

/** ほかのアプリの音（相手の声）を録れるか。iPadOS はアプリにその音を渡さないので、iPad ではマイクだけ */
export function canCaptureSystem(): boolean {
  return !isIpadBuild();
}
