<script setup lang="ts">
// 早見: いつ何が入ったかを、月ごとに「機能名＋バージョン」の札で並べる（新しい月が上）。
// 札は roadmap.md の表から組み立てる（roadmap.data.ts）。札を押すと下の表のその行へ飛ぶ。
// ふだんは目玉だけを出し、残りは「ほか N 件」で開く。分野を選ぶと、その分野の札を全部出す。
import { computed, ref } from 'vue'
import { useData } from 'vitepress'
import { data } from '../roadmap.data'

/** 目玉をまだ選んでいない月（いまの月）で、畳まずに出す札の数 */
const OPEN_MONTH_LIMIT = 6

const { localeIndex } = useData()
const ja = computed(() => localeIndex.value === 'ja')
const roadmap = computed(() => data[ja.value ? 'ja' : 'en'])

/** 選んでいる分野（空ならすべて） */
const area = ref('')
/** 「ほか N 件」を開いた月と、すべて開くスイッチ */
const opened = ref(new Set<string>())
const all = ref(false)

const areas = computed(() =>
  data.areas
    .map((a) => ({
      id: a.id,
      name: ja.value ? a.ja : a.en,
      count: roadmap.value.items.filter((i) => i.area === a.id).length,
    }))
    .filter((a) => a.count > 0),
)

const groups = computed(() =>
  roadmap.value.months
    .map((m) => {
      const rows = roadmap.value.items
        .map((item, index) => ({ ...item, index }))
        .filter((i) => i.monthId === m.id && (!area.value || i.area === area.value))
      const open = all.value || !!area.value || opened.value.has(m.id)
      const tops = m.hasFold ? rows.filter((r) => r.top) : rows.slice(0, OPEN_MONTH_LIMIT)
      return {
        id: m.id,
        title: m.title,
        summary: m.summary,
        rest: area.value ? 0 : rows.length - tops.length,
        chips: (open ? rows : tops).map((r) => ({
          index: r.index,
          // 末尾の .0 は省く（v0.91.0 → v0.91）。パッチ版はそのまま
          version: r.version.replace(/\.0$/, ''),
          label: r.label,
          // 全行が外にある小さな月・いまの月は、色で分けない
          top: m.hasFold && r.top,
          title: `${r.version} · ${r.date}`,
        })),
      }
    })
    .filter((g) => g.chips.length),
)

const restTotal = computed(() => groups.value.reduce((n, g) => n + g.rest, 0))

function pickArea(id: string) {
  area.value = area.value === id ? '' : id
}

function toggleMonth(id: string) {
  const next = new Set(opened.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  opened.value = next
}

function toggleAll() {
  all.value = !all.value
  if (!all.value) opened.value = new Set()
}

/**
 * 表のその行へ。畳まれていれば開き、少しのあいだ色を付けて場所を示す。
 * 札の a に target="_self" を付けているのは、VitePress のルーターに href（月の見出し）への
 * スクロールをさせないため（target のあるリンクはルーターが触らない）。
 */
function jump(event: MouseEvent, index: number) {
  // 節目の行 = 1 列目が太字のバージョンだけの行。文書の順は items の順と同じ
  const rows = [...document.querySelectorAll<HTMLTableRowElement>('.roadmap-page .vp-doc tbody tr')].filter((tr) =>
    /^v\d+\.\d+\.\d+$/.test(tr.cells[0]?.textContent?.trim() ?? ''),
  )
  const row = rows[index]
  if (!row) return // 見つからなければ href（月の見出し）へ任せる
  event.preventDefault()
  const fold = row.closest('details')
  if (fold) fold.open = true
  // 遠い行まで一気に飛ぶので、なめらかに流さずその場で移す
  row.scrollIntoView({ block: 'center', behavior: 'instant' })
  row.classList.add('rm-row--found')
  window.setTimeout(() => row.classList.remove('rm-row--found'), 2400)
}

const t = computed(() =>
  ja.value
    ? {
        everything: 'すべて',
        areas: '分野で絞る',
        all: `目玉以外も表示（ほか ${restTotal.value} 件）`,
        tops: '目玉だけにする',
        more: (n: number) => `ほか ${n} 件`,
        less: 'たたむ',
        months: '月ごとの早見',
      }
    : {
        everything: 'All',
        areas: 'Filter by area',
        all: `Show the rest too (${restTotal.value} more)`,
        tops: 'Highlights only',
        more: (n: number) => `+${n} more`,
        less: 'Show fewer',
        months: 'At a glance, by month',
      },
)
</script>

<template>
  <section class="rm-quick" :aria-label="t.months">
    <div class="rm-quick__areas" role="group" :aria-label="t.areas">
      <button type="button" class="rm-area" :aria-pressed="!area" @click="area = ''">{{ t.everything }}</button>
      <button
        v-for="a in areas"
        :key="a.id"
        type="button"
        class="rm-area"
        :aria-pressed="area === a.id"
        @click="pickArea(a.id)"
      >
        {{ a.name }} <span class="rm-area__n">{{ a.count }}</span>
      </button>
    </div>
    <p v-if="!area" class="rm-quick__tools">
      <button type="button" class="rm-quick__toggle" :aria-pressed="all" @click="toggleAll">
        {{ all ? t.tops : t.all }}
      </button>
    </p>
    <div v-for="m in groups" :key="m.id" class="rm-quick__month">
      <a class="rm-quick__title" :href="`#${m.id}`">{{ m.title }}</a>
      <p v-if="m.summary && !area" class="rm-quick__summary">{{ m.summary }}</p>
      <div class="rm-quick__chips">
        <a
          v-for="chip in m.chips"
          :key="chip.index"
          class="rm-chip"
          :class="{ 'is-top': chip.top }"
          :href="`#${m.id}`"
          target="_self"
          :title="chip.title"
          @click="jump($event, chip.index)"
        >
          <span class="rm-chip__label">{{ chip.label }}</span>
          <span class="rm-chip__v">{{ chip.version }}</span>
        </a>
        <button
          v-if="m.rest && !all"
          type="button"
          class="rm-chip rm-chip--more"
          :aria-expanded="opened.has(m.id)"
          @click="toggleMonth(m.id)"
        >
          {{ opened.has(m.id) ? t.less : t.more(m.rest) }}
        </button>
      </div>
    </div>
  </section>
</template>
