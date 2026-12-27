// 素材の「版」: revisionOf（前の版の fileId）でつながった素材を 1 つのまとまりにする純関数。
//
// つながりを書くのは 2 か所:
//   - 「アプリで開く」で外のアプリが編集したコピーを、新しい素材として取り込んだとき（opened-copy-sync.ts）
//   - MCP の add_material が revisionOf を付けて置いた素材を、索引の組み直しが拾ったとき（media-index.ts）
//
// 見せ方の決まり:
//   - 一覧には、まとまりの中でいちばん新しい版だけを出す。古い版は消さず、印も付けない
//     （アーカイブは「もう要らない」という本人の判断。古い版は「前の姿」なので別に扱う）
//   - 古い版は、素材の詳細の「版」から開ける。ノートが指している版は勝手には替えない
//
// まとまりは revisionOf をたどった連結成分。同じ前の版から 2 つ作った（枝分かれ）ときも 1 つにまとめる。
// アーカイブした版はつながりの途中にあっても橋として数えるが、見える版には入れない
// （v1 ← v2（アーカイブ）← v3 でも、v1 と v3 は同じまとまり）。

import type { MediaIndexEntry } from "./media-index";

/** つながりをたどるのに要る欄だけ */
export type VersionLink = Pick<MediaIndexEntry, "fileId" | "revisionOf">;

/** まとめるのに要る欄だけ */
export type VersionLike = Pick<MediaIndexEntry, "fileId" | "uploadedAt" | "revisionOf" | "archivedAt"> & {
  /** 素材の種類。あれば、畳むのは同じ種類のより新しい版があるときだけにする */
  type?: string;
};

export type VersionGroups<M extends VersionLike> = {
  /**
   * fileId → その素材が属するまとまりの見える版（新しい順。先頭が最新）。
   * 見える版が 2 つ以上あるまとまりの素材だけが載る（版の無い素材は載らない）
   */
  versionsOf: Map<string, M[]>;
  /**
   * 一覧から畳む素材の fileId。まとまりの中で、同じ種類のより新しい見える版がある素材。
   * 種類ごとの一覧（画像・ドキュメントなど）で見るので、種類が違う版（PNG の次に PDF）は
   * それぞれの一覧に 1 つずつ残す（畳むと、古い種類の一覧からそのまとまりが丸ごと消える）
   */
  olderIds: Set<string>;
};

// 一覧・件数・小窓・詳細が同じ索引で何度も呼ぶので、索引の配列ごとに結果を覚える
// （索引は更新のたびに新しい配列になる。配列を書き換える呼び出し側は無い）
const groupsCache = new WeakMap<object, VersionGroups<VersionLike>>();
const linkedCache = new WeakMap<object, ReadonlyMap<string, readonly VersionLink[]>>();

function timeOf(iso: string): number {
  const t = new Date(iso).getTime();
  return Number.isNaN(t) ? 0 : t;
}

/**
 * revisionOf でつながった素材をまとまりにする。
 * 索引は他人の端末・共有フォルダからも来るので、自分自身を指す・輪になっている・
 * 無い素材を指す revisionOf でも止まらず、その分のつながりを無視するだけにする
 */
export function buildVersionGroups<M extends VersionLike>(media: readonly M[]): VersionGroups<M> {
  const cached = groupsCache.get(media);
  if (cached) return cached as unknown as VersionGroups<M>;
  const built = computeVersionGroups(media);
  groupsCache.set(media, built as unknown as VersionGroups<VersionLike>);
  return built;
}

/**
 * fileId → つながっている版すべて（自分を含む。順は決めていない）。つながりの無い素材は載らない。
 * 一覧に見せる版（buildVersionGroups）と違い、アーカイブ・ゴミ箱の版も入る。
 * 「参照しない」を、一覧に出ない版にも同じように効かせるために使う（source-trust/trust-resolve.ts）
 */
export function linkedVersionsOf<M extends VersionLink>(media: readonly M[]): ReadonlyMap<string, readonly M[]> {
  const cached = linkedCache.get(media);
  if (cached) return cached as ReadonlyMap<string, readonly M[]>;
  const linked = new Map<string, readonly M[]>();
  for (const group of connectVersions(media).groups) {
    for (const m of group) linked.set(m.fileId, group);
  }
  linkedCache.set(media, linked);
  return linked;
}

