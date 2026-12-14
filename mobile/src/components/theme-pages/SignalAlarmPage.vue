<script setup lang="ts">
// C 告警「挂牌告警墙」:待处理上挂杆挂牌(牌内联驱离/忽略),执行中挂黄章牌;
// 物种筛选复用 AlarmSpeciesPicker,图鉴「查看该鸟告警」→ host.alarmSpecies 过滤直达。
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useHost, names, shortTime } from '../host/hostContext'
import AlarmSpeciesPicker from '../host/AlarmSpeciesPicker.vue'
import OdometerNum from '../host/OdometerNum.vue'
import { useOrchard } from '../../store'
import { groupAlarms } from '../../utils/alarmGroups'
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
onMounted(() => { if (host.alarmSpecies) void load() })
onBeforeUnmount(() => { ++sequence })

function activeOf(a: Alarm): string {
  return host.store.active && host.store.active.alarm_id === a.id ? '信号升空 · 剩余 ' + Math.max(0, host.remaining) + 's' : '双模联挂执行中'
}

/* 点击挂牌 = 轻推一下:单次阻尼 nudge,480ms 后回静(不永动) */
const nudgedId = ref('')
let nudgeTimer: ReturnType<typeof setTimeout> | undefined
function nudge(id: string) {
  nudgedId.value = ''
  requestAnimationFrame(() => { nudgedId.value = id })
  clearTimeout(nudgeTimer)
  nudgeTimer = setTimeout(() => { nudgedId.value = '' }, 520)
}
onBeforeUnmount(() => clearTimeout(nudgeTimer))
</script>

