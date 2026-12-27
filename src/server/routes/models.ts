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
import { keyDestination, parseApiBaseUrl } from "../config/key-destination.js";
import { normalizeApiKey } from "../services/api-key.js";
import { redactKey } from "../services/log-redact.js";

const app = new Hono();

// Keychain に保存できなかったときは理由を返す（文言は keychain.ts の固定文で、キーは含まない）
app.onError((err, c) => {
  if (!err.message.startsWith("Cannot save the API key to Keychain")) throw err;
  return c.json({ error: err.message }, err.message.endsWith("too long") ? 400 : 500);
});

// 表示名の重複を断るときの本文。クライアントは同じ文言をローカルで先に出すが、
// クライアントを通らない呼び出し（curl 等）でも同じ規則で断る。
const DUPLICATE_MODEL_NAME_ERROR =
  "Another model already has this name. Give this one a different name.";

// 鍵なしの接続先（Ollama など）に入れるダミー値。送っても漏れるものが無い
const KEYLESS_PLACEHOLDER = "local";

const API_KEY_REENTRY_ERROR =
  "The saved API key cannot be sent to a different server. Enter the API key again.";

/**
 * 保存済みキーを、保存時と別の送り先（provider とオリジン）へ送ることになるか。
 * api_key を伴わない設定の変更で、保存済みキーが外へ出るのを防ぐ。
 * 対象外: 保存済みのキーが無い・ダミー値・変更後がサブスク型（キーを送らない）・何も変えない。
 * 前提: keyTarget はサブスク型へ切り替えた間だけ持つ。無ければ今の provider と api_base が保存時のもの
 */
