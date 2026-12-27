// 来歴の生成で使う、ノードと関係の一覧
//
// 生成は「@id で探す」「端点を付け替える」「重なりを片付ける」を、リンクや印の数だけ繰り返す。
// そのたびに一覧を頭から読むと、大きなノートで時間が件数の 2 乗になるので、引くための表を
// 足すときに作っておく。並び（足した順）と選び方（先に足したものが勝つ）は、頭から読むのと同じ。

/** @id で引けるノードの一覧 */
export class NodeList<N extends { "@id": string }> {
  private items: N[] = [];
  private byId = new Map<string, N>();
  /** 外した @id。次に全体を読むときに、まとめて items から除く */
  private removed = new Set<string>();
  private sorted: N[] | null = null;

  push(node: N): void {
    const id = node["@id"];
    // 外した @id をもう一度足すときは、先に古いほうを除く
    if (this.removed.has(id)) this.toArray();
    this.items.push(node);
    this.sorted = null;
    if (!this.byId.has(id)) this.byId.set(id, node);
  }

  has(id: string): boolean {
    return this.byId.has(id);
  }

  get(id: string): N | undefined {
    return this.byId.get(id);
  }

  /** ids のノードを全部外す（同じ @id が 2 つあれば、どちらも） */
  remove(ids: Iterable<string>): void {
    for (const id of ids) if (this.byId.delete(id)) this.removed.add(id);
    this.sorted = null;
  }

  /** @id が id そのものか、`id_` で始まるノード（表は行ごとのノードに分かれている）。並びは決めない */
  family(id: string): N[] {
    const all = (this.sorted ??= [...this.toArray()].sort((a, b) => (a["@id"] < b["@id"] ? -1 : a["@id"] > b["@id"] ? 1 : 0)));
    const from = (key: string) => {
      let lo = 0;
      let hi = all.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (all[mid]["@id"] < key) lo = mid + 1;
        else hi = mid;
      }
      return lo;
    };
    const out: N[] = [];
    for (let i = from(id); i < all.length && all[i]["@id"] === id; i++) out.push(all[i]);
    for (let i = from(`${id}_`); i < all.length && all[i]["@id"].startsWith(`${id}_`); i++) out.push(all[i]);
    return out;
  }

  /** いまのノードを、足した順に */
  toArray(): readonly N[] {
    if (this.removed.size > 0) {
      this.items = this.items.filter((n) => !this.removed.has(n["@id"]));
      this.removed.clear();
    }
    return this.items;
  }

  [Symbol.iterator](): Iterator<N> {
    return this.toArray()[Symbol.iterator]();
  }
}

type RelationLike = { "@type": string; from: string; to: string };
type Entry<R> = { rel: R; at: number; dropped: boolean };

/** 重なりの片付けで「同じ」とみなす鍵 */
export const relationKey = (r: RelationLike) => `${r["@type"]} ${r.from} ${r.to}`;
/** 種類・from・to がどれも同じときだけ同じになる鍵（区切りの字が @id に入っていても混ざらない） */
const exactKey = (r: RelationLike) => `${r["@type"]} ${r.from.length} ${r.from}${r.to}`;

/** 端点の付け替えと重なりの片付けができる、関係の一覧 */
export class RelationList<R extends RelationLike> {
  private entries: Entry<R>[] = [];
  /** 端点の @id → その端点を持つ関係。付け替わった関係は、両方の端点へ載せ直す */
  private byEnd = new Map<string, Entry<R>[]>();
  /** 端点の @id → byEnd のどこまで重なりを見たかと、残したもの */
  private checked = new Map<string, { next: number; byKey: Map<string, Entry<R>> }>();
  private exact: Set<string> | null = null;

  push(rel: R): void {
    const entry = { rel, at: this.entries.length, dropped: false };
    this.entries.push(entry);
    this.link(entry);
    this.exact?.add(exactKey(rel));
  }

  /** 同じ関係（種類・from・to）がまだ無いときだけ足す */
  pushUnique(rel: R): void {
    this.exact ??= new Set(this.toArray().map(exactKey));
    if (!this.exact.has(exactKey(rel))) this.push(rel);
  }

  /** from を端点に持つ関係を、全部 to へ付け替える */
  reroute(from: string, to: string): void {
    const entries = this.byEnd.get(from);
    if (from === to || !entries) return;
    this.byEnd.delete(from);
    this.checked.delete(from);
    this.exact = null;
    for (const entry of entries) {
      const { rel } = entry;
      if (rel.from !== from && rel.to !== from) continue;
      if (rel.from === from) rel.from = to;
      if (rel.to === from) rel.to = to;
      this.link(entry);
    }
  }

  /** id を端点に持つ関係のうち、同じもの（relationKey）は、先に足した 1 本だけを残す */
  dedupeAround(id: string): void {
    const entries = this.byEnd.get(id) ?? [];
    let state = this.checked.get(id);
    if (!state) this.checked.set(id, (state = { next: 0, byKey: new Map() }));
    // 前に見たあとで足された・付け替わったものだけを見る
    for (; state.next < entries.length; state.next++) {
      const entry = entries[state.next];
      if (entry.dropped) continue;
      const key = relationKey(entry.rel);
      const other = state.byKey.get(key);
      if (!other || other === entry || other.dropped || relationKey(other.rel) !== key) {
        state.byKey.set(key, entry);
        continue;
      }
      const [first, later] = other.at < entry.at ? [other, entry] : [entry, other];
      later.dropped = true;
      this.exact = null;
      state.byKey.set(key, first);
    }
  }

  /** いまの関係を、足した順に */
  toArray(): R[] {
    return this.entries.filter((e) => !e.dropped).map((e) => e.rel);
  }

  private link(entry: Entry<R>): void {
    const { from, to } = entry.rel;
    for (const id of from === to ? [from] : [from, to]) {
      const list = this.byEnd.get(id);
      if (list) list.push(entry);
      else this.byEnd.set(id, [entry]);
    }
  }
}
