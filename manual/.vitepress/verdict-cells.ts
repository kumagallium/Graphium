// 検証の記録の表: 判定の印（◎ ○ △ ×）で始まるマスに色のクラスを付ける。
// - 対象は evaluations/ のページだけ（ほかのページの ○ は「できる」の意味で、判定ではない）
// - 「3 / 3」のような件数は、ページによって意味が違うので自動では塗らない。
//   表の直前に <!-- eval-counts --> と書いた表だけ、全部＝good・一部＝partial・0 件＝poor で塗る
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

export function verdictCells(md: MarkdownRenderer): void {
  md.core.ruler.push('eval-verdict-cells', (state) => {
    const path: string = state.env?.relativePath ?? ''
    if (!/(^|\/)evaluations\//.test(path)) return
    const tokens = state.tokens
    let counts = false
    let table = false
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i]
      if (t.type === 'html_block') {
        if (/<!--\s*eval-counts\s*-->/.test(t.content)) counts = true
      } else if (t.type === 'table_open') {
        table = true
      } else if (t.type === 'table_close') {
        table = false
        counts = false
      } else if (t.type === 'td_open' && table && tokens[i + 1]?.type === 'inline') {
        const text = tokens[i + 1].content
        const cls = verdictClass(text) ?? (counts ? countClass(text) : null)
        if (cls) t.attrJoin('class', cls)
      } else if (!table && t.type !== 'paragraph_close' && t.type !== 'inline' && t.type !== 'paragraph_open') {
        // 印は直後の表にだけ効く（見出しなどを挟んだら取り消す）
        counts = false
      }
    }
  })
}
