// iPad 版で、AI の接続先・外部ツール（MCP サーバー）を登録する前に、何をどこへ送るかを見せて同意を取る。
//
// App Store の審査の決まり 5.1.2(i)（第三者の AI と共有するなら、送る前にはっきり示して許可を得る）のため。
// この説明のあと、iPad の入力シート（Rust が文を決め、宛先を隠せない）でもう一度宛先を確かめる。
// iPad 版で外の AI・道具へ送る道は、この入力シートを通る登録だけ（key-prompt.ts）。

import { confirmAction } from "../ui/confirm-dialog";
import { getLocale, t } from "../i18n";
import { privacyPolicyUrl } from "../lib/privacy-policy-url";
import { ownTable } from "../lib/own-table";

export type SendTarget = {
  kind: string;
  base: string;
};

/** 種類ごとの既定の送り先（core_host.rs の default_base と同じ） */
const DEFAULT_BASE: Record<string, string> = ownTable({
  anthropic: "https://api.anthropic.com",
  openai: "https://api.openai.com/v1",
  google: "https://generativelanguage.googleapis.com",
});

/** 画面に見せる送り先（ホスト名と、あればポート）。読めなければ空 */
export function sendTargetHost(target: SendTarget): string {
  const raw = target.base.trim() || DEFAULT_BASE[target.kind] || "";
  try {
    return new URL(raw).host;
  } catch {
    return "";
  }
}

// t() は値を String.replace で埋めるので、`$&` などが解釈されないよう印を置いてから差し込む
const MARK = "\u0001HOST\u0001";

/** 説明の本文 */
export function sendConsentMessage(target: SendTarget): string {
  const key = target.kind === "mcp" ? "ipad.sendConsent.mcp" : "ipad.sendConsent.ai";
  const host = sendTargetHost(target) || target.base.trim();
  return t(key, { host: MARK }).split(MARK).join(host);
}

/** 同じ起動の中で同意を得た送り先（同じ登録で入力シートが何度か出ても、説明は 1 回にする） */
const consented = new Set<string>();

/** 説明を出して、同意なら true。同じ送り先に、この起動の中で同意済みなら聞かずに true */
export async function confirmSendConsent(target: SendTarget): Promise<boolean> {
  const id = `${target.kind} ${sendTargetHost(target) || target.base.trim()}`;
  if (consented.has(id)) return true;
  const ok = await confirmAction(sendConsentMessage(target), {
    confirmLabel: t("ipad.sendConsent.agree"),
    cancelLabel: t("common.cancel"),
    link: { label: t("ipad.sendConsent.privacy"), href: privacyPolicyUrl(getLocale()) },
  });
  if (ok) consented.add(id);
  return ok;
}

/** テスト用: 同意の記録を消す */
export function __resetSendConsentForTest(): void {
  consented.clear();
}
