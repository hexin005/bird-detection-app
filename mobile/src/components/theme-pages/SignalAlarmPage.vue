<script setup lang="ts">
// 青禾现代生态风 · 鸟情告警中心（功能 100% 保持不变）：
// 物种胶囊筛选 + 同群鸟群归并 + 左侧 4px 分级色条卡片 + 4 步闭环条 + 误报反馈 + 整洁历史处置白卡。
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useHost, names, shortTime, feedbackReasonLabel } from '../host/hostContext'
import AlarmSpeciesPicker from '../host/AlarmSpeciesPicker.vue'
import OdometerNum from '../host/OdometerNum.vue'
import { useOrchard } from '../../store'
import { groupAlarms } from '../../utils/alarmGroups'
import { SPECIES_GUIDE, LEVEL_META, type GuideLevel } from '../../data/speciesGuide'
import type { Alarm } from '../../types'

const host = useHost()
const store = useOrchard()
const filtered = computed(() => !!host.alarmSpecies)
const items = ref<Alarm[]>([])
const loading = ref(false)
const error = ref('')
const hasMore = ref(false)
let sequence = 0

const pending = computed(() => filtered.value ? items.value.filter(a => a.status === 'new') : host.pending)
const pendingGroups = computed(() => groupAlarms(pending.value))
const processing = computed(() => filtered.value
  ? items.value.filter(a => a.status === 'processing')
  : (host.s?.alarms || []).filter(a => a.status === 'processing'))
const history = computed(() => {
  const base = (host.s?.alarms || []).filter(a => a.status !== 'new' && a.status !== 'processing')
  return filtered.value ? items.value.filter(a => a.status !== 'new' && a.status !== 'processing') : base.slice(0, 6)
})
const pendingCount = computed(() => filtered.value ? pending.value.length : (host.s?.counts.pending || 0))

const guideMap = new Map(SPECIES_GUIDE.map(s => [s.name, s]))
function levelOf(species: string): GuideLevel {
  return guideMap.get(species)?.level ?? 'mid'
}
function ecoSummary(species: string): string {
  const lv = levelOf(species)
  if (lv === 'high') return '🛡 国家三有保护 · 高危果鸟，建议双模非接触驱散'
  if (lv === 'low') return '🛡 国家三有保护 · 基本无害，建议优先忽略'
  return '🛡 国家三有保护 · 建议温和声波 3s 或忽略'
}
function repelLabel(species: string, count: number): string {
  const lv = levelOf(species)
  if (count > 1) return lv === 'high' ? '▶ 整组双模驱离' : '▶ 整组温和驱离'
  return lv === 'high' ? '▶ 双模驱离' : '▶ 温和驱离（声波 3s）'
}

async function load(append = false) {
  if (!host.alarmSpecies) { items.value = []; hasMore.value = false; error.value = ''; loading.value = false; return }
  const current = ++sequence
  loading.value = true; error.value = ''
  try {
    const before = append ? items.value[items.value.length - 1]?.at : undefined
    const query = new URLSearchParams({ species: host.alarmSpecies })
    if (before !== undefined) query.set('before', String(before))
    const data = await store.request<{ items: Alarm[] }>('/alarm-list?' + query)
    if (current !== sequence) return
    items.value = append ? [...items.value, ...data.items] : data.items
    hasMore.value = data.items.length === 100
  } catch (e) {
    if (current === sequence) error.value = (e as Error).message
  } finally {
    if (current === sequence) loading.value = false
  }
}
watch(() => host.alarmSpecies, () => { ++sequence; items.value = []; void load() })
watch(() => host.feedbackVersion, () => { if (host.alarmSpecies) void load() })
onMounted(() => { if (host.alarmSpecies) void load() })
onBeforeUnmount(() => { ++sequence })

function activeOf(a: Alarm): string {
  return host.store.active && host.store.active.alarm_id === a.id
    ? '生态驱离执行中 · 剩余 ' + Math.max(0, host.remaining) + 's'
    : '非接触驱离执行中'
}
</script>