/** revisionOf をたどった連結成分（2 つ以上つながったものだけ）。アーカイブ・ゴミ箱の版も入る */
function connectVersions<M extends VersionLink>(media: readonly M[]): { byId: Map<string, M>; groups: M[][] } {
  const byId = new Map<string, M>();
  for (const m of media) byId.set(m.fileId, m);

  // union-find
  const parent = new Map<string, string>();
  const find = (id: string): string => {
    let root = id;
    while (parent.get(root) !== undefined && parent.get(root) !== root) root = parent.get(root)!;
    // 経路圧縮
    let cur = id;
    while (cur !== root) {
      const next = parent.get(cur)!;
      parent.set(cur, root);
      cur = next;
    }
    return root;
  };
  for (const m of media) {
    const prev = m.revisionOf;
    if (typeof prev !== "string" || prev === m.fileId || !byId.has(prev)) continue;
    if (!parent.has(m.fileId)) parent.set(m.fileId, m.fileId);
    if (!parent.has(prev)) parent.set(prev, prev);
    const a = find(m.fileId);
    const b = find(prev);
    if (a !== b) parent.set(a, b);
  }
  const members = new Map<string, M[]>();
  for (const id of parent.keys()) {
    const m = byId.get(id)!;
    const root = find(id);
    const list = members.get(root);
    if (list) list.push(m);
    else members.set(root, [m]);
  }
  return { byId, groups: [...members.values()] };
}

function computeVersionGroups<M extends VersionLike>(media: readonly M[]): VersionGroups<M> {
  const { byId, groups } = connectVersions(media);
  const versionsOf = new Map<string, M[]>();
  const olderIds = new Set<string>();
  if (groups.length === 0) return { versionsOf, olderIds };

  // 前の版をたどった段数（同じ時刻の版の並びを決めるのに使う）。
  // 求めた段数は覚えて使い回す（長い連なりでも素材 1 つにつき 1 回しかたどらない）。
  // 輪は、たどっている途中の素材に戻った所で打ち切る
  const depths = new Map<string, number>();
  const depthOf = (start: M): number => {
    const path: M[] = [];
    const onPath = new Set<string>();
    let cur: M | undefined = start;
    let base = 0;
    while (cur) {
      const known = depths.get(cur.fileId);
      if (known !== undefined) {
        base = known + 1;
        break;
      }
      if (onPath.has(cur.fileId)) break;
      onPath.add(cur.fileId);
      path.push(cur);
      const prevId: string | undefined = cur.revisionOf;
      cur = typeof prevId === "string" && prevId !== cur.fileId ? byId.get(prevId) : undefined;
    }
    for (let i = path.length - 1; i >= 0; i--) depths.set(path[i].fileId, base + (path.length - 1 - i));
    return depths.get(start.fileId)!;
  };

  for (const group of groups) {
    const list = group.filter((m) => !m.archivedAt);
    if (list.length < 2) continue;
    const depth = new Map(list.map((m) => [m.fileId, depthOf(m)]));
    list.sort(
      (a, b) =>
        timeOf(b.uploadedAt) - timeOf(a.uploadedAt)
        || depth.get(b.fileId)! - depth.get(a.fileId)!
        || a.fileId.localeCompare(b.fileId),
    );
    const typesSeen = new Set<string>();
    for (const m of list) {
      versionsOf.set(m.fileId, list);
      const type = m.type ?? "";
      if (typesSeen.has(type)) olderIds.add(m.fileId);
      else typesSeen.add(type);
    }
  }
  return { versionsOf, olderIds };
}

/**
 * fileId の素材に、同じ種類のより新しい版があれば、その中でいちばん新しい見える版を返す。
 * 無ければ（最新・版の無い素材・アーカイブ済み）null
 */
export function newerVersionOf<M extends VersionLike>(media: readonly M[], fileId: string): M | null {
  const { versionsOf, olderIds } = buildVersionGroups(media);
  if (!olderIds.has(fileId)) return null;
  const list = versionsOf.get(fileId);
  const self = list?.find((m) => m.fileId === fileId);
  if (!list || !self) return null;
  // list は新しい順なので、同じ種類の先頭がいちばん新しい
  return list.find((m) => (m.type ?? "") === (self.type ?? "")) ?? null;
}

/**
 * 外から来た「前の版」の指定を、索引に入れてよい形に確かめる。
 * 自分自身・索引に無い素材を指すものは捨てる（undefined）
 */
export function acceptRevisionOf(
  fileId: string,
  revisionOf: unknown,
  known: (fileId: string) => boolean,
): string | undefined {
  if (typeof revisionOf !== "string" || revisionOf.length === 0 || revisionOf.length > 255) return undefined;
  if (revisionOf === fileId || !known(revisionOf)) return undefined;
  return revisionOf;
}
