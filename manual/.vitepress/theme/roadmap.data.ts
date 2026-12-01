// 機能ロードマップ（manual/roadmap.md・manual/ja/roadmap.md）をビルド時に読み、
// 歩みのグラフ（月ごとの節目の数）と早見（機能名とバージョンの札）に渡す。
// 正は Markdown の表。読み方は scripts/roadmap-parse.mjs（検査と共通）。
import fs from 'node:fs'
// @ts-ignore 型は roadmap-parse.d.mts
import { AREAS, parseRoadmap } from '../../../scripts/roadmap-parse.mjs'
import type { RoadmapArea, RoadmapItem, RoadmapMonth } from '../../../scripts/roadmap-parse.mjs'

export interface RoadmapLocale {
  /** 新しい月から */
  months: RoadmapMonth[]
  /** 表の行を文書の順に。札から行へ飛ぶときの番号はこの並びの添字 */
  items: RoadmapItem[]
}

export interface RoadmapData {
  areas: RoadmapArea[]
  en: RoadmapLocale
  ja: RoadmapLocale
}

declare const data: RoadmapData
export { data }

export default {
  watch: ['../../roadmap.md', '../../ja/roadmap.md'],
  load(files: string[]): RoadmapData {
    const pick = (ja: boolean): RoadmapLocale => {
      const file = files.find((f) => /[\\/]ja[\\/]roadmap\.md$/.test(f) === ja)
      return file ? parseRoadmap(fs.readFileSync(file, 'utf8')) : { months: [], items: [] }
    }
    return { areas: AREAS, en: pick(false), ja: pick(true) }
  },
}
