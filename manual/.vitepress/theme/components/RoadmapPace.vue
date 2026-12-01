<script setup lang="ts">
// 歩み: 月ごとに出した節目の数を棒で並べる。棒は月へ飛ぶ。
import { computed } from 'vue'
import { useData } from 'vitepress'
import { data } from '../roadmap.data'

const { localeIndex } = useData()
const ja = computed(() => localeIndex.value === 'ja')
const roadmap = computed(() => data[ja.value ? 'ja' : 'en'])

const EN_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** 最初の月から最後の月まで、節目の無い月も含めて古い順に並べる */
const monthKeys = computed(() => {
  const sorted = roadmap.value.months.map((m) => m.key).sort()
  if (!sorted.length) return []
  const keys: string[] = []
  let [y, m] = sorted[0].split('-').map(Number)
  const last = sorted[sorted.length - 1]
  for (;;) {
    const key = `${y}-${String(m).padStart(2, '0')}`
    keys.push(key)
    if (key >= last) break
    m += 1
    if (m > 12) {
      m = 1
      y += 1
    }
  }
  return keys
})

const max = computed(() => Math.max(1, ...roadmap.value.months.map((m) => m.count)))

const bars = computed(() =>
  monthKeys.value.map((key, i, all) => {
    const [y, mm] = key.split('-').map(Number)
    const month = roadmap.value.months.find((m) => m.key === key)
    const count = month?.count ?? 0
    return {
      key,
      id: month?.id,
      count,
      label: ja.value ? `${mm}月` : EN_MONTHS[mm - 1],
      year: i > 0 && all[i - 1].startsWith(String(y)) ? '' : String(y),
      // 月が多いときに月名を残す月: 四半期の頭。軸の最初の月は、次の四半期の頭まで
      // 2 か月以上空くときだけ（隣どうしだと月名が重なる）
      quarter: (mm - 1) % 3 === 0 || (i === 0 && (mm - 1) % 3 === 1),
      height: count ? Math.max(3, Math.round((count / max.value) * 100)) : 0,
      title: ja.value ? `${y} 年 ${mm} 月 · ${count} 件` : `${EN_MONTHS[mm - 1]} ${y} · ${count}`,
    }
  }),
)

// 月が増えたときの密度。dense: スマホ幅で月名を四半期だけに。crowded: 全幅で四半期だけ・スマホ幅は数字も隠す
const density = computed(() => {
  const n = monthKeys.value.length
  return n >= 20 ? 'rm-pace--crowded' : n >= 12 ? 'rm-pace--dense' : ''
})

const caption = computed(() => {
  const { months, items } = roadmap.value
  return ja.value
    ? `${months.length} か月で ${items.length} の節目。棒を押すと、その月へ飛びます。`
    : `${items.length} milestones over ${months.length} months. Pick a bar to jump to its month.`
})
</script>

<template>
  <figure class="rm-pace" :class="density">
    <ol class="rm-pace__bars" :aria-label="ja ? '月ごとの節目の数' : 'Milestones per month'">
      <li v-for="b in bars" :key="b.key" :class="{ 'is-quarter': b.quarter }">
        <component :is="b.id ? 'a' : 'span'" :href="b.id ? `#${b.id}` : undefined" :title="b.title">
          <span class="rm-pace__plot">
            <span class="rm-pace__count">{{ b.count || '' }}</span>
            <span class="rm-pace__bar" :style="{ height: `${b.height}%` }" />
          </span>
          <span class="rm-pace__month">{{ b.label }}</span>
          <span class="rm-pace__year">{{ b.year }}</span>
        </component>
      </li>
    </ol>
    <figcaption>{{ caption }}</figcaption>
  </figure>
</template>
