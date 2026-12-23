// 「Python コード」の一覧を保存先につなぐ（表示そのものは SavedPythonView）

import { useEffect, useState } from "react";
import { savedCodeStore } from "./saved-code-store";
import { SavedPythonView } from "./SavedPythonView";

export function SavedPythonScreen({ onBack }: { onBack: () => void }) {
  const { definitions, status } = savedCodeStore.useSnapshot();
  useEffect(() => {
    void savedCodeStore.reload();
  }, []);
  const [failed, setFailed] = useState(false);
  return (
    <SavedPythonView
      onBack={onBack}
      saved={definitions}
      status={status}
      onDelete={(name) => void savedCodeStore.remove(name).then((ok) => setFailed(!ok))}
      failed={failed}
    />
  );
}
