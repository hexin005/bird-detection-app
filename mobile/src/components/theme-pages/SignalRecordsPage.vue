<script setup lang="ts">
// 青禾现代生态风 · 观测档案（功能 100% 保持不变）：
// 顶部双分段切换（观测时间轴 / 视频档案）+ 胶囊按日筛选 + 轻量统计条 + 按日归拢白卡。
import { computed, ref, watch } from 'vue'
import { useHost, clock, names } from '../host/hostContext'
import VideoLibrary from '../VideoLibrary.vue'
import RecordsDateFilter from '../host/RecordsDateFilter.vue'
import type { Alarm, Event } from '../../types'

const host = useHost()
const view = ref<'timeline' | 'archive'>(host.archiveTask ? 'archive' : 'timeline')
watch(() => host.archiveTask, task => { if (task) view.value = 'archive' })

type TimelineRow = { key: string; at: number; message: string; ref: string; alarm?: Alarm }
function alarmOf(refId: string): Alarm | undefined {
  return host.s?.alarms.find(a => a.id === refId)
}

const dateEvents = ref<Event[]>([])
const dateLoading = ref(false)
const dateEnd = ref(false)
const dateError = ref('')
let dateVersion = 0
async function loadDate(reset = false) {
  const day = host.recordDate
  if (!day) return
  const version = ++dateVersion
  if (reset) { dateEvents.value = []; dateEnd.value = false }
  dateLoading.value = true
  dateError.value = ''
  try {
    const query = new URLSearchParams({
      day, offset_minutes: String(-new Date().getTimezoneOffset()),
      offset: String(dateEvents.value.length),
    })
    const result = await host.store.request<{ items: Event[]; has_more: boolean }>('/history/detection-day?' + query)
    if (version !== dateVersion) return
    dateEvents.value = [...dateEvents.value, ...result.items]
    dateEnd.value = !result.has_more
  } catch (error) {
    if (version === dateVersion) dateError.value = (error as Error).message
  } finally {
    if (version === dateVersion) dateLoading.value = false
  }
}
watch(() => host.recordDate, day => {
  dateVersion++
  visible.value = 20
  dateEvents.value = []
  dateEnd.value = false
  dateError.value = ''
  if (day) void loadDate(true)
})

const allRows = computed<TimelineRow[]>(() => {
  if (host.recordDate) return dateEvents.value.map(e => ({
    key: String(e.id), at: e.at, message: e.message, ref: e.ref_id, alarm: alarmOf(e.ref_id),
  }))
  const rows: TimelineRow[] = []
  for (const g of host.groupedEvents) {
    if (g.kind !== 'detection') continue
    rows.push({ key: g.key, at: g.at, message: g.title, ref: g.ref, alarm: alarmOf(g.ref) })
  }
  return rows
})

