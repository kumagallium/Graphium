/** 「参照しない」の素材なので、AI に送らなかった（失敗ではない） */
export class AiReadExcludedError extends Error {
  constructor() {
    super("Material is set to Don't reference");
    this.name = "AiReadExcludedError";
  }
}
