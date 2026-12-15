<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { useOrchard } from '../store'
import { useHost, modeCn, FEEDBACK_REASONS } from './host/hostContext'
import OdometerNum from './host/OdometerNum.vue'
import SpeciesDetailSheet from './host/SpeciesDetailSheet.vue'
import { SPECIES_GUIDE } from '../data/speciesGuide'
import type { KnowledgeSource, SpeciesKnowledge, Stats } from '../types'

const store = useOrchard()
const host = useHost()
const isB = computed(() => host.theme === 'b1bit')
const isSignal = computed(() => host.theme === 'signal')
const range = ref<'today' | '7d' | '30d'>('7d')
const stats = ref<Stats | null>(null)
const loading = ref(false), error = ref('')
const exportOpen = ref(false)
const exportFormat = ref<'csv' | 'json'>('csv')
const selectedDay = ref(-1)
const selectedHour = ref(-1)
const selectedSlice = ref<string | null>(null)
const hoverSlice = ref<string | null>(null)
const animate = ref(false)
/* 鸟类详情原位弹层:点击条形图留在数据分析页查看该鸟档案,关闭后继续浏览统计 */
const detailName = ref('')
const knowledgeItems = ref<SpeciesKnowledge[]>([])
const guideImages = ref<string[]>([])
const knowledgeSource = ref<KnowledgeSource>('loading')
const customFailed = ref<Record<string, boolean>>({})
const captureFailed = ref<Record<string, boolean>>({})

let knowledgeVersion = 0
async function loadKnowledge() {
  const seq = ++knowledgeVersion
  knowledgeSource.value = 'loading'
  customFailed.value = {}
  captureFailed.value = {}
  try {
    const data = await store.request<{ items: SpeciesKnowledge[]; guide_images: string[] }>('/knowledge')
    if (seq !== knowledgeVersion) return
    knowledgeItems.value = data.items
    guideImages.value = data.guide_images || []
    knowledgeSource.value = 'api'
  } catch {
    if (seq !== knowledgeVersion) return
    knowledgeItems.value = []
    guideImages.value = []
    knowledgeSource.value = 'fallback'
  }
}

const detailSpecies = computed<SpeciesKnowledge | null>(() => {
  if (!detailName.value) return null
  const fromApi = knowledgeItems.value.find(item => item.name === detailName.value)
  if (fromApi) return fromApi
  const base = SPECIES_GUIDE.find(item => item.name === detailName.value)
  if (!base) return null
  return {
    name: base.name, en: base.en, scientific_name: null, family: null,
    domestic_protection: '国家“三有”保护动物', iucn_status: null, level: base.level,
    desc: base.desc, harm: base.harm, traits: base.traits, hours: base.hours, advice: base.advice,
    voice: null, diet: null, ecology: null,
    records: { total: 0, pending: 0, last_seen: null, cover: null, best_confidence: null, videos: 0, peak_count: 0, first_seen: null, hour_buckets: Array(24).fill(0) },
  }
})
const detailHasCustom = computed(() => !!detailSpecies.value && guideImages.value.includes(detailSpecies.value.name) && !customFailed.value[detailSpecies.value.name])
const detailCoverUrl = computed(() => {
  const s = detailSpecies.value
  if (!s) return ''
  if (detailHasCustom.value) return store.media('species-images/' + encodeURIComponent(s.name))
  return s.records.cover && !captureFailed.value[s.name] ? store.media('captures/' + s.records.cover) : ''
})
const detailCoverLabel = computed(() => detailHasCustom.value ? '自选图鉴照片' : '本园抓拍')
function onDetailImageError(s: SpeciesKnowledge) {
  if (guideImages.value.includes(s.name) && !customFailed.value[s.name]) customFailed.value = { ...customFailed.value, [s.name]: true }
  else captureFailed.value = { ...captureFailed.value, [s.name]: true }
}
function onDetailViewAlarms(s: SpeciesKnowledge) {
  detailName.value = ''
  host.viewSpeciesAlarms(s.name)
}
const applyingThreshold = ref(false)
async function applyThreshold(value: number) {
  if (applyingThreshold.value) return
  applyingThreshold.value = true
  try {
    await host.run(() => host.applySuggestedThreshold(value))
    await load()
  } finally {
    applyingThreshold.value = false
  }
}
const displayNumbers = ref({ sessions: 0, birds: 0, alarms: 0, rate: 0 })
let animationTimer: ReturnType<typeof setTimeout> | undefined
/** 大数字交给里程计组件逐位滚落(首屏一次 roll),此处只做瞬时赋值,不再 rAF 柔滑计数 */
function animateNumbers(result: Stats) {
  displayNumbers.value = {
    sessions: (result.task_trend || []).reduce((sum, n) => sum + n, 0),
    birds: (result.bird_trend || []).reduce((sum, n) => sum + n, 0),
    alarms: Object.values(result.breakdown || {}).reduce((sum, n) => sum + n, 0),
    rate: result.exec?.total ? Math.round(result.exec.completed / result.exec.total * 100) : 0,
  }
}
const notify = (m: string) => uni.showToast({ title: m, icon: 'none', duration: 2500 })

let loadSequence = 0
async function load() {
  const sequence = ++loadSequence
  loading.value = true; error.value = ''
  void loadKnowledge()
  try {
    const result = await store.request<Stats>('/stats?range=' + range.value)
    if (sequence !== loadSequence) return
    stats.value = result
    animateNumbers(result)
    selectedDay.value = -1
    selectedHour.value = -1
    selectedSlice.value = null
    animate.value = false
    clearTimeout(animationTimer)
    animationTimer = setTimeout(() => { animate.value = true }, 30)
  } catch (e) {
    if (sequence === loadSequence) error.value = (e as Error).message
  } finally {
    if (sequence === loadSequence) loading.value = false
  }
}
onBeforeUnmount(() => { ++loadSequence; ++knowledgeVersion; clearTimeout(animationTimer) })
// 页面常驻 DOM,启动时未登录:仅在切入本页时加载
defineExpose({ load })
function pick(next: 'today' | '7d' | '30d') { if (range.value !== next) { range.value = next; void load() } }

