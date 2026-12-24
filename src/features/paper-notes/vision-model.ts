// 紙の書き込みを読むモデルを選ぶ。
//
// 使うのは「翻訳・手順・計画のモデル」（未設定なら基本のモデル、getPreciseModelName と同じ）。
// そのモデルが画像を読めないときは止めずに、設定 → AI で選んであるモデルのうち画像を読めるものへ回す
// （順は 翻訳・手順・計画 → ナレッジ化 → 基本。コードの中では「段」と呼んでいる）。選んでいないモデルへは
// 回さない（手元のモデルを選んだ人の写真が、選んでいないクラウドのモデルへ送られないように）。
// どれも読めなければ元のモデルのまま送り、サーバーの MODEL_NO_VISION で、モデル名を添えた案内を出す。
// 回したときは、どのモデルで読んだかを確かめる画面に出す（fellBackFrom）。

import { modelAcceptsImages, type VisionModelInfo } from "../../lib/model-vision";
import { isTauri } from "../../lib/platform";
import {
  getLLMModels,
  getPreciseModelName,
  getSelectedModel,
  getStandardModelName,
  type LLMModelConfig,
} from "../settings/store";
import { fetchModels } from "../ai-assistant/api";

export type VisionCandidate = { name: string } & VisionModelInfo;

export type VisionPick<T> = {
  /** 送るモデル。null は登録が無い（サーバーの既定に任せる） */
  model: T | null;
  /** 選ばれていたモデルが画像を読めず、別のモデルへ回したときの元の名前 */
  fellBackFrom: string | null;
  /** 段（高度 → 標準 → 軽い）に割り当てたモデルの名前（重複なし・一覧にあるものだけ）。読めないときの案内に使う */
  tierModels: string[];
};

/**
 * 段の名前（高度 → 標準 → 軽い）と登録の一覧から、画像を読めるモデルを選ぶ（純粋な関数）。
 * - 段の名前は空・重複を除いて使う。先頭が「この機能に選ばれているモデル」
 * - 選ばれているモデルの名前が一覧に無い（改名・削除後の古い名前）ときは回さない。
 *   別のモデルへ黙って回さない方針（#464）に合わせ、そのまま送ってサーバーに断らせる
 */
export function pickVisionModel<T extends VisionCandidate>(list: T[], tierNames: string[]): VisionPick<T> {
  const names = [...new Set(tierNames.filter((n) => n))];
  if (list.length === 0) return { model: null, fellBackFrom: null, tierModels: [] };
  const first = names.length > 0 ? list.find((m) => m.name === names[0]) : list[0];
  if (!first) return { model: null, fellBackFrom: null, tierModels: [] };
  const byTier = [first, ...names.map((n) => list.find((m) => m.name === n)).filter((m): m is T => !!m)];
  const tier = [...new Set(byTier)];
  const tierModels = tier.map((m) => m.name);
  if (modelAcceptsImages(first)) return { model: first, fellBackFrom: null, tierModels };
  // 段に割り当てたモデルだけを見る（ほかの登録モデルへは回さない）
  const alt = tier.find((m) => m !== first && modelAcceptsImages(m));
  return alt ? { model: alt, fellBackFrom: first.name, tierModels } : { model: first, fellBackFrom: null, tierModels };
}

/**
 * 段の名前。軽い（既定）は設定の名前、未設定なら一覧の先頭（serverDefault はデスクトップ版の既定名）。
 * preferred は、この用途に利用者が選んだモデル（素材の画像を AI で読むときの設定）。あれば先頭に置く
 */
function tierNames(serverDefault?: string, preferred = ""): string[] {
  return [preferred, getPreciseModelName(), getStandardModelName(), getSelectedModel() || serverDefault || ""].filter(
    (n, i) => i > 0 || n,
  );
}

export type PaperModelChoice = {
  /** body.model に入れる名前。空はサーバーの既定 */
  name: string;
  /** Web 版でヘッダーに載せるモデル（デスクトップ版は undefined） */
  config?: LLMModelConfig;
  fellBackFrom: string | null;
  /** 段に割り当てたモデルの名前（読めないときの案内用）。分からないときは空 */
  tierModels: string[];
};

/**
 * 紙の書き込みを読むモデルを決める（Web 版はブラウザの一覧、デスクトップ版は /models）。
 * chosen は利用者がこの用途に選んだモデルの名前（空なら高度な処理のモデルから）
 */
export async function choosePaperNotesModel(chosen = ""): Promise<PaperModelChoice> {
  if (!isTauri()) {
    const list = getLLMModels();
    const names = tierNames(list[0]?.name, chosen);
    // 選ばれている名前が一覧に無いとき、今までどおり名前だけ送る（ヘッダーなし → 未登録の案内）
    if (names[0] && !list.some((m) => m.name === names[0])) return { name: names[0], fellBackFrom: null, tierModels: [] };
    const pick = pickVisionModel(list, names);
    return pick.model
      ? { name: pick.model.name, config: pick.model, fellBackFrom: pick.fellBackFrom, tierModels: pick.tierModels }
      : { name: "", fellBackFrom: null, tierModels: [] };
  }
  const preferred = chosen || getPreciseModelName();
  try {
    const { models, default: defaultName } = await fetchModels();
    const list: VisionCandidate[] = models.map((m) => ({
      name: m.name,
      provider: m.provider,
      modelId: m.model_id,
      apiBase: m.api_base || undefined,
      vision: m.vision,
    }));
    const names = tierNames(defaultName, chosen);
    if (names[0] && !list.some((m) => m.name === names[0])) return { name: names[0], fellBackFrom: null, tierModels: [] };
    const pick = pickVisionModel(list, names);
    return { name: pick.model?.name ?? preferred, fellBackFrom: pick.fellBackFrom, tierModels: pick.tierModels };
  } catch {
    // 一覧が取れないときは、選ばれているモデルのまま送る（サーバーが判定する）
    return { name: preferred, fellBackFrom: null, tierModels: [] };
  }
}
