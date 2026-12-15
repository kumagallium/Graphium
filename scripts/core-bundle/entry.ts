// 「中核」の入口（計測専用。アプリからは読み込まない）。
//
// サーバーのうち、Node.js のプロセスが無い場所（WebView の中など）でも動かしたい
// ルートを並べる。scripts/check-core-bundle.mjs がここをブラウザ向けに束ね、
// Node.js に頼っている箇所を一覧にする。
//
// 入れていないもの（Node.js のプロセスが前提、または隔離の設計が別に要る）:
//   storage / clip / assistant-connect / conversations / mcp-app-panel-origin /
//   mcp-local-runtimes（npx / uvx を探す口と uv の取得） /
//   models-subscriptions（Copilot の CLI・ChatGPT のサインインの取得・ログイン・状態） / mcp-app-sandbox / python-runtime-api / python-runtime-files / python-sandbox
//
// app.ts にルートを足したら、中核に入れるかどうかを決めてここにも反映する。
import "../../src/server/routes/health.js";
import "../../src/server/routes/models.js";
import "../../src/server/routes/profiles.js";
import "../../src/server/routes/agent.js";
import "../../src/server/routes/tools.js";
import "../../src/server/routes/wiki.js";
import "../../src/server/routes/prov.js";
import "../../src/server/routes/translate.js";
import "../../src/server/routes/meeting.js";
import "../../src/server/routes/paper-notes.js";
import "../../src/server/routes/memo-connections.js";
import "../../src/server/routes/mcp.js";
import "../../src/server/routes/mcp-apps.js";
import "../../src/server/routes/world-grounding.js";
import "../../src/server/routes/embeddings.js";
import "../../src/server/routes/url.js";
import "../../src/server/routes/usage.js";
import "../../src/server/routes/seal.js";