<template>
  <view class="alw-head">
    <view><text class="eyebrow">SIGNAL WALL</text><text class="title">挂牌告警墙</text></view>
    <text class="tag" :class="{ hot: pendingCount > 0 }">待处理 <OdometerNum :value="pendingCount" /></text>
  </view>

  <!-- 图鉴跳转来的筛选提示 -->
  <view v-if="filtered" class="alw-filter">
    <text class="ft">正在查看 · {{ host.alarmSpecies }}</text>
    <text class="fc" @click="host.alarmSpecies = ''">清除筛选 ×</text>
  </view>
  <text v-if="filtered && loading && !items.length" class="alw-feedback">正在读取该鸟种告警…</text>
  <text v-if="filtered && error" class="alw-feedback err">告警读取失败：{{ error }} <text class="retry" @click="load()">重试</text></text>

  <AlarmSpeciesPicker />

  <!-- 批量操作条:多条待处理时提供合并计数与一键全部忽略/批量驱离 -->
  <view v-if="pending.length >= 2" class="alw-batch">
    <text class="alw-batch__info mono">共 {{ pending.length }} 报 · 归并 {{ pendingGroups.length }} 个鸟群事件</text>
    <view class="alw-batch__btns">
      <text class="alw-batch__btn main" @click="host.quickRepel(pendingGroups[0].head.id, pendingGroups[0].items.slice(1).map(x => x.id))">驱离首组</text>
      <text class="alw-batch__btn" @click="host.run(() => host.requestIgnoreMany(pending.map(a => a.id)))">全部忽略</text>
    </view>
  </view>

  <!-- 挂杆 + 挂牌墙 -->
  <view class="alw-rail"/>
  <view class="alw-wall">
    <view v-for="(g, i) in pendingGroups" :key="g.key" class="hang" :class="{ 'is-nudged': nudgedId === g.key }">
      <view class="string"/>
      <view class="tag" :class="{ alt: i % 2 === 1 }" @click="nudge(g.key); host.openAlarm(g.head)">
        <view class="card-body">
          <image v-if="g.head.snapshot" class="snap" :src="store.media('captures/' + g.head.snapshot)" mode="aspectFill"/>
          <view v-else class="snap snap--empty"><text class="mono">CAM</text></view>
          <view class="info">
            <view class="r1">
              <text class="sp">{{ g.head.species }}</text>
              <text class="x mono">×{{ g.peak }}</text>
              <text v-if="g.items.length > 1" class="burst mono">连续{{ g.items.length }}报</text>
              <text class="st">待处理</text>
            </view>
            <text class="meta mono">{{ shortTime(g.head.at) }} · {{ g.head.site }}</text>
            <text class="meta mono">录像 {{ g.head.video_time.toFixed(1) }}s · 置信 {{ Math.round(g.head.confidence * 100) }}%</text>
          </view>
        </view>
        <!-- 四段闭环状态条:检测 → 确认 → 驱离 → 归档 -->
        <view class="loop mono">
          <text class="done">1 检测 ✓</text>
          <text class="cur">2 待确认 ●</text>
          <text>3 驱离</text>
          <text>4 归档</text>
        </view>
        <view class="acts" @click.stop>
          <text class="main" @click.stop="host.quickRepel(g.head.id, g.items.slice(1).map(x => x.id))">▶ {{ g.items.length > 1 ? '整组驱离' : '升旗驱离' }}</text>
          <text @click.stop="host.run(() => host.requestIgnoreMany(g.items.map(x => x.id)))">{{ g.items.length > 1 ? `整组忽略(${g.items.length})` : '忽略' }}</text>
        </view>
      </view>
    </view>
    <view v-for="a in processing" :key="'p-' + a.id" class="hang" :class="{ 'is-nudged': nudgedId === a.id }">
      <view class="string"/>
      <view class="tag" :class="{ alt: pendingGroups.length % 2 === 0 }" @click="nudge(a.id); host.openAlarm(a)">
        <view class="card-body">
          <image v-if="a.snapshot" class="snap" :src="store.media('captures/' + a.snapshot)" mode="aspectFill"/>
          <view v-else class="snap snap--empty"><text class="mono">CAM</text></view>
          <view class="info">
            <view class="r1">
              <text class="sp">{{ a.species }}</text>
              <text class="x mono">×{{ a.count }}</text>
              <text class="st run">执行中</text>
            </view>
            <text class="meta mono">{{ shortTime(a.at) }} · {{ a.site }}</text>
            <text class="meta mono">{{ activeOf(a) }}</text>
          </view>
        </view>
        <view class="loop mono">
          <text class="done">1 检测 ✓</text>
          <text class="done">2 已确认 ✓</text>
          <text class="cur">3 驱离中 ●</text>
          <text>4 归档</text>
        </view>
      </view>
    </view>
    <view v-if="!pendingGroups.length && !processing.length && !loading && !error" class="hang">
      <view class="string"/>
      <view class="tag empty"><text class="sp">{{ filtered ? '该鸟种暂无进行中告警' : '无进行中告警' }}</text><text class="meta">历史处置见下方工单</text></view>
    </view>
  </view>

  <!-- 历史处置:撕票工单 -->
  <view class="alw-sec"><text class="b">历史处置</text><text class="s">已处理 / 已忽略</text></view>
  <view v-for="a in history" :key="'h-' + a.id" class="alw-ticket" @click="host.openAlarm(a)">
    <image v-if="a.snapshot" class="alw-ticket__snap" :src="store.media('captures/' + a.snapshot)" mode="aspectFill"/>
    <view class="mid">
      <text class="t">{{ a.species }} ×{{ a.count }}</text>
      <text class="m mono">{{ shortTime(a.at) }} · 置信 {{ Math.round(a.confidence * 100) }}%</text>
    </view>
    <text class="st" :class="{ dim: a.status === 'ignored' }">{{ names(a.status) }}</text>
    <text class="chev">›</text>
  </view>
  <text v-if="!history.length && !loading && !error" class="alw-feedback">{{ filtered ? '该鸟种暂无历史处置记录' : '暂无历史处置记录' }}</text>
  <button v-if="filtered && hasMore" class="alw-more" :disabled="loading" @click="load(true)">{{ loading ? '加载中…' : '加载更早的该鸟种告警' }}</button>

