/** 「参照しない」の素材なので、AI に送らなかった（失敗ではない） */
export class AiReadExcludedError extends Error {
  constructor() {
    super("Material is set to Don't reference");
    this.name = "AiReadExcludedError";
  }
}

/** 綴じた PDF の読みが、素材に残せる長さを超えた */
export class AiReadFullError extends Error {
  constructor() {
    super("Reading is too long to keep");
    this.name = "AiReadFullError";
  }
}