const counts = computed(() => ({
  events: stats.value?.breakdown ? stats.value.breakdown.new + stats.value.breakdown.processing + stats.value.breakdown.handled + stats.value.breakdown.ignored : 0,
  alarms: stats.value?.exec ? stats.value.exec.total : 0,
  exec: stats.value?.exec?.completed ?? 0,
}))
const buckets = computed(() => stats.value?.range_days ?? 7)
/** 兼容旧版 /stats:缺 dates 时按 range_days 倒推自然日 */
function safeDates(data: Stats | null): string[] {
  if (!data) return []
  if (data.dates?.length) return data.dates
  const n = data.range_days || (data.trend?.length ?? 1)
  const out: string[] = []
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(Date.now() - i * 86400000)
    out.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`)
  }
  return out
}
const daily = computed(() => {
  const data = stats.value
  if (!data) return []
  const taskTrend = data.task_trend || []
  const birdTrend = data.bird_trend || []
  const maxSessions = Math.max(1, ...taskTrend)
  const maxBirds = Math.max(1, ...birdTrend)
  return safeDates(data).map((date, index) => ({
    date, sessions: taskTrend[index] || 0, birds: birdTrend[index] || 0,
    alarms: data.trend?.[index] || 0,
    sessionHeight: taskTrend[index] ? Math.max(6, Math.round(taskTrend[index] / maxSessions * 100)) : 0,
    birdHeight: birdTrend[index] ? Math.max(6, Math.round(birdTrend[index] / maxBirds * 100)) : 0,
  }))
})
const birdBars = computed(() => {
  const data = stats.value?.bird_species ?? []
  const max = Math.max(1, ...data.map(item => item.count))
  return data.map(item => ({ ...item, pct: Math.round(item.count / max * 100) }))
})
const chartDetail = computed(() => {
  const day = daily.value[selectedDay.value]
  return day ? `${day.date} · ${day.sessions} 场检测 · ${day.birds} 只鸟 · ${day.alarms} 条告警` : ''
})
const hourDetail = computed(() => selectedHour.value >= 0 ? `${String(selectedHour.value).padStart(2, '0')}:00—${String(selectedHour.value).padStart(2, '0')}:59 · ${stats.value?.hourly[selectedHour.value] || 0} 条告警` : peakHours.value)
const rangeLabel = computed(() => ({ today: '今日', '7d': '近 7 天', '30d': '近 30 天' })[range.value])
const rangeDates = computed(() => { const ds = safeDates(stats.value); return ds.length ? `${ds[0]} ~ ${ds[ds.length - 1]}` : '' })
function openSpeciesDetail(species: string) {
  if (!SPECIES_GUIDE.some(item => item.name === species) && !knowledgeItems.value.some(item => item.name === species)) return
  detailName.value = species
  if (knowledgeSource.value !== 'api') void loadKnowledge()
}
function csvCell(value: string | number | null) {
  const text = String(value ?? '')
  return `"${text.replace(/"/g, '""')}"`
}
function exportData() {
  if (!stats.value || typeof document === 'undefined') { notify('暂无可导出的数据'); return }
  const data = stats.value
  const filename = `orchard-stats-${range.value}-${data.dates?.[data.dates.length - 1]?.replace(/-/g, '') || 'today'}`
  let content: string, mime: string
  if (exportFormat.value === 'json') {
    content = JSON.stringify({ range: range.value, ...data }, null, 2)
    mime = 'application/json;charset=utf-8'
  } else {
    const taskTrend = data.task_trend || [], birdTrend = data.bird_trend || []
    const rows: (string | number | null)[][] = [
      ['日期', '检测场次', '发现鸟数', '检测告警数'],
      ...safeDates(data).map((date, i) => [date, taskTrend[i] || 0, birdTrend[i] || 0, data.trend?.[i] || 0]),
      [], ['鸟种分布', '发现鸟数'], ...(data.bird_species || []).map(item => [item.species, item.count]),
      [], ['时段', '告警数'], ...(data.hourly || []).map((count, hour) => [String(hour).padStart(2, '0') + ':00', count]),
      [], ['告警状态', '数量'], ...Object.entries(data.breakdown || {}),
      [], ['驱离执行', '数值'], ...Object.entries(data.exec || {}),
    ]
    content = '\uFEFF' + rows.map(row => row.map(csvCell).join(',')).join('\r\n')
    mime = 'text/csv;charset=utf-8'
  }
  const url = URL.createObjectURL(new Blob([content], { type: mime }))
  const link = document.createElement('a')
  link.href = url
  link.download = filename + '.' + exportFormat.value
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
  exportOpen.value = false
}
/** 折线:SVG viewBox 336x108,点均分,高度按最大值比例 */
const line = computed(() => {
  const data = stats.value?.trend ?? []
  const max = Math.max(1, ...data)
  const inner = { x: 24, y: 92, w: 276 }
  const step = data.length > 1 ? inner.w / (data.length - 1) : 0
  const points = data.map((v, i) => ({ x: inner.x + i * step, y: inner.y - (v / max) * 78, v }))
  return { points, poly: points.map(p => `${p.x},${p.y}`).join(' '), max }
})
const bars = computed(() => {
  const data = stats.value?.species ?? []
  const max = Math.max(1, ...data.map(d => d.count))
  return data.map((d, i) => ({ ...d, pct: Math.round(d.count / max * 100), dim: i >= 2 }))
})
const heatLevel = (v: number): string => v === 0 ? 'l0' : v <= 1 ? 'l1' : v <= 3 ? 'l2' : 'l3'
const peakHours = computed(() => {
  const h = stats.value?.hourly ?? []
  const max = Math.max(...h)
  if (!max) return '暂无活动数据 — 开始监测后按小时聚合'
  const peaks = h.map((v, i) => ({ v, i })).filter(x => x.v === max).map(x => x.i)
  return `峰值 ${peaks.map(i => `${String(i).padStart(2, '0')} 时`).join(' / ')} — 建议在该时段前后保持双模待机`
})
const fmtSeconds = (v: number | null | undefined) => v == null ? '暂无' : `${v.toFixed(1)}s`
const pctText = (share: number | null | undefined) => share == null ? '暂无' : `${Math.round(share * 100)}%`
const segWidths = computed(() => {
  const b = stats.value?.breakdown
  if (!b) return { handled: 0, ignored: 0, other: 0 }
  const total = b.new + b.processing + b.handled + b.ignored
  if (!total) return { handled: 0, ignored: 0, other: 0 }
  return {
    handled: Math.round(b.handled / total * 100),
    ignored: Math.round(b.ignored / total * 100),
    other: 100 - Math.round(b.handled / total * 100) - Math.round(b.ignored / total * 100),
  }
})
const dateLabels = computed(() => {
  const n = buckets.value
  if (n === 1) return ['今日']
  const labels: string[] = []
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(Date.now() - i * 86400000)
    labels.push(`${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`)
  }
  return labels
})

