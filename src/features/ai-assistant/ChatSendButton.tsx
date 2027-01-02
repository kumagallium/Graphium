// チャットの送るボタンと、その下の案内（ノート横のチャットと、全画面のチャットで共用）
//
// 以前は紙飛行機の「送信」で、「どこかの誰かに送られるのか」と不安にさせていた。
// 形は上向きの矢印（上の会話に載せる）にし、言葉は「質問する」にする。
// ただし、質問は設定した AI に実際に渡る。それを隠さないよう、だれに質問するのか（モデルの名前）を出す。
// 名前が分からないときは、分かったふりをせず「AI に質問する」とだけ書く。

import { useEffect, useState } from "react";
import { ArrowUp } from "lucide-react";
import { useT } from "../../i18n";
import { isTouchDevice } from "../../lib/touch-device";
import { formatShortcut } from "../../lib/shortcut-label";
import { Button } from "@ui/button";
import { resolveChatModelName } from "../chat-images/model-capability";
import { SETTINGS_SAVED_EVENT } from "../settings/store";

/** チャットで答える AI の名前。分かるまで・分からないときは null */
export function useChatModelName(): string | null {
  const [name, setName] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    const load = () =>
      void resolveChatModelName().then((next) => {
        if (!cancelled) setName(next);
      });
    load();
    // 設定でモデルを替えて戻ってきたときに、古い名前を出し続けない
    window.addEventListener("focus", load);
    window.addEventListener(SETTINGS_SAVED_EVENT, load);
    return () => {
      cancelled = true;
      window.removeEventListener("focus", load);
      window.removeEventListener(SETTINGS_SAVED_EVENT, load);
    };
  }, []);
  return name;
}

function useAskLabel(model: string | null): string {
  const t = useT();
  return model ? t("aiChat.askModel", { model }) : t("aiChat.ask");
}

export function ChatSendButton({ model, disabled, onClick }: { model: string | null; disabled: boolean; onClick: () => void }) {
  const label = useAskLabel(model);
  return (
    <Button
      size="sm"
      onClick={onClick}
      disabled={disabled}
      data-tooltip={label}
      aria-label={label}
      data-test="chatSend"
      className="h-7 w-7 shrink-0 p-0"
    >
      <ArrowUp size={14} aria-hidden />
    </Button>
  );
}

/** 入力欄の下の案内。キーボードで送る端末では、送るキーも添える */
export function ChatSendHint({ model }: { model: string | null }) {
  const label = useAskLabel(model);
  return (
    <span className="min-w-0 max-w-[16rem] truncate" title={label} data-test="chatSendHint">
      {isTouchDevice()
        ? label
        : `${formatShortcut(["mod", "Enter"], { macSeparator: "+" })}  ${label}`}
    </span>
  );
}
