// サブスク型の接続先（GitHub Copilot の CLI・Sign in with ChatGPT）を動かす部品の、Node.js の実装。
//
// 中核（services/llm.ts・services/agent-loop.ts・routes/models.ts）からは土台の口（host.subscriptions）を
// 通して呼ばれる。ここは host/node.ts だけが読み込む。
//
// 重い部品（@github/copilot-sdk、サインインの受け口）は、使うときに初めて読み込む（動的 import）。
// 返す関数は、呼ばれた時点でモジュールの中身を読む（テストがモジュールの関数を差し替えられるように）。

import type { HostSubscriptions } from "../host/types.js";
import { copilotCliPathProblem, resolveCopilotBinaryPath } from "./cli-binary-resolver.js";

export const nodeSubscriptions: HostSubscriptions = {
  copilotCliPathProblem: (path) => copilotCliPathProblem(path),
  async loadCopilot() {
    const copilot = await import("./copilot-subscription.js");
    return {
      resolveBinaryPath: (configured) => resolveCopilotBinaryPath(configured),
      createModel: (settings) => copilot.createCopilotModel(settings),
      listModels: (cliPath) => copilot.listCopilotModels(cliPath),
      runWithTools: (params) => copilot.runCopilotWithTools(params),
    };
  },
  async chatGptPlanAccessToken() {
    // サインインの受け口（node:http）とトークンの置き場（ファイル）を持つ管理役。使うときに初めて読み込む
    const { chatgptPlanManager } = await import("./chatgpt-plan/manager.js");
    return chatgptPlanManager.getAccessToken();
  },
};