<template>
  <view class="al-head">
    <view>
      <text class="al-ttl">鸟情告警中心</text>
      <text class="al-sub">人工核对抓拍 · 确认后执行非接触驱离</text>
    </view>
    <text class="al-cnt mono" :class="{ hot: pendingCount > 0 }">待处理 <OdometerNum :value="pendingCount" /></text>
  </view>

  <view v-if="filtered" class="al-filter">
    <text class="ft">正在筛选 · {{ host.alarmSpecies }}</text>
    <text class="fc" @click="host.alarmSpecies = ''">清除筛选 ×</text>
  </view>
  <text v-if="filtered && loading && !items.length" class="al-note">正在读取该鸟种告警…</text>
  <text v-if="filtered && error" class="al-note err">告警读取失败：{{ error }} <text class="retry" @click="load()">重试</text></text>

  <AlarmSpeciesPicker />

  <!-- 批量操作条 -->
  <view v-if="pending.length >= 2" class="al-batch">
    <text class="al-batch__info">共 {{ pending.length }} 报 · 归并 {{ pendingGroups.length }} 个鸟群事件</text>
    <view class="al-batch__btns">
      <text class="al-batch__btn main" @click="host.quickRepel(pendingGroups[0].head.id, pendingGroups[0].items.slice(1).map(x => x.id))">驱离首组</text>
      <text class="al-batch__btn" @click="host.run(() => host.requestIgnoreMany(pending.map(a => a.id)))">全部忽略</text>
    </view>
  </view>

  <!-- 待处理 & 执行中分级卡片 -->
  <view class="al-list">
    <view
      v-for="g in pendingGroups"
      :key="g.key"
      class="acard"
      :class="'is-' + levelOf(g.head.species)"
      @click="host.openAlarm(g.head)"
    >
      <view class="ac-top">
        <image v-if="g.head.snapshot" class="ac-snap" :src="store.media('captures/' + g.head.snapshot)" mode="aspectFill" />
        <view v-else class="ac-snap is-empty"><text class="mono">抓拍</text></view>
        <view class="ac-info">
          <view class="ac-r1">
            <text class="ac-sp">{{ g.head.species }}</text>
            <text class="ac-x mono">×{{ g.peak }}</text>
            <text v-if="g.items.length > 1" class="ac-pill">连续{{ g.items.length }}报</text>
            <text class="ac-pill" :class="'lv-' + levelOf(g.head.species)">
              {{ levelOf(g.head.species) === 'high' ? '高危果鸟' : LEVEL_META[levelOf(g.head.species)].label }}
            </text>
          </view>
          <text class="ac-meta mono">{{ shortTime(g.head.at) }} · {{ g.head.site }} · 录像 {{ g.head.video_time.toFixed(1) }}s · 置信 {{ Math.round(g.head.confidence * 100) }}%</text>
          <text class="ac-eco">{{ ecoSummary(g.head.species) }}</text>
        </view>
      </view>
      <view class="ac-steps mono">
        <text class="done">1 AI检出 ✓</text>
        <text class="cur">2 待确认 ●</text>
        <text>3 声光驱离</text>
        <text>4 归档</text>
      </view>
      <view class="ac-acts" @click.stop>
        <text class="btn-p" @click.stop="host.quickRepel(g.head.id, g.items.slice(1).map(x => x.id))">{{ repelLabel(g.head.species, g.items.length) }}</text>
        <text class="btn-g fp" @click.stop="host.openFeedback(g.head)">误报</text>
        <text class="btn-g" @click.stop="host.run(() => host.requestIgnoreMany(g.items.map(x => x.id)))">{{ g.items.length > 1 ? `忽略(${g.items.length})` : '忽略' }}</text>
      </view>
    </view>

    <view v-for="a in processing" :key="'p-' + a.id" class="acard is-run" @click="host.openAlarm(a)">
      <view class="ac-top">
        <image v-if="a.snapshot" class="ac-snap" :src="store.media('captures/' + a.snapshot)" mode="aspectFill" />
        <view v-else class="ac-snap is-empty"><text class="mono">抓拍</text></view>
        <view class="ac-info">
          <view class="ac-r1">
            <text class="ac-sp">{{ a.species }}</text>
            <text class="ac-x mono">×{{ a.count }}</text>
            <text class="ac-pill lv-run">执行中</text>
          </view>
          <text class="ac-meta mono">{{ shortTime(a.at) }} · {{ a.site }}</text>
          <text class="ac-eco">{{ activeOf(a) }}</text>
        </view>
      </view>
      <view class="ac-steps mono">
        <text class="done">1 AI检出 ✓</text>
        <text class="done">2 已确认 ✓</text>
        <text class="cur">3 驱离中 ●</text>
        <text>4 归档</text>
      </view>
    </view>

    <view v-if="!pendingGroups.length && !processing.length && !loading && !error" class="al-empty">
      <text class="al-empty__t">{{ filtered ? '该鸟种暂无待处理告警' : '当前无待确认鸟情告警' }}</text>
      <text class="al-empty__s">果园监测平稳 · 历史处置记录见下方</text>
    </view>
  </view>

  <!-- 历史处置统一白卡 -->
  <view class="al-sec"><text class="b">历史处置</text><text class="s">已处理 / 已忽略</text></view>
  <view v-if="history.length" class="al-hcard">
    <view v-for="a in history" :key="'h-' + a.id" class="al-hrow" @click="host.openAlarm(a)">
      <image v-if="a.snapshot" class="al-hsnap" :src="store.media('captures/' + a.snapshot)" mode="aspectFill" />
      <view v-else class="al-hsnap is-empty"><text class="mono">图</text></view>
      <view class="al-hmid">
        <text class="t">{{ a.species }} ×{{ a.count }}<text v-if="a.feedback_reason" class="fp-tag"> · 误报({{ feedbackReasonLabel(a.feedback_reason) }})</text></text>
        <text class="m mono">{{ shortTime(a.at) }} · 置信 {{ Math.round(a.confidence * 100) }}%</text>
      </view>
      <text class="st" :class="{ dim: a.status === 'ignored' }">{{ names(a.status) }}</text>
      <text class="chev">›</text>
    </view>
  </view>
  <text v-else-if="!loading && !error" class="al-note">{{ filtered ? '该鸟种暂无历史处置记录' : '暂无历史处置记录' }}</text>
  <button v-if="filtered && hasMore" class="qh-btn qh-btn--secondary al-more" :disabled="loading" @click="load(true)">{{ loading ? '加载中…' : '加载更早的该鸟种告警' }}</button>
