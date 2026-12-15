<script setup lang="ts">
// 青禾生态仪器风 · 鸟情告警中心：
// 去掉倾斜挂绳装饰，采用左侧色条分级卡片（高危果鸟红 / 三有偶发琥珀），
// 突出真实抓拍图、同群鸟群事件归并、生态保护分级与四段闭环状态条。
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
  return filtered.value ? items.value.filter(a => a.status !== 'new' && a.status !== 'processing') : base.slice(0, 4)
})
const pendingCount = computed(() => filtered.value ? pending.value.length : (host.s?.counts.pending || 0))

const guideMap = new Map(SPECIES_GUIDE.map(s => [s.name, s]))
function levelOf(species: string): GuideLevel {
  return guideMap.get(species)?.level ?? 'mid'
}
function ecoSummary(species: string): string {
  const lv = levelOf(species)
  if (lv === 'high') return '🛡 三有保护 · 果园高危鸟种，建议双模非接触驱散'
  if (lv === 'low') return '🛡 国家“三有”保护 · 基本无害，建议优先忽略'
  return '🛡 国家“三有”保护 · 建议温和声波 3s 或忽略'
}
function repelLabel(species: string, count: number): string {
  const lv = levelOf(species)
  if (count > 1) return lv === 'high' ? '▶ 整组双模驱离' : '▶ 整组温和驱离'
  return lv === 'high' ? '▶ 双模驱离' : '▶ 温和驱离（声波 3s）'
}

/** 物种筛选时按需拉全量(含历史);清除筛选回到快照 */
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
  <view class="alw-head">
    <view>
      <text class="eyebrow mono">BIRD ALERT TRIAGE</text>
      <text class="title">鸟情告警中心</text>
    </view>
    <text class="cnt mono" :class="{ hot: pendingCount > 0 }">待处理 <OdometerNum :value="pendingCount" /></text>
  </view>

  <!-- 图鉴跳转来的筛选提示 -->
  <view v-if="filtered" class="alw-filter">
    <text class="ft">正在查看 · {{ host.alarmSpecies }}</text>
    <text class="fc" @click="host.alarmSpecies = ''">清除筛选 ×</text>
  </view>
  <text v-if="filtered && loading && !items.length" class="alw-feedback">正在读取该鸟种告警…</text>
  <text v-if="filtered && error" class="alw-feedback err">告警读取失败：{{ error }} <text class="retry" @click="load()">重试</text></text>

  <AlarmSpeciesPicker />

  <!-- 批量操作条：多条待处理时展示归并计数与全部忽略 -->
  <view v-if="pending.length >= 2" class="alw-batch">
    <text class="alw-batch__info mono">共 {{ pending.length }} 报 · 归并 {{ pendingGroups.length }} 个鸟群事件</text>
    <view class="alw-batch__btns">
      <text class="alw-batch__btn main" @click="host.quickRepel(pendingGroups[0].head.id, pendingGroups[0].items.slice(1).map(x => x.id))">驱离首组</text>
      <text class="alw-batch__btn" @click="host.run(() => host.requestIgnoreMany(pending.map(a => a.id)))">全部忽略</text>
    </view>
  </view>

  <!-- 鸟情分级卡片列表 -->
  <view class="alw-list">
    <view
      v-for="g in pendingGroups"
      :key="g.key"
      class="acard"
      :class="'is-' + levelOf(g.head.species)"
      @click="host.openAlarm(g.head)"
    >
      <view class="card-body">
        <image v-if="g.head.snapshot" class="snap" :src="store.media('captures/' + g.head.snapshot)" mode="aspectFill" />
        <view v-else class="snap snap--empty"><text class="mono">CAM</text></view>
        <view class="info">
          <view class="r1">
            <text class="sp">{{ g.head.species }}</text>
            <text class="x mono">×{{ g.peak }}</text>
            <text v-if="g.items.length > 1" class="burst mono">连续{{ g.items.length }}报</text>
            <text class="risk-tag" :class="'is-' + levelOf(g.head.species)">
              {{ levelOf(g.head.species) === 'high' ? '高危果鸟' : LEVEL_META[levelOf(g.head.species)].label }}
            </text>
          </view>
          <text class="meta mono">{{ shortTime(g.head.at) }} · {{ g.head.site }} · 录像 {{ g.head.video_time.toFixed(1) }}s · 置信 {{ Math.round(g.head.confidence * 100) }}%</text>
          <text class="eco-line">{{ ecoSummary(g.head.species) }}</text>
        </view>
      </view>
      <view class="loop mono">
        <text class="done">1 AI检出 ✓</text>
        <text class="cur">2 待确认 ●</text>
        <text>3 声光驱离</text>
        <text>4 归档</text>
      </view>
      <view class="acts" @click.stop>
        <text class="main" @click.stop="host.quickRepel(g.head.id, g.items.slice(1).map(x => x.id))">{{ repelLabel(g.head.species, g.items.length) }}</text>
        <text class="fp" @click.stop="host.openFeedback(g.head)">误报</text>
        <text @click.stop="host.run(() => host.requestIgnoreMany(g.items.map(x => x.id)))">{{ g.items.length > 1 ? `忽略(${g.items.length})` : '忽略' }}</text>
      </view>
    </view>

    <view v-for="a in processing" :key="'p-' + a.id" class="acard is-run" @click="host.openAlarm(a)">
      <view class="card-body">
        <image v-if="a.snapshot" class="snap" :src="store.media('captures/' + a.snapshot)" mode="aspectFill" />
        <view v-else class="snap snap--empty"><text class="mono">CAM</text></view>
        <view class="info">
          <view class="r1">
            <text class="sp">{{ a.species }}</text>
            <text class="x mono">×{{ a.count }}</text>
            <text class="risk-tag is-run">执行中</text>
          </view>
          <text class="meta mono">{{ shortTime(a.at) }} · {{ a.site }}</text>
          <text class="meta mono">{{ activeOf(a) }}</text>
        </view>
      </view>
      <view class="loop mono">
        <text class="done">1 AI检出 ✓</text>
        <text class="done">2 已确认 ✓</text>
        <text class="cur">3 驱离中 ●</text>
        <text>4 归档</text>
      </view>
    </view>

    <view v-if="!pendingGroups.length && !processing.length && !loading && !error" class="acard is-empty">
      <text class="sp">{{ filtered ? '该鸟种暂无进行中告警' : '当前无待确认鸟情告警' }}</text>
      <text class="meta">历史处置记录见下方</text>
    </view>
  </view>

  <!-- 历史处置 -->
  <view class="alw-sec"><text class="b">历史处置</text><text class="s">已处理 / 已忽略</text></view>
  <view v-for="a in history" :key="'h-' + a.id" class="alw-ticket" @click="host.openAlarm(a)">
    <image v-if="a.snapshot" class="alw-ticket__snap" :src="store.media('captures/' + a.snapshot)" mode="aspectFill" />
    <view class="mid">
      <text class="t">{{ a.species }} ×{{ a.count }}<text v-if="a.feedback_reason" class="fp-tag"> · 误报({{ feedbackReasonLabel(a.feedback_reason) }})</text></text>
      <text class="m mono">{{ shortTime(a.at) }} · 置信 {{ Math.round(a.confidence * 100) }}%</text>
    </view>
    <text class="st" :class="{ dim: a.status === 'ignored' }">{{ names(a.status) }}</text>
    <text class="chev">›</text>
  </view>
  <text v-if="!history.length && !loading && !error" class="alw-feedback">{{ filtered ? '该鸟种暂无历史处置记录' : '暂无历史处置记录' }}</text>
  <button v-if="filtered && hasMore" class="alw-more" :disabled="loading" @click="load(true)">{{ loading ? '加载中…' : '加载更早的该鸟种告警' }}</button>