function wouldSendStoredKeyElsewhere(
  stored: { provider: string; apiKey: string; apiBase?: string | null; keyTarget?: string },
  nextProvider: string,
  nextApiBase: string | null | undefined,
): boolean {
  if (!stored.apiKey || stored.apiKey === KEYLESS_PLACEHOLDER) return false;
  if (isSubscriptionProvider(nextProvider)) return false;
  if (
    !isSubscriptionProvider(stored.provider) &&
    nextProvider === stored.provider &&
    (nextApiBase || null) === (stored.apiBase || null)
  ) {
    return false;
  }
  const saved = stored.keyTarget ?? keyDestination(stored.provider, stored.apiBase);
  const next = keyDestination(nextProvider, nextApiBase);
  // 保存時か変更後の送り先が決まらないものは、別の送り先と同じ扱いにする
  return saved === null || next === null || next !== saved;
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

const INVALID_API_BASE_ERROR = "Invalid API Base URL";
const INVALID_API_KEY_INPUT_ERROR = "The API key must not contain spaces or control characters.";

type Body = Record<string, unknown>;

const isText = (v: unknown): v is string => typeof v === "string" && v !== "";
const isFiniteNumber = (v: unknown) => typeof v === "number" && Number.isFinite(v);

async function readBody(c: Context): Promise<Body | null> {
  const body = await c.req.json<unknown>().catch(() => null);
  return body && typeof body === "object" && !Array.isArray(body) ? (body as Body) : null;
}

function invalidInput(c: Context, field: string) {
  return c.json({ error: `Invalid value: ${field}` }, 400);
}

/** 省略できる欄の型。合わない欄の名前を返す（無ければ null） */
function invalidOptionalField(body: Body): string | null {
  const { api_key, api_base, source_model_id } = body;
  if (api_key !== undefined && typeof api_key !== "string") return "api_key";
  if (api_base !== undefined && api_base !== null && typeof api_base !== "string") return "api_base";
  if (source_model_id !== undefined && typeof source_model_id !== "string") return "source_model_id";
  return null;
}

function isValidRate(rate: unknown): boolean {
  if (rate === undefined || rate === null) return true;
  if (typeof rate !== "object" || Array.isArray(rate)) return false;
  const r = rate as Body;
  return (
    isFiniteNumber(r.input) &&
    isFiniteNumber(r.output) &&
    (r.cache_read == null || isFiniteNumber(r.cache_read)) &&
    (r.cache_write == null || isFiniteNumber(r.cache_write)) &&
    (r.currency === undefined || r.currency === "usd" || r.currency === "jpy")
  );
}

/**
 * 要求の api_base。キーを使う provider では前後の空白を落とす（パスの書き方は変えない）。
 * サブスク型は CLI のパスなので触らない
 */
function trimApiBase(provider: string, apiBase: string): string {
  return isSubscriptionProvider(provider) ? apiBase : apiBase.trim();
}

/**
 * キーを使う provider の api_base が、入口で受けられない形か（空は「既定を使う」）。
 * 保存済みの値（saved）を変えずに送り直した形は断らない
 */
function isInvalidApiBase(provider: string, apiBase: string, saved: string | null | undefined): boolean {
  if (isSubscriptionProvider(provider) || !apiBase || apiBase === (typeof saved === "string" ? saved.trim() : undefined)) return false;
  return parseApiBaseUrl(apiBase) === null;
}

function invalidApiBase(c: Context) {
  return c.json({ error: INVALID_API_BASE_ERROR }, 400);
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
  const raw = await readBody(c);
  if (!raw) return invalidInput(c, "body");
  const wrong = invalidOptionalField(raw);
  if (wrong) return invalidInput(c, wrong);
  for (const field of ["model_name", "model_id", "provider"] as const) {
    // 既存モデルを借りるときの provider は借り元の値に置き換えるので、空でもよい
    const borrowed = field === "provider" && !!raw.source_model_id;
    if (raw[field] !== undefined && (borrowed ? typeof raw[field] !== "string" : !isText(raw[field]))) {
      return invalidInput(c, field);
    }
  }
  if (raw.vision !== undefined && raw.vision !== null && typeof raw.vision !== "boolean") {
    return invalidInput(c, "vision");
  }
  const body = raw as {
    model_name?: string;
    provider?: string;
    model_id?: string;
    api_key?: string;
    api_base?: string | null;
    source_model_id?: string;
    vision?: boolean | null;
  };
  if (body.api_key !== undefined) {
    const key = normalizeApiKey(body.api_key);
    if (key === null) return c.json({ error: INVALID_API_KEY_INPUT_ERROR }, 400);
    body.api_key = key;
  }

  // source_model_id が指定された場合、既存モデルから認証情報を取得
  let apiKey = body.api_key ?? "";
  const source = body.source_model_id ? getModel(body.source_model_id) : undefined;
  let apiBase = body.api_base;
  if (typeof apiBase === "string") apiBase = trimApiBase(source?.provider ?? body.provider ?? "", apiBase);
  if (body.source_model_id) {
    if (!source) {
      return c.json({ error: "Source model not found" }, 404);
    }
    // 認証情報を借りるのだから、プロバイダーも借り元に揃える（画面の取り違えで別のプロバイダー名の
    // モデルができたり、キーの無いサブスク型が「キーが無い」で断られたりしないように）
    body.provider = source.provider;
    if (wouldSendStoredKeyElsewhere(source, source.provider, apiBase === undefined ? source.apiBase : apiBase)) {
      // 別の接続先へは保存済みキーを引き継がない。要求のキーがあればそれを使う
      if (!body.api_key) return keyReentryRequired(c);
      apiKey = body.api_key;
    } else {
      // サブスク型はキーを使わないので、借り元に残っているキーは写さない
      apiKey = isSubscriptionProvider(source.provider) ? (body.api_key ?? "") : source.apiKey;
      if (apiBase === undefined) apiBase = source.apiBase ?? undefined;
    }
  }

  if (invalidCopilotCliPath(body.provider, apiBase)) return copilotCliPathInvalid(c);
  if (body.api_base != null && isInvalidApiBase(body.provider ?? "", apiBase ?? "", source?.apiBase)) {
    return invalidApiBase(c);
  }

  // サブスク型プロバイダは API キー不要（各 CLI のサブスク認証を使う）。
  const requiresApiKey = !isSubscriptionProvider(body.provider ?? "");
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
  const raw = await readBody(c);
  if (!raw) return invalidInput(c, "body");
  const wrong = invalidOptionalField(raw);
  if (wrong) return invalidInput(c, wrong);
  for (const field of ["model_name", "provider", "model_id"] as const) {
    if (raw[field] !== undefined && !isText(raw[field])) return invalidInput(c, field);
  }
  if (!isValidRate(raw.rate)) return invalidInput(c, "rate");
  if (raw.vision !== undefined && raw.vision !== null && typeof raw.vision !== "boolean") {
    return invalidInput(c, "vision");
  }
  const body = raw as {
    model_name?: string;
    provider?: string;
    model_id?: string;
    api_key?: string;
    api_base?: string | null;
    rate?: {
      input: number;
      output: number;
      cache_read?: number | null;
      cache_write?: number | null;
      currency?: "usd" | "jpy";
    } | null;
    /** true / false で決める。null で決めていない状態に戻す */
    vision?: boolean | null;
  };
  if (body.api_key !== undefined) {
    const key = normalizeApiKey(body.api_key);
    if (key === null) return c.json({ error: INVALID_API_KEY_INPUT_ERROR }, 400);
    body.api_key = key;
  }
  if (typeof body.api_base === "string") {
    body.api_base = trimApiBase(body.provider ?? getModel(id)?.provider ?? "", body.api_base);
  }

  // rate: null で明示的にクリア、未指定なら更新しない
  let rateUpdate: Parameters<typeof updateModel>[1]["rate"] | undefined = undefined;
  if (body.rate === null) {
    rateUpdate = undefined; // updateModel 側で「触らない」になる扱い
  } else if (body.rate) {
    rateUpdate = {
      input: body.rate.input,
      output: body.rate.output,
      cacheRead: body.rate.cache_read ?? undefined,
      cacheWrite: body.rate.cache_write ?? undefined,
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

  // 送り先（provider かオリジン）が変わるなら、保存済みキーは引き継げない（キーの再入力が要る）
  if (!body.api_key) {
    const current = getModel(id);
    if (
      current &&
      wouldSendStoredKeyElsewhere(
        current,
        body.provider || current.provider,
        body.api_base !== undefined ? body.api_base : current.apiBase,
      )
    ) {
      return keyReentryRequired(c);
    }
  }

  // 画面は編集のたびに保存済みの値を送り直す。今の決まりに合わない古い値でも、
  // 変えていなければ名前や単価の編集を止めない
  if (typeof body.api_base === "string") {
    const current = getModel(id);
    const provider = body.provider ?? current?.provider ?? "";
    const saved = provider === current?.provider ? current?.apiBase : undefined;
    if (isInvalidApiBase(provider, body.api_base, saved)) return invalidApiBase(c);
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
  const raw = await readBody(c);
  if (!raw) return invalidInput(c, "body");
  const wrong = invalidOptionalField(raw);
  if (wrong) return invalidInput(c, wrong);
  if (raw.provider !== undefined && typeof raw.provider !== "string") return invalidInput(c, "provider");
  const body = raw as {
    provider?: string;
    api_key?: string;
    api_base?: string | null;
    source_model_id?: string;
  };
  if (body.api_key !== undefined) {
    const key = normalizeApiKey(body.api_key);
    if (key === null) return c.json({ error: INVALID_API_KEY_INPUT_ERROR }, 400);
    body.api_key = key;
  }
  if (typeof body.api_base === "string") {
    const source = body.source_model_id ? getModel(body.source_model_id) : undefined;
    body.api_base = trimApiBase(source?.provider ?? body.provider ?? "", body.api_base);
  }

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
    if (wouldSendStoredKeyElsewhere(source, source.provider, apiBaseUrl === undefined ? source.apiBase : apiBaseUrl)) {
      // 別の接続先へは保存済みキーを送らない。要求のキーがあればそれを使う
      if (!body.api_key) return keyReentryRequired(c);
      apiKey = body.api_key;
    } else {
      apiKey = isSubscriptionProvider(source.provider) ? (body.api_key ?? "") : source.apiKey;
      if (apiBaseUrl === undefined) apiBaseUrl = source.apiBase ?? undefined;
    }
  }

  if (invalidCopilotCliPath(provider, apiBaseUrl)) return copilotCliPathInvalid(c);

  const saved = body.source_model_id ? getModel(body.source_model_id)?.apiBase : undefined;
  if (body.api_base != null && isInvalidApiBase(provider, body.api_base, saved)) return invalidApiBase(c);

  // copilot-subscription は API キーを持たない（CLI の listModels で取得する）
  if (!provider || (!apiKey && !isSubscriptionProvider(provider))) {
    return c.json({ error: "provider and api_key are required" }, 400);
  }

  try {
    const models = await fetchAvailableModels(provider, apiKey, apiBaseUrl ?? undefined);
    return c.json({ models });
  } catch (err) {
    // fetchAvailableModels 由来の CodedError（INVALID_API_KEY 等）は code を JSON に通す
    const failure = errorBody(err);
    // 接続先の応答や fetch の例外が、送ったキーをそのまま返すことがある
    return c.json({ ...failure, error: redactKey(failure.error, apiKey) }, 502);
  }
});

export default app;
