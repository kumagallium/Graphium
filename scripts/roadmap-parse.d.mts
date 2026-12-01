export interface RoadmapArea {
  id: string
  en: string
  ja: string
  pages: string[]
}
export interface RoadmapMonth {
  /** YYYY-MM */
  key: string
  /** 見出しの id（m-YYYY-MM） */
  id: string
  title: string
  line: number
  summary: string
  hasFold: boolean
  count: number
}
/** 表の 1 行（早見の札 1 枚） */
export interface RoadmapItem {
  version: string
  date: string
  label: string
  area: string | null
  length: number
  top: boolean
  monthKey: string | null
  monthId: string
  line: number
}
export const AREAS: RoadmapArea[]
export function plain(text: string): string
export function parseRoadmap(text: string): { months: RoadmapMonth[]; items: RoadmapItem[] }
