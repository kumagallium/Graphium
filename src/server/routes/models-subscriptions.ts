// サブスク型の接続先（GitHub Copilot の CLI・Sign in with ChatGPT）の、取得・ログイン・状態の口。
//
// この端末のファイルと子プロセス（CLI の起動・サインインの受け口）に触るので、Node.js のプロセスが前提。
// 中核（scripts/core-bundle/entry.ts）には入れない。app.ts が routes/models.ts と同じ /api/models の下に付ける。
//   GET  /api/models/copilot-cli-status
//   GET  /api/models/copilot/status・auth  POST /api/models/copilot/install・login（と cancel）
//   GET  /api/models/chatgpt/status・models POST /api/models/chatgpt/sign-in（と cancel）・sign-out・welcomed

import { Hono, type Context, type MiddlewareHandler } from "hono";
import { aiErrorCodeOf } from "../../lib/ai-error-codes.js";
import { getServerMode } from "../config/models.js";
import { isCopilotCliAvailable, resolveCopilotBinaryAsync } from "../services/cli-binary-resolver.js";
import { copilotCliManager, CopilotCliError } from "../services/copilot-cli-manager.js";
import { listCopilotModels } from "../services/copilot-subscription.js";
import { chatgptPlanManager, ChatGptSignInError } from "../services/chatgpt-plan/manager.js";
import { describeChatGptPlanError, listChatGptPlanModels } from "../services/chatgpt-plan/model.js";

const app = new Hono();

// GitHub Copilot CLI が検出できるか（copilot-subscription の 1-click 登録を出すか判定）。
// claude と違いアカウント情報は返さない — Copilot CLI のログイン情報は公開された
// 設定ファイルに無く、確認には CLI の spawn が必要で設定画面を開くたびに払うには重い。
app.get("/copilot-cli-status", (c) => {
  return c.json({ available: isCopilotCliAvailable() });
});

// ---- Copilot CLI の取得とログイン（設定 → AI の「Copilot に接続」） ----

// 状態を変える POST は application/json だけ受ける。他サイトのフォーム等（simple request）から
// CLI の取得・ログインが起動されないようにする（JSON は CORS のプリフライトを要する）
const requireJson: MiddlewareHandler = async (c, next) => {
  const type = c.req.header("content-type") ?? "";
  if (!/^application\/json\b/i.test(type)) {
    return c.json(
      { error: "Content-Type must be application/json", code: "UNSUPPORTED_MEDIA_TYPE" },
      415,
    );
  }
  await next();
};
app.use("/copilot/install", requireJson);
app.use("/copilot/install/cancel", requireJson);
app.use("/copilot/login", requireJson);
app.use("/copilot/login/cancel", requireJson);
app.use("/chatgpt/sign-in", requireJson);
app.use("/chatgpt/sign-in/cancel", requireJson);
app.use("/chatgpt/sign-out", requireJson);
app.use("/chatgpt/welcomed", requireJson);

// 状態（軽い。CLI は起動しない）
app.get("/copilot/status", async (c) => c.json(await copilotCliManager.getStatus()));

// 公式配布物の取得を始める（進捗は status で読む）
app.post("/copilot/install", (c) => {
  try {
    copilotCliManager.startInstall();
    return c.json({}, 202);
  } catch (err) {
    return copilotErrorResponse(c, err);
  }
});

app.post("/copilot/install/cancel", (c) => {
  copilotCliManager.cancelInstall();
  return c.json({});
});

// ログインを始める（mode: web=ブラウザ承認 / device=8 桁コード）
app.post("/copilot/login", async (c) => {
  const body = await c.req.json<{ mode?: string }>().catch(() => ({}) as { mode?: string });
  const mode = body.mode === "device" ? "device" : "web";
  try {
    await copilotCliManager.startLogin(mode);
    return c.json({}, 202);
  } catch (err) {
    return copilotErrorResponse(c, err);
  }
});

app.post("/copilot/login/cancel", (c) => {
  copilotCliManager.cancelLogin();
  return c.json({});
});

// ログインと利用資格の確認（CLI を起動してモデル一覧を取る。重いのでボタン操作時だけ）
app.get("/copilot/auth", async (c) => {
  const cli = await resolveCopilotBinaryAsync();
  if (!cli) {
    return c.json({
      ok: false,
      code: "COPILOT_CLI_MISSING",
      message: "Copilot CLI is not installed",
    });
  }
  try {
    const models = await listCopilotModels(cli.path);
    return c.json({ ok: true, models });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const code =
      aiErrorCodeOf(err) === "COPILOT_SUBSCRIPTION_AUTH_EXPIRED"
        ? "COPILOT_NOT_SIGNED_IN"
        : classifyCopilotAuthError(message);
    return c.json({ ok: false, code, message });
  }
});