const visible = ref(20)
const shownRows = computed(() => allRows.value.slice(0, visible.value))
const dayBuckets = computed(() => {
  const now = new Date(), today = `${now.getFullYear()}-${now.getMonth()}-${now.getDate()}`
  const buckets: { label: string; today: boolean; rows: TimelineRow[] }[] = []
  for (const row of shownRows.value) {
    const d = new Date(row.at * 1000)
    const key = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`
    const label = key === today ? `${d.getMonth() + 1}月${d.getDate()}日 · 今天` : `${d.getMonth() + 1}月${d.getDate()}日`
    const last = buckets[buckets.length - 1]
    if (last && last.label === label) last.rows.push(row)
    else buckets.push({ label, today: key === today, rows: [row] })
  }
  return buckets
})
const hasHiddenRows = computed(() => visible.value < allRows.value.length)
const canLoadMore = computed(() => hasHiddenRows.value || (host.recordDate ? !dateEnd.value : !host.detectionEnd))
function loadMore() {
  if (host.recordDate) {
    if (hasHiddenRows.value) { visible.value += 20; return }
    if (!dateLoading.value && !dateEnd.value) { void loadDate().then(() => { visible.value += 20 }) }
    return
  }
  if (hasHiddenRows.value) { visible.value += 20; return }
  if (!host.detectionEnd) { void host.run(host.loadDetectionHistory).then(() => { visible.value += 20 }) }
}
function openRow(ref: string, at: number) {
  void host.inspectEvent({ id: 0, kind: 'detection', ref_id: ref, at, message: '' })
}
</script>

<template>
  <!-- 顶部标题 + 日期筛选 -->
  <view class="rec-head">
    <view>
      <text class="rec-ttl">观测档案</text>
      <text class="rec-sub">按日鸟情时间轴与视频档案回放</text>
    </view>
    <RecordsDateFilter v-if="view === 'timeline'" />
  </view>

  <!-- 双分段切换 -->
  <view class="rec-seg">
    <text :class="{ on: view === 'timeline' }" @click="view = 'timeline'">观测时间轴</text>
    <text :class="{ on: view === 'archive' }" @click="view = 'archive'">
      视频档案<text v-if="host.recordsSummary?.tasks_total != null"> ({{ host.recordsSummary.tasks_total }})</text>
    </text>
  </view>

  <!-- 轻量汇总条 -->
  <view class="rec-sum">
    <view class="rec-sum__cell">
      <text class="l">今日监测</text>
      <text class="v mono">{{ host.recordsSummary ? `${host.recordsSummary.today_tasks} 场 · ${host.recordsSummary.today_birds} 只` : '—' }}</text>
    </view>
    <view class="rec-sum__cell">
      <text class="l">累计归档</text>
      <text class="v mono">{{ host.recordsSummary ? `${host.recordsSummary.tasks_total} 场 · ${host.recordsSummary.birds_total} 只` : '—' }}</text>
    </view>
  </view>

  <!-- 视图一：按日时间轴 -->
  <template v-if="view === 'timeline'">
    <template v-for="d in dayBuckets" :key="d.label">
      <view class="rec-day">
        <text class="b">{{ d.label }}</text>
        <text class="s">共 {{ d.rows.length }} 条鸟情发现</text>
      </view>
      <view class="rec-card">
        <view v-for="r in d.rows" :key="r.key" class="rec-row" @click="openRow(r.ref, r.at)">
          <text class="rec-time mono">{{ clock(r.at) }}</text>
          <view class="rec-mid">
            <text class="rec-t">{{ r.alarm ? `监测到 ${r.alarm.species} ×${r.alarm.count}` : r.message }}</text>
            <text class="rec-m mono">
              {{ r.alarm ? `${r.alarm.site} · 置信 ${Math.round(r.alarm.confidence * 100)}% · 片段 ${r.alarm.video_time.toFixed(1)}s` : '点击查看事件详情' }}
            </text>
          </view>
          <text class="rec-st" :class="{ hot: r.alarm?.status === 'new' }">
            {{ r.alarm ? names(r.alarm.status) : '详情' }} ›
          </text>
        </view>
      </view>
    </template>

    <view v-if="!allRows.length && !dateLoading && !dateError" class="rec-empty">
      <text class="t">{{ host.recordDate ? '该日暂无鸟情发现' : '暂无鸟情发现记录' }}</text>
      <text class="s">{{ host.recordDate ? '点右上角日期胶囊清除筛选即可查看全部' : '从监控页开始检测后，鸟情发现将按日自动归档在此' }}</text>
    </view>
    <text v-if="dateLoading || dateError" class="rec-note">{{ dateLoading ? '正在读取该日记录…' : `读取失败：${dateError}` }}</text>
    <button v-if="canLoadMore" class="qh-btn qh-btn--secondary rec-more" :disabled="host.store.busy || dateLoading" @click="loadMore">
      {{ dateError ? '重试加载' : '加载更多 ▾' }}
    </button>
    <text class="rec-note">点击条目查详情与回放 · 切至「视频档案」按录像与鸟类浏览</text>
  </template>

  <!-- 视图二：视频档案（复用 VideoLibrary） -->
  <template v-else>
    <VideoLibrary :key="host.archiveNonce" :initial-task="host.archiveTask" :initial-time="host.archiveTime" />
  </template>
</template>

<style scoped>
.rec-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; padding: 2px 2px 2px; }
.rec-head > view { display: flex; flex-direction: column; gap: 2px; }
.rec-ttl { font-size: 16px; font-weight: 900; color: #133124; }
.rec-sub { font-size: 10.5px; color: #6f877b; }

.rec-seg {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 4px;
  padding: 4px;
  background: #dde8df;
  border-radius: 10px;
  border: 1px solid #c5d6c9;
}
.rec-seg > text {
  height: 32px;
  border-radius: 7px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 11.5px;
  font-weight: 900;
  color: #4a6357;
  cursor: pointer;
}
.rec-seg > text.on { background: #1b4332; color: #c8e858; }

.rec-sum {
  display: grid;
  grid-template-columns: 1fr 1fr;
  background: #ffffff;
  border: 1.5px solid #c9d8ce;
  border-radius: 12px;
  overflow: hidden;
  box-shadow: 0 2px 6px rgba(19, 49, 36, 0.04);
}
.rec-sum__cell {
  padding: 9px 11px;
  border-right: 1px solid #e6eee8;
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 4px;
}
.rec-sum__cell:last-child { border-right: none; }
.rec-sum__cell .l { font-size: 10.5px; font-weight: 700; color: #5c7569; }
.rec-sum__cell .v { font-size: 12px; font-weight: 900; color: #133124; }

.rec-day { display: flex; justify-content: space-between; align-items: center; padding: 4px 2px 0; }
.rec-day .b { font-size: 12px; font-weight: 900; color: #133124; }
.rec-day .s { font-size: 10px; color: #7c9287; }

.rec-card {
  background: #ffffff;
  border: 1.5px solid #c9d8ce;
  border-radius: 12px;
  box-shadow: 0 2px 8px rgba(19, 49, 36, 0.05);
  overflow: hidden;
}
.rec-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 12px;
  border-bottom: 1px solid #eaf1ec;
  cursor: pointer;
}
.rec-row:last-child { border-bottom: none; }
.rec-time {
  width: 46px;
  padding: 4px 0;
  border-radius: 6px;
  background: #edf3ec;
  color: #1b4332;
  font-size: 10.5px;
  font-weight: 900;
  text-align: center;
  flex-shrink: 0;
}
.rec-mid { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.rec-t { font-size: 12px; font-weight: 900; color: #162920; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.rec-m { font-size: 9.5px; color: #7c9287; }
.rec-st { font-size: 10px; font-weight: 800; padding: 2px 8px; border-radius: 99px; background: #e9f5ec; color: #1b4332; flex-shrink: 0; }
.rec-st.hot { background: #fef2f2; color: #c93135; }

.rec-empty {
  background: #fff;
  border: 1.5px dashed #c5d6ca;
  border-radius: 12px;
  padding: 22px 14px;
  text-align: center;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.rec-empty .t { font-size: 13px; font-weight: 900; color: #133124; }
.rec-empty .s { font-size: 10.5px; color: #6f877b; }
.rec-more { width: 100%; }
.rec-note { display: block; text-align: center; font-size: 9.5px; color: #7c9287; padding: 4px 4px 8px; line-height: 1.5; }
</style>
