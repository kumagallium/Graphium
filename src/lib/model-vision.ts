// モデルが画像を読めるかの判定。
//
// チャットに貼った画像・紙の書き込みの写真など、画像を AI に見せる機能で使う。
// クライアント（送る前に OCR へ切り替える・読めるモデルへ回す）とサーバー（読めないモデルに
// 画像が届いたら断る・文字の注記に置き換える）の両方で同じ規則を使う。
//
// 1. 利用者がモデルの設定で「画像を読める」を決めていれば、その値（vision）を最優先する
// 2. 決めていなければ名前から推し量る。「確実に読めるもの」だけ true にする控えめな規則:
//   - Anthropic / Google / Copilot: 現行のチャット向けモデルはすべて画像を読める
//   - OpenAI（公式）: 画像を読めない古い系列だけ外す
//   - OpenAI 互換・自前の API Base: モデル名に画像対応の系列名があるときだけ
//     （gpt-oss・Llama 3 など文字だけのモデルが多く、送ると 400 になるか黙って無視される）
// 外れたモデルでも会話は止めない。呼び出し側が端末内 OCR の文字で代わりに渡す。

export type VisionModelInfo = {
  provider: string;
  modelId: string;
  apiBase?: string | null;
  /** 利用者が決めた「画像を読める」。未設定（undefined / null）は名前から推し量る */
  vision?: boolean | null;
};

/** OpenAI 公式で画像を読めない系列 */
const OPENAI_TEXT_ONLY_RE = /^(gpt-3\.5|gpt-4(-0314|-0613|-32k.*)?$|o1-mini|o1-preview|o3-mini|gpt-oss)/i;

/**
 * OpenAI 互換のモデル名で、画像を読めると分かっている系列。
 * 末尾の 4 つは名前に画像対応の印が無いが、2026-12-23 に手書き風の画像を読めることを確かめたモデル
 * （manual/evaluations/hosted-models-by-name.md）。確かめていない同系列へは広げない
 */
const COMPATIBLE_VISION_RE =
  /(vision|[-_.]vl([-_.:]|$)|llava|pixtral|gemma-?[34]|qwen[\d.]*-?vl|internvl|minicpm-v|moondream|llama-?4|gpt-4o|gpt-4\.1|gpt-5|claude|gemini|kimi-k2\.7-code|qwen3\.6[-:]35b|glm-5\.3-flash|deepseek-v4\.1-flash)/i;

/** 名前（プロバイダーとモデル ID）だけから推し量った値。設定画面の初期値にも使う */
export function inferModelAcceptsImages(model: VisionModelInfo | null | undefined): boolean {
  if (!model) return false;
  const id = model.modelId ?? "";
  switch (model.provider) {
    case "anthropic":
    case "google":
    case "copilot-subscription":
      return true;
    case "chatgpt-plan":
      // Responses API はインライン画像を受け取れる（Files API は使えないが、チャットの画像は
      // data URL で渡る）。モデルは公式 OpenAI なので openai（apiBase なし）と同じ扱い
      return !OPENAI_TEXT_ONLY_RE.test(id);
    case "openai":
      // apiBase 付きは中身が OpenAI とは限らない（互換サーバー）ので名前で見る
      if (model.apiBase) return COMPATIBLE_VISION_RE.test(id);
      return !OPENAI_TEXT_ONLY_RE.test(id);
    case "openai-compatible":
      return COMPATIBLE_VISION_RE.test(id);
    default:
      return false;
  }
}

/** 画像を読めるか。利用者が決めた値があればそれ、無ければ名前から推し量った値 */
export function modelAcceptsImages(model: VisionModelInfo | null | undefined): boolean {
  if (!model) return false;
  if (typeof model.vision === "boolean") return model.vision;
  return inferModelAcceptsImages(model);
}

/**
 * 保存する「画像を読める」の値。推し量った値と同じなら undefined（保存しない）。
 * 決めていない既存のモデルは、あとで名前の規則が良くなったときにその恩恵を受けられるようにする
 */
export function visionToStore(model: VisionModelInfo, chosen: boolean): boolean | undefined {
  return chosen === inferModelAcceptsImages(model) ? undefined : chosen;
}