/**
 * auth の失敗文を分類する。未ログイン・認証切れ（401 含む）は NOT_SIGNED_IN、
 * 認証は通るが使えない（契約・ポリシー）は NO_ACCESS、どれにも当たらなければ CHECK_FAILED
 * （UI は勝手にログインを始めず「確認できなかった」＋再試行にする）。
 */
export function classifyCopilotAuthError(
  message: string,
): "COPILOT_NOT_SIGNED_IN" | "COPILOT_NO_ACCESS" | "COPILOT_CHECK_FAILED" {
  if (
    /not authenticated|authentication (is )?(missing|required|expired)|not (signed|logged) in|sign in|log ?in required|unauthorized|\b401\b/i.test(
      message,
    )
  ) {
    return "COPILOT_NOT_SIGNED_IN";
  }
  if (/no access|not entitled|no copilot|subscription|policy|forbidden|\b403\b|not enabled/i.test(message)) {
    return "COPILOT_NO_ACCESS";
  }
  return "COPILOT_CHECK_FAILED";
}

function copilotErrorResponse(c: Context, err: unknown) {
  if (err instanceof CopilotCliError) {
    const status =
      err.code === "ALREADY_INSTALLING" || err.code === "ALREADY_SIGNING_IN" ? 409 : 400;
    return c.json({ error: err.message, code: err.code }, status);
  }
  return c.json({ error: err instanceof Error ? err.message : String(err) }, 500);
}

// ---- Sign in with ChatGPT（設定 → AI の「ChatGPT でサインイン」） ----

// 状態（軽い。ネットワークは使わない）
app.get("/chatgpt/status", (c) => c.json(chatgptPlanManager.getStatus()));

// サインインを始める。返った authUrl をシステムブラウザで開く（進捗は status で読む）
app.post("/chatgpt/sign-in", async (c) => {
  if (getServerMode() !== "node") {
    return c.json(
      { error: "Sign in with ChatGPT is not available in this environment.", code: "CHATGPT_UNAVAILABLE" },
      400,
    );
  }
  try {
    const { authUrl } = await chatgptPlanManager.startSignIn();
    return c.json({ authUrl }, 202);
  } catch (err) {
    return chatgptErrorResponse(c, err);
  }
});

app.post("/chatgpt/sign-in/cancel", (c) => {
  chatgptPlanManager.cancelSignIn();
  return c.json({});
});

// サインアウト（OpenAI 側でのトークン失効を試み、ローカルのトークンは必ず消す）
app.post("/chatgpt/sign-out", async (c) => {
  try {
    return c.json(await chatgptPlanManager.signOut());
  } catch (err) {
    return chatgptErrorResponse(c, err);
  }
});

// 初回の案内を見た印
app.post("/chatgpt/welcomed", (c) => {
  try {
    chatgptPlanManager.markWelcomed();
    return c.json({});
  } catch (err) {
    return chatgptErrorResponse(c, err);
  }
});

// サインインとプラン利用の確認（モデル一覧を取る。ボタン操作時だけ）
app.get("/chatgpt/models", async (c) => {
  const status = chatgptPlanManager.getStatus();
  if (!status.account) {
    return c.json({ ok: false, code: "CHATGPT_NOT_SIGNED_IN", message: "Not signed in with ChatGPT" });
  }
  if (!status.account.planUsage) {
    return c.json({
      ok: false,
      code: "CHATGPT_PLAN_USAGE_NOT_GRANTED",
      message: "Plan usage was not granted for this sign-in",
    });
  }
  try {
    const models = await listChatGptPlanModels();
    return c.json({ ok: true, models });
  } catch (err) {
    const described = describeChatGptPlanError(err);
    const code =
      described?.code === "CHATGPT_PLAN_AUTH_EXPIRED"
        ? "CHATGPT_NOT_SIGNED_IN"
        : described?.code === "CHATGPT_PLAN_NOT_ELIGIBLE"
          ? "CHATGPT_NOT_ELIGIBLE"
          : "CHATGPT_CHECK_FAILED";
    const message = described?.message ?? (err instanceof Error ? err.message : String(err));
    return c.json({ ok: false, code, message });
  }
});

function chatgptErrorResponse(c: Context, err: unknown) {
  if (err instanceof ChatGptSignInError) {
    const status = err.code === "ALREADY_SIGNING_IN" ? 409 : 400;
    return c.json({ error: err.message, code: err.code }, status);
  }
  return c.json({ error: err instanceof Error ? err.message : String(err) }, 500);
}

export default app;
