// 機能ロードマップ（manual/roadmap.md・manual/ja/roadmap.md）を読む部品。
// ページの早見・歩みのグラフ（roadmap.data.ts）、サイドバー（config.mts）、
// 検査（check-manual.mjs）が同じ読み方をするように、ここに 1 つだけ置く。
//
// ページの形: 新しい月が上。月（h2）› 要約 1 行 › 目玉の表 › 畳んだ残り（::: details）。

/** 分野の並び順と名前。行の分野はリンク先のページで決まる */
export const AREAS = [
  { id: 'write', en: 'Writing', ja: '書く', pages: ['notes-and-editor', 'lab-notebook', 'shortcuts'] },
  { id: 'collect', en: 'Collecting', ja: '集める', pages: ['materials-and-citations', 'mobile', 'web-clip', 'voice-notes', 'instruments'] },
  { id: 'trace', en: 'Provenance', ja: '来歴', pages: ['labels-and-provenance'] },
  { id: 'ask', en: 'AI and search', ja: 'AI と検索', pages: ['ai-chat-and-ask', 'ai-setup', 'ai-usage-limits', 'how-search-works'] },
  { id: 'know', en: 'Knowledge', ja: 'ナレッジ', pages: ['knowledge-layer', 'ai-grounding'] },
  { id: 'share', en: 'Sharing and connecting', ja: '共有・連携', pages: ['storage-and-sync', 'mcp-server'] },
  { id: 'app', en: 'The app', ja: 'アプリ全体', pages: ['desktop-app', 'settings', 'security', 'getting-started'] },
]

/** HTML コメント（chip や area の指定）を外す。閉じていなければ、そこから後ろを落とす */
function withoutComments(text) {
  let out = ''
  let from = 0
  for (;;) {
    const open = text.indexOf('<!--', from)
    if (open < 0) return out + text.slice(from)
    out += text.slice(from, open)
    const close = text.indexOf('-->', open + 4)
    if (close < 0) return out
    from = close + 3
  }
}

/** Markdown のリンク・太字・コードの記号と HTML コメントを外して文字だけにする */
export function plain(text) {
  return withoutComments(text)
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\*\*|`|\*/g, '')
    .trim()
}

/**
 * 札の名前を節目のセルから決める。
 * 1. `<!--chip: 名前-->` があればそれ（自動の名前が長い・伝わらない行だけに書く）
 * 2. セルがリンクで始まればそのリンクの文字、太字で始まればその太字
 * 3. どちらでもなければ、最初の区切り（ — ・。・: ・. ）までの文
 */
function chipLabel(cell) {
  const explicit = cell.match(/<!--\s*chip:\s*(.+?)\s*-->/)
  if (explicit) return explicit[1]
  const c = cell.trim()
  const link = c.match(/^\[([^\]]+)\]\(/)
  if (link) return plain(link[1])
  const bold = c.match(/^\*\*([^*]+)\*\*/)
  if (bold) return plain(bold[1])
  return plain(c.split(/ — |。|: |\. /)[0])
}

/** 行の分野。`<!--area: id-->` があればそれ、なければ最初のリンク先のページから。決まらなければ null */
function areaOf(cell) {
  const explicit = cell.match(/<!--\s*area:\s*([\w-]+)\s*-->/)
  if (explicit) return AREAS.some((a) => a.id === explicit[1]) ? explicit[1] : null
  const page = cell.match(/\]\(\/(?:ja\/)?([\w-]+)/)?.[1]
  return AREAS.find((a) => a.pages.includes(page))?.id ?? null
}

/** 題（先頭のリンク）を除いた説明の文字数 */
function descriptionLength(cell) {
  return plain(cell.trim().replace(/^\[[^\]]+\]\([^)]*\)/, '')).length
}

export function parseRoadmap(text) {
  const months = [] // { key, id, title, line, summary, hasFold, count }
  const items = []
  let month = null
  let folded = false

  text.split('\n').forEach((line, i) => {
    if (/^##\s/.test(line)) {
      folded = false
      month = null
      const h2 = line.match(/^##\s+(.+?)\s*\{#(m-(\d{4}-\d{2}))\}\s*$/)
      if (h2) {
        month = { key: h2[3], id: h2[2], title: h2[1], line: i + 1, summary: '', hasFold: false, count: 0 }
        months.push(month)
      }
      return
    }
    if (/^:::\s*details\b/.test(line)) {
      folded = true
      if (month) month.hasFold = true
      return
    }
    if (/^:::\s*$/.test(line)) {
      folded = false
      return
    }
    const row = line.match(/^\|\s*\*\*(v\d+\.\d+\.\d+)\*\*\s*\|\s*(\d{4}-\d{2}-\d{2})\s*\|(.*)\|\s*$/)
    if (row) {
      if (month) month.count += 1
      items.push({
        version: row[1],
        date: row[2],
        label: chipLabel(row[3]),
        area: areaOf(row[3]),
        length: descriptionLength(row[3]),
        // 目玉 = 畳んだ残り（::: details）の外の行
        top: !folded,
        monthKey: month?.key ?? null,
        monthId: month?.id ?? '',
        line: i + 1,
      })
      return
    }
    // 見出しの直後の段落 1 行が、その月の要約
    const prose = line.replace(/<a id="[\w-]+"><\/a>/g, '').trim()
    if (month && !month.summary && month.count === 0 && prose && !/^(\||!\[|<!--|:::)/.test(prose)) {
      month.summary = plain(prose)
    }
  })
  return { months, items }
}