/* ================= C 统计板(告警条数口径) ================= */
const alarmTotal = computed(() => stats.value ? Object.values(stats.value.breakdown || {}).reduce((sum, value) => sum + value, 0) : 0)
/** 折线数据:峰值=最大值日,红色方块标记 */
const linePts = computed(() => {
  const data = stats.value
  if (!data) return []
  const values = data.trend || []
  const dates = safeDates(data)
  const max = Math.max(1, ...values)
  const step = values.length > 1 ? 324 / (values.length - 1) : 0
  const peaks = new Set(values.map((v, i) => ({ v, i })).filter(x => x.v === max && x.v > 0).map(x => x.i))
  return values.map((v, i) => ({ i, v, date: dates[i] || '', x: Math.round(6 + i * step), y: Math.round(100 - (v / max) * 88), peak: peaks.has(i) }))
})
const linePoly = computed(() => linePts.value.map(p => `${p.x},${p.y}`).join(' '))
const lineArea = computed(() => linePts.value.length ? linePoly.value + ` ${linePts.value[linePts.value.length - 1].x},100 6,100` : '')
const lineLabels = computed(() => {
  const ds = safeDates(stats.value)
  if (!ds.length) return []
  if (ds.length <= 7) return ds.map(d => range.value === 'today' ? '今日' : d.slice(5))
  return ds.map((d, i) => (i % 5 === 0 || i === ds.length - 1) ? d.slice(5) : '')
})
const lineCap = computed(() => {
  if (selectedDay.value >= 0) {
    const p = linePts.value[selectedDay.value]
    return p ? `${p.date} · ${p.v} 条告警` : ''
  }
  const peaks = linePts.value.filter(p => p.peak)
  return peaks.length ? `峰值 ${peaks.map(p => `${p.date.slice(5)} · ${p.v} 条`).join(' / ')}（红色方块）· 点选方块查看当日` : '本范围暂无峰值 · 点选方块查看当日条数'
})
/** 物种排行:头名警示纹,仅高危(level==='high')标红点 */
const rankRows = computed(() => {
  const data = stats.value?.species ?? []
  const max = Math.max(1, ...data.map(d => d.count))
  return data.map((d, i) => {
    const info = SPECIES_GUIDE.find(s => s.name === d.species)
    return { ...d, pct: Math.round(d.count / max * 100), hz: i === 0, guide: !!info, high: info?.level === 'high' }
  })
})
/** 饼图:已处理=青禾深绿/已忽略=灰绿/执行中=琥珀/待处理=珊瑚红,pathLength=100 扇区 */
const pieSlices = computed(() => {
  const b = stats.value?.breakdown
  if (!b) return []
  const rows = [
    { label: '已处理', v: b.handled, color: '#1b4332' },
    { label: '已忽略', v: b.ignored, color: '#b7c7be' },
    { label: '执行中', v: b.processing, color: '#e09f24' },
    { label: '待处理', v: b.new, color: '#c93135' },
  ].filter(r => r.v > 0)
  const total = rows.reduce((sum, r) => sum + r.v, 0)
  let cum = 0
  return rows.map(r => {
    const pct = r.v / total * 100
    const seg = { ...r, pct: Math.round(pct), dash: pct, offset: -cum }
    cum += pct
    return seg
  })
})
const activeSlice = computed(() => hoverSlice.value || selectedSlice.value)
const pieCap = computed(() => {
  const label = activeSlice.value
  if (label) {
    const row = pieSlices.value.find(r => r.label === label)
    return row ? `${row.label} · ${row.v} 条 · 占 ${row.pct}%${selectedSlice.value === label ? '（再次点选取消）' : ''}` : ''
  }
  return '悬停或点选扇区:该扇区加粗放大、其余淡出'
})
function toggleSlice(label: string) { selectedSlice.value = selectedSlice.value === label ? null : label }
function onPieBg() { selectedSlice.value = null }
</script>

