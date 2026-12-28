// 検証の記録の表: 判定の印（◎ ○ △ ×）で始まるマスに色のクラスを付ける。
// - 対象は evaluations/ のページだけ（ほかのページの ○ は「できる」の意味で、判定ではない）
// - 「3 / 3」のような件数は、ページによって意味が違うので自動では塗らない。
//   表の直前に <!-- eval-counts --> と書いた表だけ、全部＝good・一部＝partial・0 件＝poor で塗る
// - 数字だけのマス（「.94」「1.00」）も、合格線の無い測定では自動では塗らない。
//   表の直前に <!-- eval-scores --> と書いた表だけ、点の帯で塗る（.90 以上＝good・.80 以上＝ok・.60 以上＝partial・それ未満＝poor）。
//   帯は合否ではない。ページの側で、表の近くに帯の意味を書くこと
// - 色だけに頼らない: 印と数字はそのまま残す
import type { MarkdownRenderer } from 'vitepress'

const VERDICT: Record<string, string> = { '◎': 'good', '○': 'ok', '△': 'partial', '×': 'poor' }

export function verdictClass(text: string): string | null {
  const m = /^([◎○△×])(?:\s|$)/.exec(text.trim())
  return m ? `eval-${VERDICT[m[1]]}` : null
}

export function countClass(text: string): string | null {
  const m = /^(\d+)\s*\/\s*(\d+)$/.exec(text.trim())
  if (!m) return null
  const ok = Number(m[1]), n = Number(m[2])
  if (n === 0 || ok > n) return null
  return ok === n ? 'eval-good' : ok === 0 ? 'eval-poor' : 'eval-partial'
}

export function scoreClass(text: string): string | null {
  const m = /^(1\.00|0?\.\d\d)$/.exec(text.trim())
  if (!m) return null
  const v = Number(m[1])
  return v >= 0.9 ? 'eval-good' : v >= 0.8 ? 'eval-ok' : v >= 0.6 ? 'eval-partial' : 'eval-poor'
}

export function verdictCells(md: MarkdownRenderer): void {
  md.core.ruler.push('eval-verdict-cells', (state) => {
    const path: string = state.env?.relativePath ?? ''
    if (!/(^|\/)evaluations\//.test(path)) return
    const tokens = state.tokens
    let counts = false
    let scores = false
    let table = false
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i]
      if (t.type === 'html_block') {
        if (/<!--\s*eval-counts\s*-->/.test(t.content)) counts = true
        if (/<!--\s*eval-scores\s*-->/.test(t.content)) scores = true
      } else if (t.type === 'table_open') {
        table = true
      } else if (t.type === 'table_close') {
        table = false
        counts = false
        scores = false
      } else if (t.type === 'td_open' && table && tokens[i + 1]?.type === 'inline') {
        const text = tokens[i + 1].content
        const cls = verdictClass(text) ?? (counts ? countClass(text) : null) ?? (scores ? scoreClass(text) : null)
        if (cls) t.attrJoin('class', cls)
      } else if (!table && t.type !== 'paragraph_close' && t.type !== 'inline' && t.type !== 'paragraph_open') {
        // 印は直後の表にだけ効く（見出しなどを挟んだら取り消す）
        counts = false
        scores = false
      }
    }
  })
}
