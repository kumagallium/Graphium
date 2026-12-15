// モデル管理 API
// GET /api/models — 一覧
// POST /api/models — 追加
// PUT /api/models/:id — 更新
// DELETE /api/models/:id — 削除
// POST /api/models/available — プロバイダーのモデル一覧取得
//
// サブスク型（Copilot の CLI・ChatGPT のサインイン）の取得・ログイン・状態の口は、この端末の
// ファイルと子プロセスに触るので routes/models-subscriptions.ts に分けてある（同じ /api/models の下に付く）。

import { Hono, type Context } from "hono";
import { listModels, addModel, updateModel, removeModel, getDefaultModel, getModel } from "../config/models.js";
import { fetchAvailableModels } from "../services/llm.js";
import { host } from "../host/index.js";
import { errorBody } from "../../lib/ai-error-codes.js";
import { isSubscriptionProvider } from "../../lib/subscription-providers.js";
import { isDuplicateModelName } from "../../lib/model-name-rules.js";

const app = new Hono();

// 表示名の重複を断るときの本文。クライアントは同じ文言をローカルで先に出すが、
// クライアントを通らない呼び出し（curl 等）でも同じ規則で断る。
const DUPLICATE_MODEL_NAME_ERROR =
  "Another model already has this name. Give this one a different name.";

// 鍵なしの接続先（Ollama など）に入れるダミー値。送っても漏れるものが無い
const KEYLESS_PLACEHOLDER = "local";

const API_KEY_REENTRY_ERROR =
  "The saved API key cannot be sent to a different server. Enter the API key again.";

function urlOrigin(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const u = new URL(value);
    return u.protocol === "http:" || u.protocol === "https:" ? u.origin : null;
  } catch {
    return null;
  }
}

/**
 * 保存済みキーを、保存済みの接続先と別のオリジンへ送ろうとしているか。
 * 接続先を差し替えるだけで保存済みキーを外へ送らせられないようにする（キーを読み出せない設計の穴埋め）。
 * 対象外: 保存済みのキーが無い・ダミー値・サブスク型（apiBase が CLI のパスで URL でない）・
 * 新しい接続先が空（既定に戻す）。
 */
function wouldSendStoredKeyElsewhere(
  stored: { provider: string; apiKey: string; apiBase?: string | null },
  nextApiBase: string | undefined,
): boolean {
  if (!stored.apiKey || stored.apiKey === KEYLESS_PLACEHOLDER) return false;
  if (isSubscriptionProvider(stored.provider)) return false;
  if (!nextApiBase) return false;
  const next = urlOrigin(nextApiBase);
  // 空でないのに http(s) の絶対 URL として読めない値（"//host/v1"・"host"・空白だけ）は
  // 別のオリジンと同じ扱いにする（解釈の違いで保存済みキーが別の宛先へ出るのを防ぐ）
  if (next === null) return true;
  return next !== urlOrigin(stored.apiBase);
}

const COPILOT_CLI_PATH_ERROR =
  "The Copilot CLI path must be an absolute path to an existing executable file (not a script, a network path, or a file inside the data folder).";

/** copilot-subscription の api_base は CLI のパス。起動できるものだけ受ける（空は自動検出） */
function invalidCopilotCliPath(provider: string | undefined, apiBase: string | null | undefined): boolean {
  if (provider !== "copilot-subscription" || !apiBase || !apiBase.trim()) return false;
  return host.subscriptions.copilotCliPathProblem(apiBase) !== null;
}

function copilotCliPathInvalid(c: Context) {
  return c.json({ error: COPILOT_CLI_PATH_ERROR, code: "COPILOT_CLI_PATH_INVALID" }, 400);
}

function keyReentryRequired(c: Context) {
  return c.json({ error: API_KEY_REENTRY_ERROR, code: "API_KEY_REENTRY_REQUIRED" }, 400);
}