<template>
  <view class="qh-header">
    <view class="qh-header__brand">
      <text class="qh-page-title">果园数据分析</text>
      <text class="qh-page-subtitle">{{ isSignal ? '东区观察手册 · 按自然日统计告警' : '统计覆盖整个演示果园 · 自然日口径' }}</text>
    </view>
    <button v-if="isB || isSignal" class="qh-an-export" :class="{ 'is-signal': isSignal }" :disabled="!stats || loading" @click="exportOpen = true">↓ 导出</button>
  </view>

  <template v-if="isB">
    <view class="qh-an-hero" :class="{ 'is-animated': animate }">
      <view><b><OdometerNum :value="displayNumbers.sessions" /></b><text>检测场次</text></view>
      <view><b><OdometerNum :value="displayNumbers.birds" /></b><text>发现鸟数</text></view>
      <view><b><OdometerNum :value="displayNumbers.alarms" /></b><text>检测告警</text></view>
      <view><b><OdometerNum :value="displayNumbers.rate" />%</b><text>驱离完成率</text></view>
    </view>
    <view class="qh-an-chips">
      <button :class="{ on: range === 'today' }" @click="pick('today')">今日</button>
      <button :class="{ on: range === '7d' }" @click="pick('7d')">近 7 天</button>
      <button :class="{ on: range === '30d' }" @click="pick('30d')">近 30 天</button>
    </view>
    <view class="qh-window">
      <view class="qh-tbar"><view class="qh-tbar__box">×</view><text class="qh-tbar__t">检测趋势 · {{ rangeLabel }}（场次 × 鸟数）</text></view>
      <view class="qh-window__bd">
        <view class="qh-an-chartlegend"><text><i />检测场次</text><text><i />发现鸟数</text></view>
        <view class="qh-an-chart" :class="{ 'is-animated': animate, 'is-month': buckets === 30 }">
          <button v-for="(day, i) in daily" :key="day.date" class="qh-an-day" :class="{ 'is-selected': selectedDay === i }" :aria-label="chartDetail && selectedDay === i ? chartDetail : `${day.date} ${day.sessions} 场 ${day.birds} 只`" @click="selectedDay = selectedDay === i ? -1 : i">
            <i class="qh-an-column" :style="{ height: day.sessionHeight + '%', animationDelay: (i * 28) + 'ms' }" />
            <i class="qh-an-column qh-an-column--birds" :style="{ height: day.birdHeight + '%', animationDelay: (i * 28 + 50) + 'ms' }" />
          </button>
        </view>
        <view class="qh-an-dates"><text v-for="(day, i) in daily" :key="day.date" v-show="buckets !== 30 || i % 5 === 0 || i === 29">{{ buckets === 1 ? '今日' : day.date.slice(5) }}</text></view>
        <text class="qh-an-sub">{{ chartDetail || '点按柱体查看当日场次、鸟数与告警' }} · 每场按物种峰值计数</text>
      </view>
    </view>
    <view class="qh-window">
      <view class="qh-tbar"><view class="qh-tbar__box">×</view><text class="qh-tbar__t">鸟种分布 · TOP 5（按发现鸟数）</text></view>
      <view class="qh-window__bd">
        <view v-if="birdBars.length" class="qh-an-bars qh-an-birdbars" :class="{ 'is-animated': animate }">
          <view v-for="(item, i) in birdBars" :key="item.species" class="qh-an-bar" style="cursor:pointer" @click="openSpeciesDetail(item.species)">
            <button class="nm" :disabled="!SPECIES_GUIDE.some(s => s.name === item.species)" @click.stop="openSpeciesDetail(item.species)">{{ item.species }} ›</button>
            <view class="tr"><view class="fl" :class="{ d: i > 1 }" :style="{ width: item.pct + '%', animationDelay: (i * 90) + 'ms' }" /></view>
            <text class="v">{{ item.count }}</text>
          </view>
        </view>
        <text v-else class="qh-an-sub">范围内暂无已归档视频的鸟类记录</text>
        <text class="qh-an-sub">每场每物种只取峰值 · 点击条形查看鸟类详情</text>
      </view>
    </view>
    <view class="qh-window">
      <view class="qh-tbar"><view class="qh-tbar__box">×</view><text class="qh-tbar__t">时段活动 · 24H（告警）</text></view>
      <view class="qh-window__bd">
        <view class="qh-an-hourchart" :class="{ 'is-animated': animate }">
          <button v-for="(value, hour) in (stats?.hourly ?? [])" :key="hour" :class="{ 'is-peak': value > 0 && value === Math.max(...(stats?.hourly ?? [])), 'is-selected': selectedHour === hour }" :style="{ height: Math.max(4, value / Math.max(1, ...(stats?.hourly ?? [])) * 100) + '%', animationDelay: (hour * 22) + 'ms' }" :aria-label="`${hour} 时 ${value} 条告警`" @click="selectedHour = selectedHour === hour ? -1 : hour" />
        </view>
        <view class="qh-an-heat-x"><text>0</text><text>6</text><text>12</text><text>18</text><text>23</text></view>
        <text class="qh-an-peak">{{ hourDetail }}</text>
      </view>
    </view>
  </template>

  <template v-else-if="isSignal">
    <view class="sgb">
      <view class="sgb-head">
        <view class="hl"><text class="ttl">鸟情统计板</text><text class="tag">STATS BOARD</text></view>
        <view class="vol"><text>按告警条数统计</text><text>不累计鸟只数</text></view>
      </view>
      <view class="sgb-ranges">
        <text :class="{ on: range === 'today' }" @click="pick('today')">今日</text>
        <text :class="{ on: range === '7d' }" @click="pick('7d')">近 7 天</text>
        <text :class="{ on: range === '30d' }" @click="pick('30d')">近 30 天</text>
      </view>

      <view v-if="loading" class="sgb-note">正在读取 {{ rangeLabel }} 的统计数据…</view>
      <view v-else-if="error" class="sgb-note err">统计读取失败：{{ error }} <text class="retry" @click="load">重试</text></view>
      <template v-else-if="stats">
        <!-- 翻牌数板 -->
        <view class="sgb-flips">
          <view class="flip"><b class="mono">{{ alarmTotal }}</b><span>检测告警 · 条</span></view>
          <view class="flip"><b class="mono">{{ stats.exec?.total ?? 0 }}</b><span>驱离执行 · 次</span></view>
          <view class="flip"><b class="mono">{{ stats.exec?.total ? Math.round(stats.exec.completed / stats.exec.total * 100) + '%' : '—' }}</b><span>执行完成率</span></view>
          <view class="flip"><b class="mono">{{ fmtSeconds(stats.exec?.avg_start_seconds) }}</b><span>平均启动响应</span></view>
        </view>

        <!-- 每日告警 · 折线 -->
        <view class="sgb-win">
          <view class="tbar"><i class="sq"/><text class="t">每日告警 · 折线</text><text class="sub">{{ rangeLabel }}{{ rangeDates ? ' · ' + rangeDates : '' }} · 条</text></view>
          <view class="bd">
            <view v-if="alarmTotal" class="linewrap">
              <svg viewBox="0 0 336 110" width="336" height="110">
                <line x1="6" y1="12" x2="330" y2="12" class="grid"/>
                <line x1="6" y1="56" x2="330" y2="56" class="grid"/>
                <polygon v-if="linePts.length" :points="lineArea" class="area"/>
                <polyline :points="linePoly" class="ln"/>
                <g fill="#163327">
                  <rect v-for="p in linePts.filter(p => !p.peak)" :key="'m' + p.i" class="mk" :x="p.x - 2" :y="p.y - 2" width="4" height="4" @click="selectedDay = selectedDay === p.i ? -1 : p.i">
                    <title>{{ p.date }} · {{ p.v }} 条</title>
                  </rect>
                </g>
                <g fill="#c93135">
                  <rect v-for="p in linePts.filter(p => p.peak)" :key="'p' + p.i" class="mk hot" :x="p.x - 3.5" :y="p.y - 3.5" width="7" height="7" stroke="#163327" stroke-width="1.5" @click="selectedDay = selectedDay === p.i ? -1 : p.i">
                    <title>{{ p.date }} · {{ p.v }} 条</title>
                  </rect>
                </g>
              </svg>
              <view class="dates"><text v-for="(l, i) in lineLabels" :key="i">{{ l }}</text></view>
              <text class="cap">{{ lineCap }}</text>
            </view>
            <text v-else class="cap empty">本范围无告警；归档视频的检测记录可在「记录」页查看。</text>
          </view>
        </view>

        <!-- 告警物种 · 条形排行 -->
        <view class="sgb-win">
          <view class="tbar"><i class="sq"/><text class="t">告警物种 · TOP5 条形</text><text class="sub">条数 · 高危标红</text></view>
          <view class="bd">
            <view v-if="rankRows.length" class="rank">
              <view v-for="r in rankRows" :key="r.species" class="row" :class="{ clickable: r.guide }" @click="r.guide && openSpeciesDetail(r.species)">
                <text class="nm"><text v-if="r.high" class="dot">●</text> {{ r.species }}</text>
                <view class="track"><i :class="{ hz: r.hz }" :style="{ width: r.pct + '%' }"/></view>
                <text class="v mono">{{ r.count }}</text>
              </view>
            </view>
            <text v-else class="cap empty">本范围没有告警物种记录。</text>
            <text v-if="rankRows.length" class="cap">点击条形查看鸟类详情 · 头名挂警示纹</text>
          </view>
        </view>

        <!-- 告警状态构成 · 饼图 -->
        <view class="sgb-win">
          <view class="tbar"><i class="sq"/><text class="t">告警状态构成 · 饼图</text><text class="sub">{{ alarmTotal }} 条</text></view>
          <view class="bd">
            <view v-if="alarmTotal" class="piewrap" :class="{ focus: !!activeSlice }" @click="onPieBg">
              <svg class="pie" viewBox="0 0 140 140" width="140" height="140">
                <g v-for="s in pieSlices" :key="s.label" class="slice" :class="{ cur: activeSlice === s.label }" @click.stop="toggleSlice(s.label)" @mouseenter="hoverSlice = s.label" @mouseleave="hoverSlice = null">
                  <circle class="ink" cx="70" cy="70" r="40" fill="none" stroke="#191919" stroke-width="30" pathLength="100" :stroke-dasharray="`${s.dash} ${100 - s.dash}`" :stroke-dashoffset="s.offset" transform="rotate(-90 70 70)" pointer-events="none"/>
                  <circle class="fill" cx="70" cy="70" r="40" fill="none" :stroke="s.color" stroke-width="26" pathLength="100" :stroke-dasharray="`${s.dash} ${100 - s.dash}`" :stroke-dashoffset="s.offset" transform="rotate(-90 70 70)"/>
                </g>
                <text x="70" y="67" text-anchor="middle" font-size="19" font-weight="900" font-family="Consolas,monospace" fill="#191919" pointer-events="none">{{ alarmTotal }}</text>
                <text x="70" y="81" text-anchor="middle" font-size="8" letter-spacing="2" fill="#6f6f68" pointer-events="none">总条数</text>
              </svg>
              <view class="plegend">
                <view v-for="s in pieSlices" :key="s.label" class="r" @click.stop="toggleSlice(s.label)"><i :style="{ background: s.color }"/><text>{{ s.label }}</text><b class="mono">{{ s.v }} · {{ s.pct }}%</b></view>
              </view>
            </view>
            <text v-else class="cap empty">本范围没有告警，暂无状态构成。</text>
            <text v-if="alarmTotal" class="cap">{{ pieCap }}</text>
          </view>
        </view>

        <!-- 时段活动 · 24H -->
        <view class="sgb-win">
          <view class="tbar"><i class="sq"/><text class="t">时段活动 · 24H</text><text class="sub">告警条数</text></view>
          <view class="bd">
            <view v-if="alarmTotal" class="heat">
              <i v-for="(v, h) in (stats.hourly || [])" :key="h" :class="[heatLevel(v), { picked: selectedHour === h }]" :title="`${h} 时 · ${v} 条`" @click="selectedHour = selectedHour === h ? -1 : h"/>
            </view>
            <view v-if="alarmTotal" class="heatx"><text>0</text><text>6</text><text>12</text><text>18</text><text>23</text></view>
            <text class="cap" :class="{ empty: !alarmTotal }">{{ alarmTotal ? hourDetail : '本范围暂无时段告警数据' }}</text>
          </view>
        </view>

        <!-- 驱离执行 · 读数 -->
        <view class="sgb-win">
          <view class="tbar"><i class="sq"/><text class="t">驱离执行 · 读数</text><text class="sub">模拟执行器</text></view>
          <view class="bd">
            <view class="gauge">
              <view class="num"><b class="mono">{{ stats.exec?.total ? Math.round(stats.exec.completed / stats.exec.total * 100) + '%' : '—' }}</b><span>完成率</span></view>
              <view class="mini">
                <view class="r"><text>执行 {{ stats.exec?.total ?? 0 }} 次</text><b class="mono">完成 {{ stats.exec?.completed ?? 0 }} · 失败 {{ stats.exec?.failed ?? 0 }}</b></view>
                <view class="r"><text>双模占比</text><b class="mono">{{ pctText(stats.exec?.dual_share) }}</b></view>
                <view class="r last"><text>平均完成耗时</text><b class="mono">{{ fmtSeconds(stats.exec?.avg_done_seconds) }}</b></view>
              </view>
            </view>
            <text class="cap">没有执行时，读数仅展示原始统计，不推断驱离效果。</text>
          </view>
        </view>

        <!-- 驱离前后鸟数对照 · 后续 30s 实测帧 -->
        <view class="sgb-win">
          <view class="tbar"><i class="sq"/><text class="t">驱离前后对照 · 后续 30s</text><text class="sub">YOLOv8 实测帧</text></view>
          <view class="bd">
            <template v-if="stats.repel_comparison && stats.repel_comparison.items.length">
              <view class="cmp-strip">
                <view class="cmp-kpi">
                  <text class="n mono">{{ stats.repel_comparison.observable_count ? `${stats.repel_comparison.avg_before} → ${stats.repel_comparison.avg_after}` : '—' }}</text>
                  <text class="k">平均鸟数（只）</text>
                </view>
                <view class="cmp-kpi">
                  <text class="n mono">{{ stats.repel_comparison.clear_rate == null ? '—' : Math.round(stats.repel_comparison.clear_rate * 100) + '%' }}</text>
                  <text class="k">后续窗口清空</text>
                </view>
                <view class="cmp-kpi">
                  <text class="n mono">{{ stats.repel_comparison.observable_count }}/{{ stats.repel_comparison.total }}</text>
                  <text class="k">可对照场次</text>
                </view>
              </view>
              <view class="cmp-list">
                <view v-for="item in stats.repel_comparison.items" :key="item.command_id" class="cmp-row" @click="item.task_id && host.replayTaskTime(item.task_id, item.video_time)">
                  <view class="cmp-l">
                    <text class="cmp-sp">{{ item.species }} <text class="cmp-mode mono">{{ modeCn[item.mode] }}·{{ item.duration }}s</text></text>
                    <text class="cmp-meta mono">录像 {{ item.video_time }}s 起{{ item.observable ? ` · 后续 ${item.window_seconds}s 窗口` : '' }}</text>
                  </view>
                  <view class="cmp-r">
                    <template v-if="item.observable">
                      <text class="cmp-val mono">{{ item.before_count }}只 → {{ item.after_count }}只</text>
                      <text class="cmp-tag" :class="{ ok: item.cleared }">{{ item.cleared ? '画面清空' : `余 ${item.after_count} 只` }}</text>
                    </template>
                    <text v-else class="cmp-na">片尾不足2s</text>
                  </view>
                </view>
              </view>
            </template>
            <text v-else class="cap empty">完成任意一次关联告警的驱离后，系统将自动统计同段录像后续 30 秒内的画面鸟数变化。</text>
            <text class="cap">口径：取自同段录像驱离后至多 30 秒的 YOLOv8 实际检测帧，仅反映画面中鸟数变化，不代表真实硬件物理驱离效果 · 点击条目可回看对应片段。</text>
          </view>
        </view>

        <!-- 误报反馈闭环 · 按物种阈值建议 -->
        <view class="sgb-win">
          <view class="tbar"><i class="sq"/><text class="t">误报反馈闭环 · 阈值建议</text><text class="sub mono">当前阈值 {{ (stats.feedback?.current_threshold ?? host.preferences.confidence).toFixed(2) }}</text></view>
          <view class="bd">
            <template v-if="stats.feedback && stats.feedback.total > 0">
              <view class="fp-chips">
                <text v-for="r in FEEDBACK_REASONS" :key="r.id" class="fp-chip mono">{{ r.label }} {{ stats.feedback.reasons[r.id] || 0 }}</text>
              </view>
              <view class="fp-list">
                <view v-for="row in stats.feedback.species_advice" :key="row.species" class="fp-row">
                  <view class="fp-hd">
                    <text class="fp-sp">{{ row.species }}</text>
                    <text class="fp-rate mono">误报 {{ row.false_positives }}/{{ row.alarms }}（{{ Math.round(row.fp_rate * 100) }}%）</text>
                  </view>
                  <text class="fp-adv">{{ row.advice }}</text>
                  <button
                    v-if="row.suggested_threshold != null"
                    class="fp-apply"
                    :disabled="applyingThreshold || host.store.busy"
                    @click="applyThreshold(row.suggested_threshold!)"
                  >✦ 一键应用建议阈值（{{ row.suggested_threshold.toFixed(2) }}）</button>
                  <button
                    v-else-if="row.action_kind === 'roi' || row.top_reason === 'outside_zone'"
                    class="fp-apply"
                    @click="host.openFruitZoneSetup()"
                  >✦ 去圈选挂果区</button>
                </view>
              </view>
            </template>
            <text v-else class="cap empty">暂无误报标记 — 在告警页或告警详情点击「误报」，系统将按物种统计误报率并自动生成优化建议。</text>
            <text class="cap">规则：视觉误报按「误报均置信 + 0.05」对齐 0.05 档位（封顶 0.85）；「不在挂果区」优先引导圈选挂果区防漏检 · 任意账号均可独立保存本人阈值。</text>
          </view>
        </view>
      </template>
    </view>
  </template>

  <template v-else>
  <!-- 总览 + 时间范围 -->
  <view class="qh-card">
    <view class="qh-an-range">
      <text :class="{ on: range === 'today' }" @click="pick('today')">今日</text>
      <text :class="{ on: range === '7d' }" @click="pick('7d')">近 7 天</text>
      <text :class="{ on: range === '30d' }" @click="pick('30d')">近 30 天</text>
    </view>
    <view class="qh-an-bignums">
      <view><b>{{ counts.events }}</b><span>检测告警</span></view>
      <view><b>{{ stats?.exec.total ?? 0 }}</b><span>驱离执行</span></view>
      <view><b>{{ pctText(stats?.exec ? (stats.exec.completed / Math.max(1, stats.exec.total)) : null) }}</b><span>完成率</span></view>
    </view>
  </view>

  <!-- 检测趋势 -->
  <view class="qh-window">
    <view class="qh-tbar"><view class="qh-tbar__box">×</view><text class="qh-tbar__t">检测趋势 · 近 {{ buckets }} 天</text></view>
    <view class="qh-window__bd">
      <view class="qh-an-line">
        <view class="grid" style="top:0"></view><view class="grid" style="top:33%"></view><view class="grid" style="top:66%"></view>
        <svg width="336" height="108" viewBox="0 0 336 108">
          <polyline :points="line.poly" fill="none" stroke="currentColor" stroke-width="2.5" style="color:var(--ink-900)" />
          <g>
            <rect v-for="(p, i) in line.points" :key="i" :x="p.x - 3" :y="p.y - 3" width="6" height="6" style="fill:var(--ink-900)" />
          </g>
        </svg>
      </view>
      <view class="qh-an-xlab"><text v-for="(label, i) in dateLabels" :key="i">{{ label }}</text></view>
      <text class="qh-an-sub">口径:按自然日聚合的检测告警事件数(非逐帧识别次数)</text>
    </view>
  </view>

  <!-- 鸟种分布 -->
  <view class="qh-window">
    <view class="qh-tbar"><view class="qh-tbar__box">×</view><text class="qh-tbar__t">鸟种分布 · TOP 5</text></view>
    <view class="qh-window__bd">
      <view v-if="bars.length" class="qh-an-bars">
        <view v-for="b in bars" :key="b.species" class="qh-an-bar" style="cursor:pointer" @click="openSpeciesDetail(b.species)">
          <text class="nm">{{ b.species }}</text>
          <view class="tr"><view class="fl" :class="{ d: b.dim }" :style="{ width: b.pct + '%' }" /></view>
          <text class="v">{{ b.count }}</text>
        </view>
      </view>
      <text v-else class="qh-note" style="display:block;padding:16px 0">范围内暂无告警 — 开始监测后自动生成</text>
      <text v-if="bars.length" class="qh-an-sub">按告警条数统计,不累计鸟只数 · 点击条形查看鸟类详情</text>
    </view>
  </view>

  <!-- 24H 时段活动 -->
  <view class="qh-window">
    <view class="qh-tbar"><view class="qh-tbar__box">×</view><text class="qh-tbar__t">时段活动 · 24H</text></view>
    <view class="qh-window__bd">
      <view class="qh-an-heat">
        <i v-for="(v, i) in (stats?.hourly ?? [])" :key="i" :class="heatLevel(v)" />
      </view>
      <view class="qh-an-heat-x"><text>0</text><text>6</text><text>12</text><text>18</text><text>23</text></view>
      <text class="qh-an-peak">{{ peakHours }}</text>
    </view>
  </view>

  </template>

  <template v-if="!isSignal">
  <!-- 告警处理构成 -->
  <view class="qh-window">
    <view class="qh-tbar"><view class="qh-tbar__box">×</view><text class="qh-tbar__t">告警处理构成</text></view>
    <view class="qh-window__bd">
      <view class="qh-an-seg">
        <view class="s1" :style="{ width: segWidths.handled + '%' }" />
        <view class="s2" :style="{ width: segWidths.ignored + '%' }" />
        <view class="s3" :style="{ width: segWidths.other + '%' }" />
      </view>
      <view class="qh-an-legend">
        <span><i style="background:var(--ink-900)" />已处理 {{ stats?.breakdown.handled ?? 0 }}</span>
        <span><i />已忽略 {{ stats?.breakdown.ignored ?? 0 }}</span>
        <span><i style="background:var(--surface-card)" />待处理 {{ stats?.breakdown.new ?? 0 }}</span>
      </view>
      <text class="qh-an-sub">执行中 {{ stats?.breakdown.processing ?? 0 }} 条 · 状态覆盖待处理/执行中/已处理/已忽略</text>
    </view>
  </view>

  <!-- 驱离执行 -->
  <view class="qh-window">
    <view class="qh-tbar"><view class="qh-tbar__box">×</view><text class="qh-tbar__t">驱离执行 · 模拟执行器</text></view>
    <view class="qh-window__bd">
      <view class="qh-an-bignums" :class="{ 'qh-an-bignums--four': isB }" style="margin-top:0">
        <view><b>{{ stats?.exec.total ?? 0 }}</b><span>执行次数</span></view>
        <view><b>{{ stats?.exec.completed ?? 0 }}</b><span>完成</span></view>
        <view><b>{{ fmtSeconds(stats?.exec.avg_start_seconds) }}</b><span>平均启动响应</span></view>
        <view v-if="isB"><b>{{ pctText(stats?.exec.dual_share) }}</b><span>双模占比</span></view>
      </view>
      <view class="qh-an-rate">
        <i :style="{ width: (stats?.exec.total ? Math.round((stats.exec.completed / stats.exec.total) * 100) : 0) + '%' }" />
        <b>完成率 {{ stats?.exec.total ? Math.round((stats.exec.completed / stats.exec.total) * 100) : 0 }}%</b>
      </view>
      <text class="qh-an-sub">平均完成耗时 <b>{{ fmtSeconds(stats?.exec.avg_done_seconds) }}</b> · 双模联动占 <b>{{ pctText(stats?.exec.dual_share) }}</b>(分母=已完成指令)· 失败 {{ stats?.exec.failed ?? 0 }} 次</text>
    </view>
  </view>

  <!-- 1-bit 版：驱离前后鸟数对照 -->
  <view class="qh-window">
    <view class="qh-tbar"><view class="qh-tbar__box">×</view><text class="qh-tbar__t">驱离前后对照 · 后续 30s</text></view>
    <view class="qh-window__bd">
      <template v-if="stats?.repel_comparison && stats.repel_comparison.items.length">
        <view class="cmp-list">
          <view v-for="item in stats.repel_comparison.items" :key="item.command_id" class="cmp-row" @click="item.task_id && host.replayTaskTime(item.task_id, item.video_time)">
            <view class="cmp-l">
              <text class="cmp-sp">{{ item.species }} · {{ modeCn[item.mode] }}{{ item.duration }}s</text>
              <text class="cmp-meta mono">录像 {{ item.video_time }}s 起</text>
            </view>
            <view class="cmp-r">
              <text v-if="item.observable" class="cmp-val mono">{{ item.before_count }}只 → {{ item.after_count }}只</text>
              <text v-else class="cmp-na">片尾不足2s</text>
            </view>
          </view>
        </view>
      </template>
      <text v-else class="qh-an-sub">完成关联告警的驱离后，自动对照后续 30 秒检测帧鸟数变化</text>
      <text class="qh-an-sub">口径：取自同段录像驱离后至多 30 秒的 YOLOv8 检测帧，不代表真实硬件驱离效果</text>
    </view>
  </view>

  <!-- 1-bit 版：误报反馈与阈值建议 -->
  <view class="qh-window">
    <view class="qh-tbar"><view class="qh-tbar__box">×</view><text class="qh-tbar__t">误报反馈 · 阈值建议</text></view>
    <view class="qh-window__bd">
      <template v-if="stats?.feedback && stats.feedback.total > 0">
        <view class="fp-list">
          <view v-for="row in stats.feedback.species_advice" :key="row.species" class="fp-row">
            <view class="fp-hd">
              <text class="fp-sp">{{ row.species }}</text>
              <text class="fp-rate mono">误报 {{ row.false_positives }}/{{ row.alarms }}（{{ Math.round(row.fp_rate * 100) }}%）</text>
            </view>
            <text class="fp-adv">{{ row.advice }}</text>
            <button v-if="row.suggested_threshold != null" class="fp-apply" :disabled="applyingThreshold || host.store.busy" @click="applyThreshold(row.suggested_threshold!)">一键应用阈值 {{ row.suggested_threshold.toFixed(2) }}</button>
            <button v-else-if="row.action_kind === 'roi' || row.top_reason === 'outside_zone'" class="fp-apply" @click="host.openFruitZoneSetup()">去圈选挂果区</button>
          </view>
        </view>
      </template>
      <text v-else class="qh-an-sub">在告警页标记「误报」后，此处自动生成按物种阈值或挂果区优化建议</text>
    </view>
  </view>
  </template>

  <text v-if="error && !isSignal" class="qh-note" style="display:block">{{ error }}</text>
  <text v-if="loading && !isSignal" class="qh-note">加载中…</text>
  <text class="qh-note qh-an-foot">图表随主题联动换肤 · 数据来自果园服务实时统计</text>

  <view v-if="(isB || isSignal) && exportOpen" class="qh-mask qh-mask--bottom is-open" @click.self="exportOpen = false">
    <view class="qh-sheet qh-an-sheet">
      <view class="qh-sheet__grab" />
      <view class="qh-sheet__titlerow"><text class="qh-sheet__title">导出统计数据</text><button class="qh-iconbtn--sm" aria-label="关闭导出弹层" @click="exportOpen = false">×</button></view>
      <text class="qh-an-sheetlabel">范围 · 跟随当前页面</text>
      <view class="qh-an-exportoption is-on">{{ rangeLabel }} <text>{{ rangeDates }}</text></view>
      <text class="qh-an-sheetlabel">格式</text>
      <button class="qh-an-exportoption" :class="{ 'is-on': exportFormat === 'csv' }" @click="exportFormat = 'csv'">CSV · Excel 可直接打开 <text>UTF-8 BOM</text></button>
      <button class="qh-an-exportoption" :class="{ 'is-on': exportFormat === 'json' }" @click="exportFormat = 'json'">JSON · 原始数据 <text>二次分析</text></button>
      <text class="qh-an-sheetlabel">包含内容</text>
      <text class="qh-an-sub">逐日场次 / 鸟数 / 告警 · 物种排行 · 24H 时段 · 告警构成 · 驱离执行</text>
      <button class="qh-btn qh-btn--primary qh-an-exportsubmit" @click="exportData">↓ 导出 {{ exportFormat.toUpperCase() }}</button>
      <text class="qh-an-sub">文件在当前浏览器生成，所选范围的数据不会上传到其它服务</text>
    </view>
  </view>

  <!-- 鸟类详情弹层:原位打开,关闭后留在数据分析页继续浏览 -->
  <SpeciesDetailSheet
    :species="detailSpecies"
    :records-ready="knowledgeSource === 'api'"
    :cover-url="detailCoverUrl"
    :cover-label="detailCoverLabel"
    @close="detailName = ''"
    @image-error="onDetailImageError"
    @view-alarms="onDetailViewAlarms"
  />
