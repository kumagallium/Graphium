/** 動画から取り出した写真の候補 1 枚 */
export type VideoPhoto = {
  id: string;
  /** 動画の中の時刻（秒） */
  time: number;
  /** 表示する URL（blob / data URL） */
  url: string;
  width: number;
  height: number;
  /** 素材に入れない */
  excluded?: boolean;
  /** 直前の候補と同じ場面かもしれない（ノートがずれたときなど） */
  similar?: boolean;
  /** 左右に分ける位置（0〜1）。無ければ真ん中 */
  gutter?: number;
  /** 自動で拾ったのではなく、利用者が足した */
  manual?: boolean;
};

/** 時計回りの向き。1 本の動画の全部の写真に効く */
export type PhotoRotation = 0 | 90 | 180 | 270;