// 登録済みモデル一覧
app.get("/", (c) => {
  const models = listModels();
  const defaultModel = getDefaultModel();
  return c.json({
    models: models.map((m) => ({
      name: m.name,
      provider: m.provider,
      model_id: m.modelId,
      api_base: m.apiBase ?? "",
      supports_function_calling: true,
      id: m.id,
      ...(typeof m.vision === "boolean" ? { vision: m.vision } : {}),
      rate: m.rate
        ? {
            input: m.rate.input,
            output: m.rate.output,
            cache_read: m.rate.cacheRead,
            cache_write: m.rate.cacheWrite,
            currency: m.rate.currency ?? "usd",
          }
        : undefined,
    })),
    default: defaultModel?.name ?? "",
  });
});

// モデル追加
// source_model_id を指定すると、既存モデルの認証情報（apiKey / apiBase）を再利用する
app.post("/", async (c) => {
  const body = await c.req.json<{
    model_name: string;
    provider: string;
    model_id: string;
    api_key?: string;
    api_base?: string;
    source_model_id?: string;
    vision?: unknown;
  }>();

  // source_model_id が指定された場合、既存モデルから認証情報を取得
  let apiKey = body.api_key ?? "";
  let apiBase = body.api_base;
  if (body.source_model_id) {
    const source = getModel(body.source_model_id);
    if (!source) {
      return c.json({ error: "Source model not found" }, 404);
    }
    // 認証情報を借りるのだから、プロバイダーも借り元に揃える（画面の取り違えで別のプロバイダー名の
    // モデルができたり、キーの無いサブスク型が「キーが無い」で断られたりしないように）
    body.provider = source.provider;
    if (wouldSendStoredKeyElsewhere(source, apiBase)) {
      // 別の接続先へは保存済みキーを引き継がない。要求のキーがあればそれを使う
      if (!body.api_key) return keyReentryRequired(c);
      apiKey = body.api_key;
    } else {
      apiKey = source.apiKey;
      if (apiBase === undefined) apiBase = source.apiBase ?? undefined;
    }
  }

  if (invalidCopilotCliPath(body.provider, apiBase)) return copilotCliPathInvalid(c);

  // サブスク型プロバイダは API キー不要（各 CLI のサブスク認証を使う）。
  const requiresApiKey = !isSubscriptionProvider(body.provider);
  if (
    !body.model_name ||
    !body.provider ||
    !body.model_id ||
    (requiresApiKey && !apiKey)
  ) {
    return c.json({ error: "Required fields are missing" }, 400);
  }

  // 表示名は一意という前提で名前引き（resolveModelConfig 等）が動くため、追加時点で断る。
  // code を付けるのは、クライアントが多言語化した文言に置き換えられるようにするため
  // （error は curl 等クライアントを通らない呼び出し向けの英語メッセージとして残す）
  if (isDuplicateModelName(body.model_name, "", listModels())) {
    return c.json({ error: DUPLICATE_MODEL_NAME_ERROR, code: "DUPLICATE_MODEL_NAME" }, 400);
  }

  const model = addModel({
    name: body.model_name,
    provider: body.provider,
    modelId: body.model_id,
    apiKey,
    apiBase: apiBase ?? null,
    // 真偽値だけ受ける（それ以外は決めていない扱い）
    ...(typeof body.vision === "boolean" ? { vision: body.vision } : {}),
  });

  return c.json({ message: `Model '${model.name}' added`, id: model.id }, 201);
});