</template>

<style scoped>
.al-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; padding: 2px 2px 4px; }
.al-head > view { display: flex; flex-direction: column; gap: 2px; }
.al-ttl { font-size: 16px; font-weight: 900; color: #133124; }
.al-sub { font-size: 10.5px; color: #6f877b; }
.al-cnt { font-size: 10.5px; font-weight: 900; padding: 4px 10px; border-radius: 99px; background: #e9f5ec; color: #1b4332; border: 1px solid #b7d7c2; }
.al-cnt.hot { background: #c93135; color: #fff; border-color: #c93135; }

.al-filter { display: flex; justify-content: space-between; align-items: center; gap: 8px; padding: 8px 11px; border-radius: 10px; border: 1px solid #c5d6ca; background: #fff; }
.al-filter .ft { font-size: 11px; font-weight: 800; color: #133124; }
.al-filter .fc { font-size: 10.5px; font-weight: 800; color: #c93135; cursor: pointer; }
.al-note { display: block; padding: 6px 2px; font-size: 10.5px; color: #6f877b; }
.al-note.err { color: #c93135; font-weight: 700; }
.al-note .retry { text-decoration: underline; cursor: pointer; }

.al-batch { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 8px 11px; border-radius: 10px; background: #eef5ec; border: 1px solid #c2d7c8; }
.al-batch__info { font-size: 10.5px; font-weight: 800; color: #133124; }
.al-batch__btns { display: flex; gap: 6px; flex-shrink: 0; }
.al-batch__btn { font-size: 10px; font-weight: 900; padding: 4px 9px; border-radius: 6px; background: #fff; border: 1px solid #bfd2c5; color: #133124; cursor: pointer; }
.al-batch__btn.main { background: #1b4332; border-color: #1b4332; color: #c8e858; }

.al-list { display: flex; flex-direction: column; gap: 10px; }
.acard {
  background: #ffffff;
  border: 1.5px solid #c9d8ce;
  border-left: 4px solid #1b4332;
  border-radius: 12px;
  box-shadow: 0 2px 8px rgba(19, 49, 36, 0.06);
  padding: 11px 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  cursor: pointer;
}
.acard.is-high { border-left-color: #c93135; border-color: #e5c9ca; border-left-width: 4px; }
.acard.is-mid { border-left-color: #d97706; }
.acard.is-run { border-left-color: #1b4332; background: #f4faf5; }

.ac-top { display: flex; gap: 10px; align-items: center; }
.ac-snap { width: 60px; height: 60px; border-radius: 8px; border: 1px solid #c9d8ce; background: #13281d; flex-shrink: 0; }
.ac-snap.is-empty { display: flex; align-items: center; justify-content: center; color: #c8e858; font-size: 10px; font-weight: 900; }
.ac-info { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
.ac-r1 { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; }
.ac-sp { font-size: 14px; font-weight: 900; color: #162920; }
.ac-x { font-size: 11px; font-weight: 900; color: #1b4332; }
.ac-pill { font-size: 9px; font-weight: 900; padding: 1px 6px; border-radius: 4px; background: #edf3ec; color: #1b4332; }
.ac-pill.lv-high { background: #fef2f2; color: #c93135; }
.ac-pill.lv-mid { background: #fffbeb; color: #b45309; }
.ac-pill.lv-run { background: #1b4332; color: #c8e858; }
.ac-meta { font-size: 10px; color: #6f877b; }
.ac-eco { font-size: 10px; font-weight: 700; color: #265943; }

.ac-steps { display: grid; grid-template-columns: repeat(4, 1fr); gap: 4px; background: #f6faf6; border-radius: 7px; padding: 5px 6px; font-size: 9px; font-weight: 800; color: #7c9287; text-align: center; }
.ac-steps .done { color: #1b4332; }
.ac-steps .cur { color: #c93135; background: #fee2e2; border-radius: 4px; padding: 1px 0; }

.ac-acts { display: flex; gap: 7px; }
.btn-p { flex: 1.5; height: 34px; border-radius: 8px; background: #1b4332; color: #c8e858; font-size: 11.5px; font-weight: 900; display: flex; align-items: center; justify-content: center; cursor: pointer; }
.btn-g { flex: 0.7; height: 34px; border-radius: 8px; background: #f7faf7; border: 1px solid #c7d8cd; color: #4a6357; font-size: 11px; font-weight: 800; display: flex; align-items: center; justify-content: center; cursor: pointer; }
.btn-g.fp { color: #b45309; border-color: #f0d095; background: #fffdf5; }

.al-empty { background: #fff; border: 1.5px dashed #c5d6ca; border-radius: 12px; padding: 20px 14px; text-align: center; display: flex; flex-direction: column; gap: 4px; }
.al-empty__t { font-size: 13px; font-weight: 900; color: #133124; }
.al-empty__s { font-size: 10.5px; color: #6f877b; }

.al-sec { display: flex; justify-content: space-between; align-items: center; padding: 6px 2px 0; }
.al-sec .b { font-size: 12px; font-weight: 900; color: #133124; }
.al-sec .s { font-size: 10px; color: #7c9287; }

.al-hcard { background: #fff; border: 1.5px solid #c9d8ce; border-radius: 12px; box-shadow: 0 2px 8px rgba(19, 49, 36, 0.05); overflow: hidden; }
.al-hrow { display: flex; align-items: center; gap: 10px; padding: 10px 12px; border-bottom: 1px solid #eaf1ec; cursor: pointer; }
.al-hrow:last-child { border-bottom: none; }
.al-hsnap { width: 42px; height: 42px; border-radius: 7px; border: 1px solid #d4e0d8; flex-shrink: 0; background: #13281d; }
.al-hsnap.is-empty { display: flex; align-items: center; justify-content: center; color: #c8e858; font-size: 10px; font-weight: 800; }
.al-hmid { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.al-hmid .t { font-size: 12px; font-weight: 900; color: #162920; }
.al-hmid .fp-tag { font-size: 10px; font-weight: 800; color: #c93135; }
.al-hmid .m { font-size: 10px; color: #7c9287; }
.al-hrow .st { font-size: 10px; font-weight: 800; padding: 2px 8px; border-radius: 99px; background: #e9f5ec; color: #1b4332; flex-shrink: 0; }
.al-hrow .st.dim { background: #f1f4f2; color: #7c9287; }
.al-hrow .chev { font-size: 14px; color: #879d92; }
.al-more { width: 100%; margin-top: 4px; }
</style>
