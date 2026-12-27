// `canvas` / `@napi-rs/canvas` の差し替え。同梱していないネイティブ依存なので、
// 読み込み時に「モジュールが無い」と同じエラーを投げる（使う側の try/catch の代替に落ちる）。
"use strict";

const error = new Error("Cannot find module 'canvas' (not bundled with Graphium)");
error.code = "MODULE_NOT_FOUND";
throw error;
