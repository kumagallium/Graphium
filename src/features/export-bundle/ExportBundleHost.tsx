// 書き出しの画面（ExportDialog）を、いま使っている保存先につないで出す。
// target が null のあいだは何も出さない。

import { getActiveProvider } from "../../lib/storage/registry";
import { isTauri } from "../../lib/platform";
import { ExportDialog } from "./ExportDialog";
import { countExcludedInTarget, estimateMaterialCount, exportBundle, type ExportTarget } from "./download";

export function ExportBundleHost({ target, onClose }: { target: ExportTarget | null; onClose: () => void }) {
  return (
    <ExportDialog
      open={target !== null}
      onClose={onClose}
      count={target === null || target === "all" ? "all" : target.length}
      estimateMaterials={() => (target === null ? Promise.resolve(0) : estimateMaterialCount(target))}
      countExcluded={() =>
        target === null ? Promise.resolve(0) : countExcludedInTarget(getActiveProvider(), target)
      }
      canWriteFolder={isTauri()}
      onExport={(options, onProgress) => exportBundle(getActiveProvider(), target ?? [], options, onProgress)}
    />
  );
}