// モデル更新
app.put("/:id", async (c) => {
  const id = c.req.param("id");
  const body = await c.req.json<{
    model_name?: string;
    provider?: string;
    model_id?: string;
    api_key?: string;
    api_base?: string;
    rate?: {
      input?: number;
      output?: number;
      cache_read?: number;
      cache_write?: number;
      currency?: "usd" | "jpy";
    } | null;
    /** true / false で決める。null で決めていない状態に戻す。それ以外は触らない */
    vision?: unknown;
  }>();

  // rate: null で明示的にクリア、未指定なら更新しない
  let rateUpdate: Parameters<typeof updateModel>[1]["rate"] | undefined = undefined;
  if (body.rate === null) {
    rateUpdate = undefined; // updateModel 側で「触らない」になる扱い
  } else if (body.rate && typeof body.rate.input === "number" && typeof body.rate.output === "number") {
    rateUpdate = {
      input: body.rate.input,
      output: body.rate.output,
      cacheRead: body.rate.cache_read,
      cacheWrite: body.rate.cache_write,
      currency: body.rate.currency === "jpy" ? "jpy" : "usd",
    };
  }

  // 名前を変えるときだけ重複を確認する。変えない PUT（API キーだけ更新する等）は、既に
  // 重複した名前を持っている利用者の操作を止めないため、必ず通す。
  if (body.model_name !== undefined) {
    const current = getModel(id);
    if (
      current &&
      body.model_name.trim() !== current.name.trim() &&
      isDuplicateModelName(body.model_name, id, listModels())
    ) {
      return c.json({ error: DUPLICATE_MODEL_NAME_ERROR, code: "DUPLICATE_MODEL_NAME" }, 400);
    }
  }

  // copilot-subscription の api_base は CLI のパス。起動できるものだけ受ける
  if (body.api_base !== undefined) {
    const effectiveProvider = body.provider ?? getModel(id)?.provider;
    if (invalidCopilotCliPath(effectiveProvider, body.api_base)) return copilotCliPathInvalid(c);
  }

  // 接続先を別のオリジンへ変えるなら、保存済みキーは引き継げない（キーの再入力が要る）
  if (body.api_base !== undefined && !body.api_key) {
    const current = getModel(id);
    if (current && wouldSendStoredKeyElsewhere(current, body.api_base)) {
      return keyReentryRequired(c);
    }
  }

  const updated = updateModel(id, {
    ...(body.model_name ? { name: body.model_name } : {}),
    ...(body.provider ? { provider: body.provider } : {}),
    ...(body.model_id ? { modelId: body.model_id } : {}),
    ...(body.api_key ? { apiKey: body.api_key } : {}),
    ...(body.api_base !== undefined ? { apiBase: body.api_base || null } : {}),
    ...(rateUpdate ? { rate: rateUpdate } : {}),
    ...(typeof body.vision === "boolean" || body.vision === null ? { vision: body.vision } : {}),
  });

  if (!updated) {
    return c.json({ error: "Model not found" }, 404);
  }
  return c.json({ message: `Model '${updated.name}' updated` });
});

// モデル削除
app.delete("/:id", (c) => {
  const id = c.req.param("id");
  const removed = removeModel(id);
  if (!removed) {
    return c.json({ error: "Model not found" }, 404);
  }
  return c.json({ message: "Model deleted" });
});

// プロバイダーのモデル一覧を取得
// source_model_id を指定すると、既存モデルの認証情報を使って取得する
app.post("/available", async (c) => {
  const body = await c.req.json<{
    provider?: string;
    api_key?: string;
    api_base?: string;
    source_model_id?: string;
  }>();

  let provider = body.provider ?? "";
  let apiKey = body.api_key ?? "";
  let apiBaseUrl = body.api_base;

  // source_model_id が指定された場合、既存モデルから認証情報を取得
  if (body.source_model_id) {
    const source = getModel(body.source_model_id);
    if (!source) {
      return c.json({ error: "Source model not found" }, 404);
    }
    provider = source.provider;
    if (wouldSendStoredKeyElsewhere(source, apiBaseUrl)) {
      // 別の接続先へは保存済みキーを送らない。要求のキーがあればそれを使う
      if (!body.api_key) return keyReentryRequired(c);
      apiKey = body.api_key;
    } else {
      apiKey = source.apiKey;
      if (apiBaseUrl === undefined) apiBaseUrl = source.apiBase ?? undefined;
    }
  }

  if (invalidCopilotCliPath(provider, apiBaseUrl)) return copilotCliPathInvalid(c);

  // copilot-subscription は API キーを持たない（CLI の listModels で取得する）
  if (!provider || (!apiKey && !isSubscriptionProvider(provider))) {
    return c.json({ error: "provider and api_key are required" }, 400);
  }

  try {
    const models = await fetchAvailableModels(provider, apiKey, apiBaseUrl);
    return c.json({ models });
  } catch (err) {
    // fetchAvailableModels 由来の CodedError（INVALID_API_KEY 等）は code を JSON に通す
    return c.json(errorBody(err), 502);
  }
});

export default app;