</template>

<style scoped>
/* 导出入口:B 走 1-bit 硬边; 青禾主主题用深林绿+青柠 */
.qh-an-export.is-signal{background:#1b4332;color:#c8e858;border-color:#163327;font-weight:900;letter-spacing:1px}
.qh-an-foot{display:block;padding:8px 14px 18px;color:var(--ink-500)}
.qh-an-export.is-signal:active{transform:translate(1px,1px);box-shadow:1px 1px 0 var(--shadow-ink)}
/* ============ 青禾鸟情统计板 ============ */
.sgb{display:flex;flex-direction:column;color:var(--ink-900)}
.sgb-head{display:flex;justify-content:space-between;align-items:center;gap:8px;padding:10px 14px 8px}
.sgb-head .hl{display:flex;align-items:center;gap:8px}
.sgb-head .ttl{font-size:19px;font-weight:900;letter-spacing:2px;color:#163327}
.sgb-head .tag{background:#c8e858;border:2px solid #163327;color:#0f291e;font-size:9px;font-weight:900;letter-spacing:2px;padding:3px 8px;box-shadow:2px 2px 0 var(--shadow-ink)}
.sgb-head .vol{display:flex;flex-direction:column;align-items:flex-end;gap:2px}
.sgb-head .vol text{font-size:9px;color:var(--ink-400);letter-spacing:1px}
.sgb-ranges{display:flex;gap:8px;margin:0 14px 12px}
.sgb-ranges text{flex:1;text-align:center;border:2px solid #163327;background:var(--surface-card);font-size:11px;font-weight:800;padding:7px 0;box-shadow:2px 2px 0 var(--shadow-ink);cursor:pointer}
.sgb-ranges text.on{background:#1b4332;color:#c8e858}
.sgb-note{margin:4px 14px;border:2px solid #163327;background:var(--surface-card);padding:10px 12px;font-size:11px;color:var(--ink-700)}
.sgb-note.err{color:#c93135;font-weight:700}
.sgb-note .retry{text-decoration:underline;cursor:pointer}
/* 翻牌数板 */
.sgb-flips{display:flex;flex-wrap:wrap;gap:8px;margin:0 14px}
.sgb-flips .flip{width:calc(50% - 4px);background:#163327;color:#c8e858;padding:10px 0 8px;text-align:center;position:relative}
.sgb-flips .flip::before{content:'';position:absolute;inset:3px;border:1px solid rgba(200,232,88,.38);pointer-events:none}
.sgb-flips .flip b{font-size:26px;font-weight:700;line-height:1.1}
.sgb-flips .flip b.small{font-size:12px}
.sgb-flips .flip span{display:block;font-size:8.5px;letter-spacing:2px;color:#b9d2c5;margin-top:3px;font-weight:700}
/* 图表窗口 */
.sgb-win{border:2px solid #163327;background:var(--surface-card);box-shadow:3px 4px 0 var(--shadow-ink);margin:12px 14px 0}
.sgb-win .tbar{height:22px;background:var(--surface-card);border-bottom:2px solid #163327;display:flex;align-items:center;gap:6px;padding:0 8px}
.sgb-win .tbar .sq{width:10px;height:10px;border:2px solid #163327;background:#c8e858;flex-shrink:0}
.sgb-win .tbar .t{font-size:10px;font-weight:900;letter-spacing:1px;background:#1b4332;color:#c8e858;padding:1px 8px;white-space:nowrap}
.sgb-win .tbar .sub{margin-left:auto;font-size:8px;color:var(--ink-400);letter-spacing:1px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sgb-win .bd{padding:10px}
.sgb-win .cap{font-size:9px;color:var(--ink-400);margin-top:6px;line-height:1.5}
.sgb-win .cap.empty{color:var(--ink-400);padding:14px 2px 8px}
/* 折线 */
.linewrap svg{display:block;width:100%;height:auto}
.linewrap .grid{stroke:#c3d0c7;stroke-width:1;stroke-dasharray:3 3}
.linewrap .area{fill:rgba(200,232,88,.24)}
.linewrap .ln{fill:none;stroke:#1b4332;stroke-width:2.5}
.linewrap .mk{cursor:pointer;transition:transform .12s;transform-box:fill-box;transform-origin:center}
.linewrap .mk:hover{transform:scale(1.8)}
.linewrap .mk.hot:hover{transform:scale(1.35)}
.linewrap .dates{display:flex;justify-content:space-between;font-size:7.5px;color:var(--ink-400);margin-top:3px;font-weight:700;min-height:10px}
/* 物种排行 */
.rank{display:flex;flex-direction:column;gap:8px}
.rank .row{display:flex;align-items:center;gap:8px;padding:3px 4px;margin:-3px -4px;transition:background .12s}
.rank .row.clickable{cursor:pointer}
.rank .row:hover{background:var(--surface-sunken);outline:2px solid #163327;outline-offset:-2px}
.rank .nm{width:78px;font-size:11px;font-weight:900;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:#163327}
.rank .nm .dot{color:#c93135;font-size:9px}
.rank .track{flex:1;height:13px;border:2px solid #163327;background:var(--surface-card)}
.rank .track i{display:block;height:100%;background:#1b4332;transition:background .12s}
.rank .row:hover .track i{background:#265943}
.rank .track i.hz{background:repeating-linear-gradient(-45deg,#c8e858 0 8px,#1b4332 8px 16px)}
.rank .row:hover .track i.hz{background:repeating-linear-gradient(-45deg,#e09f24 0 8px,#1b4332 8px 16px)}
.rank .v{width:34px;text-align:right;font-size:11px;color:#163327}
/* 饼图 */
.piewrap{display:flex;align-items:center;gap:12px}
.pie{flex-shrink:0}
.pie .slice{cursor:pointer;transition:opacity .16s ease}
.pie .slice circle{transition:stroke-width .14s steps(3)}
.piewrap.focus .slice{opacity:.22}
.piewrap.focus .slice.cur{opacity:1}
.piewrap.focus .slice.cur .ink{stroke-width:37}
.piewrap.focus .slice.cur .fill{stroke-width:33}
.plegend{flex:1;display:flex;flex-direction:column;gap:6px;min-width:0}
.plegend .r{display:flex;align-items:center;gap:6px;font-size:10px;font-weight:700;color:#163327;cursor:pointer}
.plegend .r i{width:10px;height:10px;border:2px solid #163327;flex-shrink:0}
.plegend .r b{margin-left:auto;color:#163327}
/* 时段热力 */
.heat{display:flex;gap:2px}
.heat i{flex:1;height:20px;border:1px solid #163327;background:var(--surface-card);cursor:pointer;transition:transform .1s}
.heat i:hover{transform:scale(1.18);outline:2px solid #c93135;outline-offset:1px}
.heat i.l1{background:#d9edb0}
.heat i.l2{background:#e09f24}
.heat i.l3{background:#c93135}
.heat i.picked{outline:2px solid #c93135;outline-offset:1px}
.heatx{display:flex;justify-content:space-between;font-size:7.5px;color:var(--ink-400);margin-top:3px;font-weight:700}
/* 驱离执行读数 */
.gauge{display:flex;align-items:center;gap:12px}
.gauge .num b{font-size:30px;font-weight:700;color:var(--ink-900)}
.gauge .num span{display:block;font-size:8.5px;color:var(--ink-400);letter-spacing:2px;margin-top:2px}
.gauge .mini{flex:1;display:flex;flex-direction:column;gap:5px;min-width:0}
.gauge .mini .r{display:flex;justify-content:space-between;gap:6px;font-size:9.5px;border-bottom:1px solid var(--ink-300);padding-bottom:3px;color:var(--ink-700)}
.gauge .mini .r.last{border-bottom:0}
.gauge .mini .r b{font-weight:700;color:var(--ink-900);text-align:right}
/* 驱离前后鸟数对照 */
.cmp-strip{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin-bottom:9px}
.cmp-kpi{border:1.5px solid var(--ink-900);background:var(--surface-sunken);padding:6px 4px;text-align:center}
.cmp-kpi .n{display:block;font-size:13.5px;font-weight:900;color:var(--ink-900)}
.cmp-kpi .k{display:block;font-size:8.5px;color:var(--ink-500);margin-top:2px;font-weight:700}
.cmp-list{display:flex;flex-direction:column;gap:6px}
.cmp-row{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:7px 8px;border:1.5px solid var(--ink-900);background:var(--surface-card);cursor:pointer}
.cmp-l{min-width:0;display:flex;flex-direction:column;gap:2px}
.cmp-sp{font-size:11.5px;font-weight:900;color:var(--ink-900)}
.cmp-mode{font-size:9px;background:var(--accent);color:var(--accent-fg);padding:0 5px;margin-left:4px;font-weight:800}
.cmp-meta{font-size:8.5px;color:var(--ink-400)}
.cmp-r{display:flex;flex-direction:column;align-items:flex-end;gap:2px;flex-shrink:0}
.cmp-val{font-size:12px;font-weight:900;color:var(--ink-900)}
.cmp-tag{font-size:8.5px;font-weight:900;padding:1px 5px;border:1px solid var(--ink-900);background:#fef7e6;color:#8c5a00}
.cmp-tag.ok{background:#c8e858;color:#0f291e}
.cmp-na{font-size:9px;color:var(--ink-400)}
/* 误报反馈闭环 */
.fp-chips{display:flex;flex-wrap:wrap;gap:5px;margin-bottom:8px}
.fp-chip{font-size:9px;font-weight:800;padding:2px 6px;border:1.5px solid var(--ink-900);background:var(--surface-sunken);color:var(--ink-900)}
.fp-list{display:flex;flex-direction:column;gap:8px}
.fp-row{border:1.5px solid var(--ink-900);background:var(--surface-sunken);padding:8px 9px;display:flex;flex-direction:column;gap:5px}
.fp-hd{display:flex;justify-content:space-between;align-items:center;gap:6px}
.fp-sp{font-size:12px;font-weight:900;color:var(--ink-900)}
.fp-rate{font-size:9.5px;font-weight:900;color:#c93135}
.fp-adv{font-size:10px;color:var(--ink-700);line-height:1.48}
.fp-apply{margin-top:2px;min-height:30px;border:1.5px solid var(--ink-900);border-radius:0;background:var(--accent);color:var(--accent-fg);font-size:10.5px;font-weight:900;cursor:pointer}
.fp-apply[disabled]{opacity:.5;cursor:default}
@media (prefers-reduced-motion: reduce){
  .linewrap .mk,.heat i,.pie .slice,.pie .slice circle,.rank .track i{transition:none !important}
  .linewrap .mk:hover,.heat i:hover{transform:none}
}
</style>
