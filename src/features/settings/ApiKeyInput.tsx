// API キーの入力欄。
//
// 中核が画面の中で動くとき（iPad）は、値を画面に打ち込ませず、OS の入力シートを開くボタンにする。
// 親に渡る値は引換券（graphium-credential:<id>）で、鍵そのものは画面の JS に載らない。
// それ以外では今までどおりの伏せ字の欄。

import { useState } from "react";
import { Input } from "@ui/form-field";
import { useT } from "../../i18n";
import { getInProcessBackend } from "../../lib/in-process-backend";

export function ApiKeyInput({
  value,
  onChange,
  provider,
  apiBase,
  placeholder,
  header,
  sse,
}: {
  value: string;
  onChange: (value: string) => void;
  /** 鍵を送ってよい宛先を決めるのに使う（入力シートのときだけ） */
  provider: string;
  apiBase: string;
  placeholder?: string;
  /** MCP: 鍵を入れるヘッダー名（無ければ Authorization: Bearer）と、SSE 方式か */
  header?: string;
  sse?: boolean;
}) {
  const t = useT();
  const [error, setError] = useState("");
  if (!__GRAPHIUM_IN_PROCESS_CORE__ || !getInProcessBackend()) {
    return (
      <Input
        type="password"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="font-mono text-sm"
      />
    );
  }
  return (
    <div>
      <button
        type="button"
        className="w-full rounded-md border border-border bg-background px-3 py-2 text-left text-sm text-foreground hover:bg-muted/50"
        onClick={async () => {
          setError("");
          try {
            const { promptForCredential } = await import("../../in-process/key-prompt");
            const ticket = await promptForCredential({ kind: provider, base: apiBase, header, sse });
            if (ticket) onChange(ticket);
          } catch (e) {
            setError(typeof e === "string" ? e : e instanceof Error ? e.message : String(e));
          }
        }}
      >
        {value ? "••••••••" : t("settings.aiConnect.form.key")}
      </button>
      {error && <p className="mt-1 text-xs text-destructive">{error}</p>}
    </div>
  );
}