</template>

<style scoped>
/* ===== 头部 ===== */
.alw-head{display:flex;justify-content:space-between;align-items:center;gap:8px;padding:14px 16px 8px}
.alw-head>view{display:flex;flex-direction:column;gap:3px}
.eyebrow{font-size:8.5px;letter-spacing:2px;color:var(--ink-400);font-weight:700}
.title{font-size:19px;font-weight:900;letter-spacing:3px;color:var(--ink-900)}
.alw-head .tag{border:2px solid var(--ink-900);background:var(--surface-card);color:var(--ink-900);font-size:9px;font-weight:900;letter-spacing:1px;padding:4px 9px;box-shadow:2px 2px 0 var(--shadow-ink)}
/* 头部计数牌复用 .tag 类名:排除挂牌墙的打孔/倾斜/悬挂修饰 */
.alw-head .tag{transform:none;position:static;cursor:default}
.alw-head .tag::before{display:none}
.alw-head .tag.hot{background:#d3212c;border-color:#d3212c;color:#fff}
/* 筛选提示 */
.alw-filter{display:flex;justify-content:space-between;align-items:center;gap:8px;margin:0 16px 8px;padding:8px 10px;border:2px solid var(--ink-900);background:var(--surface-card);box-shadow:3px 3px 0 var(--shadow-ink)}
.alw-filter .ft{font-size:11px;font-weight:900;color:var(--ink-900);min-width:0;overflow-wrap:anywhere}
.alw-filter .fc{font-size:10px;font-weight:900;color:#d3212c;text-decoration:underline;cursor:pointer;flex-shrink:0}
.alw-feedback{display:block;margin:2px 16px;padding:6px 2px;font-size:10px;color:var(--ink-400)}
.alw-feedback.err{color:#d3212c;font-weight:700}
.alw-feedback .retry{text-decoration:underline;cursor:pointer}
/* 批量操作条 */
.alw-batch{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:4px 14px 6px;padding:7px 10px;border:2px solid var(--ink-900);background:var(--surface-card);box-shadow:2px 2px 0 var(--shadow-ink)}
.alw-batch__info{font-size:9.5px;font-weight:800;color:var(--ink-700);min-width:0}
.alw-batch__btns{display:flex;gap:6px;flex-shrink:0}
.alw-batch__btn{font-size:10px;font-weight:900;border:1.5px solid var(--ink-900);padding:3px 8px;background:var(--surface-card);color:var(--ink-900);cursor:pointer}
.alw-batch__btn.main{background:var(--ink-900);color:#f5c400}
/* 挂杆 + 挂牌 */
.alw-rail{margin:8px 14px 0;height:6px;background:var(--ink-900)}
.alw-wall{padding:0 18px;position:relative}
.hang{margin:0 -4px 14px;position:relative;transform-origin:50% -8px;animation:qhHangDrop 720ms cubic-bezier(.3,.7,.4,1) both}
.hang.is-nudged{animation:qhNudge 480ms cubic-bezier(.3,.7,.4,1) both}
.hang .string{width:0;height:16px;border-left:2px dashed var(--ink-900);margin:0 auto}
.tag{background:var(--surface-card);border:2px solid var(--ink-900);box-shadow:4px 5px 0 var(--shadow-ink);position:relative;padding:16px 11px 11px;transform:rotate(-.5deg);cursor:pointer}
.tag.alt{transform:rotate(.5deg)}
.tag::before{content:'';position:absolute;left:50%;top:4px;transform:translateX(-50%);width:10px;height:10px;border-radius:50%;background:var(--surface-canvas);border:2px solid var(--ink-900)}
.card-body{display:flex;gap:10px;align-items:center}
.snap{width:76px;height:76px;border:2px solid var(--ink-900);flex-shrink:0;background:#191919}
.snap--empty{display:flex;align-items:center;justify-content:center;color:#f5c400;font-size:10px;font-weight:900}
.info{flex:1;min-width:0;display:flex;flex-direction:column;gap:3px}
.tag .r1{display:flex;align-items:center;flex-wrap:wrap;gap:5px;min-width:0}
.tag .sp{font-size:15px;font-weight:900;letter-spacing:1px;color:var(--ink-900);min-width:0;overflow-wrap:anywhere}
.tag .x{font-size:10.5px;font-weight:700;background:var(--ink-900);color:#f5c400;padding:1px 6px;flex-shrink:0}
.tag .burst{font-size:9.5px;font-weight:900;background:#f5c400;color:#191919;border:1.5px solid var(--ink-900);padding:0 5px;flex-shrink:0}
.tag .st{margin-left:auto;font-size:9.5px;font-weight:900;border:2px solid var(--ink-900);padding:1px 7px;transform:rotate(-3deg);background:#d3212c;border-color:#d3212c;color:#fff;flex-shrink:0}
.tag .st.run{background:#f5c400;border-color:var(--ink-900);color:var(--ink-900)}
.tag .meta{display:block;font-size:9.5px;color:var(--ink-500);letter-spacing:.4px;overflow-wrap:anywhere}
/* 四段闭环状态条 */
.loop{display:flex;margin-top:9px;border:1.5px solid var(--ink-900);background:var(--surface-sunken)}
.loop text{flex:1;text-align:center;font-size:8.5px;font-weight:800;padding:3px 2px;color:var(--ink-400);border-right:1px solid var(--ink-900)}
.loop text:last-child{border-right:0}
.loop text.done{color:var(--ink-900);background:var(--surface-card)}
.loop text.cur{background:#f5c400;color:#191919;font-weight:900}
.tag .acts{display:flex;gap:8px;margin-top:8px}
.tag .acts text{flex:1;text-align:center;font-size:11px;font-weight:900;border:2px solid var(--ink-900);padding:8px 0;cursor:pointer;background:var(--surface-card);color:var(--ink-900)}
.tag .acts .main{background:var(--ink-900);color:#f5c400}
.tag.empty{cursor:default}
.tag.empty .sp{font-size:13px;color:var(--ink-400)}
/* 历史工单 */
.alw-sec{display:flex;justify-content:space-between;align-items:center;gap:8px;margin:14px 14px 8px}
.alw-sec .b{font-size:12.5px;font-weight:900;letter-spacing:2px;color:var(--ink-900)}
.alw-sec .s{font-size:9px;color:var(--ink-400)}
.alw-ticket{display:flex;align-items:center;gap:9px;border:2px solid var(--ink-900);border-left-style:dashed;background:var(--surface-card);box-shadow:3px 3px 0 var(--shadow-ink);margin:0 14px 8px;padding:7px 11px;cursor:pointer}
.alw-ticket__snap{width:38px;height:38px;border:1.5px solid var(--ink-900);flex-shrink:0}
.alw-ticket .mid{flex:1;min-width:0}
.alw-ticket .t{display:block;font-size:12px;font-weight:900;color:var(--ink-900)}
.alw-ticket .m{display:block;font-size:8.5px;color:var(--ink-400);margin-top:2px}
.alw-ticket .st{flex-shrink:0;font-size:9px;font-weight:900;border:2px solid var(--ink-900);padding:1px 6px;transform:rotate(-2deg);color:var(--ink-900)}
.alw-ticket .st.dim{border-color:var(--ink-400);color:var(--ink-400)}
.alw-ticket .chev{color:var(--ink-400);font-weight:900}
.alw-more{margin:6px 14px;border:2px solid var(--ink-900);background:var(--surface-card);padding:9px;color:var(--ink-900);font-size:11px;font-weight:800}
</style>