</template>

<style scoped>
.alw-head{display:flex;justify-content:space-between;align-items:flex-end;gap:8px;padding:6px 2px 4px}
.alw-head>view{display:flex;flex-direction:column;gap:2px}
.eyebrow{font-size:8.5px;letter-spacing:1.8px;color:#265943;font-weight:900}
.title{font-size:19px;font-weight:900;letter-spacing:2px;color:#163327}
.alw-head .cnt{border:2px solid #163327;background:var(--surface-card);color:#163327;font-size:9.5px;font-weight:900;letter-spacing:1px;padding:4px 9px;box-shadow:2px 2px 0 var(--shadow-ink)}
.alw-head .cnt.hot{background:#c93135;color:#fff}

.alw-filter{display:flex;justify-content:space-between;align-items:center;gap:8px;padding:8px 10px;border:2px solid #163327;background:var(--surface-card);box-shadow:3px 3px 0 var(--shadow-ink)}
.alw-filter .ft{font-size:11px;font-weight:900;color:#163327;min-width:0;overflow-wrap:anywhere}
.alw-filter .fc{font-size:10px;font-weight:900;color:#c93135;text-decoration:underline;cursor:pointer;flex-shrink:0}
.alw-feedback{display:block;padding:6px 2px;font-size:10px;color:var(--ink-400)}
.alw-feedback.err{color:#c93135;font-weight:700}
.alw-feedback .retry{text-decoration:underline;cursor:pointer}

.alw-batch{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:7px 10px;border:2px solid #163327;background:var(--surface-card);box-shadow:2px 2px 0 var(--shadow-ink)}
.alw-batch__info{font-size:9.5px;font-weight:800;color:var(--ink-600);min-width:0}
.alw-batch__btns{display:flex;gap:6px;flex-shrink:0}
.alw-batch__btn{font-size:10px;font-weight:900;border:1.5px solid #163327;padding:3px 8px;background:var(--surface-card);color:#163327;cursor:pointer}
.alw-batch__btn.main{background:#1b4332;color:#c8e858}

/* 分级告警卡片 */
.alw-list{display:flex;flex-direction:column;gap:10px}
.acard{
  background:var(--surface-card);
  border:2px solid #163327;
  border-left:6px solid #e09f24;
  box-shadow:3px 3px 0 var(--shadow-ink);
  padding:10px;
  display:flex;
  flex-direction:column;
  gap:8px;
  cursor:pointer;
}
.acard.is-high{border-left-color:#c93135}
.acard.is-low{border-left-color:#265943}
.acard.is-run{border-left-color:#c8e858}
.acard.is-empty{border-left:2px solid #163327;border-style:dashed;box-shadow:none;cursor:default;padding:16px 12px}

.card-body{display:flex;gap:10px;align-items:center}
.snap{width:76px;height:76px;border:2px solid #163327;flex-shrink:0;background:#12241b}
.snap--empty{display:flex;align-items:center;justify-content:center;color:#c8e858;font-size:10px;font-weight:900}
.info{flex:1;min-width:0;display:flex;flex-direction:column;gap:4px}
.r1{display:flex;align-items:center;flex-wrap:wrap;gap:5px;min-width:0}
.sp{font-size:15px;font-weight:900;color:#163327;min-width:0;overflow-wrap:anywhere}
.x{font-size:10px;font-weight:900;background:#1b4332;color:#c8e858;padding:1px 6px;flex-shrink:0}
.burst{font-size:9px;font-weight:900;background:#fdeeee;color:#c93135;border:1.5px solid #c93135;padding:0 5px;flex-shrink:0}
.risk-tag{margin-left:auto;font-size:9px;font-weight:900;padding:2px 7px;background:#e09f24;color:#0f291e;flex-shrink:0}
.risk-tag.is-high{background:#c93135;color:#fff}
.risk-tag.is-low{background:#e5eee8;color:#1b4332;border:1px solid #265943}
.risk-tag.is-run{background:#c8e858;color:#0f291e;border:1.5px solid #163327}
.meta{display:block;font-size:9.5px;color:var(--ink-500);overflow-wrap:anywhere}
.eco-line{display:inline-block;align-self:flex-start;font-size:9.5px;font-weight:800;color:#265943;background:#e5eee8;padding:2px 6px}

.loop{display:flex;border:1.5px solid #163327;background:#f2f5ee}
.loop text{flex:1;text-align:center;font-size:8.5px;font-weight:800;padding:3px 2px;color:var(--ink-400);border-right:1px solid #163327}
.loop text:last-child{border-right:0}
.loop text.done{color:#163327;background:var(--surface-card)}
.loop text.cur{background:#c8e858;color:#0f291e;font-weight:900}

.acts{display:flex;gap:7px}
.acts text{flex:0.55;text-align:center;font-size:11px;font-weight:800;border:2px solid #163327;padding:8px 0;cursor:pointer;background:var(--surface-card);color:#163327}
.acts .fp{background:#e5eee8;color:#1b4332}
.acts .main{flex:1.25;background:#1b4332;color:#c8e858;font-weight:900}
.fp-tag{font-size:9.5px;color:#c93135;font-weight:800}

/* 历史处置 */
.alw-sec{display:flex;justify-content:space-between;align-items:center;gap:8px;margin-top:6px}
.alw-sec .b{font-size:12.5px;font-weight:900;letter-spacing:1.5px;color:#163327}
.alw-sec .s{font-size:9.5px;color:var(--ink-400)}
.alw-ticket{display:flex;align-items:center;gap:9px;border:2px solid #163327;border-left-style:dashed;background:var(--surface-card);box-shadow:3px 3px 0 var(--shadow-ink);padding:7px 10px;cursor:pointer}
.alw-ticket__snap{width:38px;height:38px;border:1.5px solid #163327;flex-shrink:0}
.alw-ticket .mid{flex:1;min-width:0}
.alw-ticket .t{display:block;font-size:12px;font-weight:900;color:#163327}
.alw-ticket .m{display:block;font-size:9px;color:var(--ink-400);margin-top:2px}
.alw-ticket .st{flex-shrink:0;font-size:9px;font-weight:900;border:1.5px solid #163327;padding:1px 6px;color:#1b4332;background:#e5eee8}
.alw-ticket .st.dim{border-color:var(--ink-400);color:var(--ink-400);background:var(--surface-card)}
.alw-ticket .chev{color:var(--ink-400);font-weight:900}
.alw-more{border:2px solid #163327;border-radius:0;background:var(--surface-card);padding:9px;color:#163327;font-size:11px;font-weight:800}
</style>
