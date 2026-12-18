// 「中核」の入口。iPad 向けのビルドは src/in-process/start.ts から読み込む。デスクトップ版・Web 版からは読み込まない。
//
// サーバーのうち、Node.js のプロセスが無い場所（WebView の中など）でも動かしたい
// ルートを並べる。scripts/check-core-bundle.mjs がここをブラウザ向けに束ね、
//   1. Node.js に頼っている箇所を一覧にして、baseline と比べる
//   2. 束ねたものを Node.js のグローバル（process・Buffer・require）が無い箱で読み込み、
//      createCoreApp() の口をいくつか呼んで、実際に動くことを確かめる
//
// 入れていないもの（Node.js のプロセスが前提、または隔離の設計が別に要る）:
//   storage / clip / assistant-connect / conversations / mcp-app-panel-origin /
//   mcp-local-runtimes（npx / uvx を探す口と uv の取得） /
//   models-subscriptions（Copilot の CLI・ChatGPT のサインインの取得・ログイン・状態） / mcp-app-sandbox /
//   python-runtime-api / python-runtime-files / python-sandbox
//
// app.ts にルートを足したら、中核に入れるかどうかを決めてここにも反映する。
// 付ける場所（/api/…）は app.ts と同じにしてある。app.ts の関所（合言葉・Origin）は入れていない
// （端末ごとの入口が別に持つ）。
import { Hono } from "hono";
import health from "../../src/server/routes/health.js";
import models from "../../src/server/routes/models.js";
import profiles from "../../src/server/routes/profiles.js";
import agent from "../../src/server/routes/agent.js";
import tools from "../../src/server/routes/tools.js";
import wiki from "../../src/server/routes/wiki.js";
import prov from "../../src/server/routes/prov.js";
import translate from "../../src/server/routes/translate.js";
import meeting from "../../src/server/routes/meeting.js";
import paperNotes from "../../src/server/routes/paper-notes.js";
import memoConnections from "../../src/server/routes/memo-connections.js";
import mcp from "../../src/server/routes/mcp.js";
import mcpApps from "../../src/server/routes/mcp-apps.js";
import worldGrounding from "../../src/server/routes/world-grounding.js";
import embeddings from "../../src/server/routes/embeddings.js";
import url from "../../src/server/routes/url.js";
import usage from "../../src/server/routes/usage.js";
import seal from "../../src/server/routes/seal.js";

export function createCoreApp(): Hono {
  const app = new Hono();
  app.route("/api/health", health);
  app.route("/api/models", models);
  app.route("/api/profiles", profiles);
  app.route("/api/agent", agent);
  app.route("/api/tools", tools);
  app.route("/api/wiki", wiki);
  app.route("/api/prov", prov);
  app.route("/api/translate", translate);
  app.route("/api/meeting", meeting);
  app.route("/api/paper-notes", paperNotes);
  app.route("/api/memo-connections", memoConnections);
  app.route("/api/mcp", mcp);
  app.route("/api/mcp-apps", mcpApps);
  app.route("/api/world-grounding", worldGrounding);
  app.route("/api/embeddings", embeddings);
  app.route("/api/url", url);
  app.route("/api/usage", usage);
  app.route("/api/seal", seal);
  return app;
}
