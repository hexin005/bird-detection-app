<script setup lang="ts">
// 青禾护果 · 方案 A 三段式果园指挥台：
// 区块 1：AI 实时识鸟主视窗（融合监测状态、预警分级入口、视频/抓拍与单行操作按钮）
// 区块 2：鸟情响应 + 声光驱离 + 轻量今日 3 指标合一卡
// 区块 3：精简果园农情摘要卡（完整 3 日预报与农事策略收进底部抽屉）
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useHost, shortTime, modeCn, alarmDiagText } from '../host/hostContext'
import { useWorkspace } from '../host/useWorkspace'
import { useOrchard } from '../../store'
import { SPECIES_GUIDE, LEVEL_META } from '../../data/speciesGuide'
import VideoPlayer from '../VideoPlayer.vue'
import OdometerNum from '../host/OdometerNum.vue'
import OrchardAdvisorCard from '../OrchardAdvisorCard.vue'
import type { LibraryDetail, Stats } from '../../types'

const host = useHost()
const store = useOrchard()
const ws = useWorkspace(store)

const stats = ref<Stats | null>(null)
const levelModal = ref(false)
const disconnected = computed(() => host.store.connection !== '实时连接')
const pendingCount = computed(() => host.s?.counts.pending || 0)
const level = computed(() => pendingCount.value >= 3 ? 3 : pendingCount.value >= 2 ? 2 : pendingCount.value >= 1 ? 1 : 0)

const canRepel = computed(() => !host.store.busy && !host.offline && !host.store.active)
const tags = computed(() => (host.s?.alarms || []).filter(a => a.status === 'new' || a.status === 'processing').slice(0, 3))
const latest = computed(() => tags.value[0] ?? null)
const heroShot = computed(() => (latest.value ?? host.s?.alarms?.[0] ?? null))

const latestGuide = computed(() => {
  const sp = latest.value?.species
  return sp ? SPECIES_GUIDE.find(item => item.name === sp) ?? null : null
})

const statusPillText = computed(() => {
  if (disconnected.value) return '连接重连中'
  if (pendingCount.value > 0) return `${pendingCount.value} 条待确认 ›`
  return '观测平稳 ›'
})

const todayTotal = computed(() => stats.value
  ? stats.value.breakdown.new + stats.value.breakdown.processing + stats.value.breakdown.handled + stats.value.breakdown.ignored
  : 0)

async function loadStats() {
  try { stats.value = await store.request<Stats>('/stats?range=today') } catch { /* 观测带显示 0 */ }
}

let statsTimer = 0
function scheduleStats() {
  clearTimeout(statsTimer)
  statsTimer = setTimeout(() => { void loadStats() }, 800) as unknown as number
}
watch(() => JSON.stringify([host.s?.counts.total, host.s?.counts.completed, host.s?.counts.pending]), scheduleStats)
onMounted(() => {
  void loadStats()
  document.addEventListener('visibilitychange', scheduleStats)
})
onBeforeUnmount(() => {
  clearTimeout(statsTimer)
  document.removeEventListener('visibilitychange', scheduleStats)
})

// 本次检测汇总卡（一检一记）
const summary = ref<LibraryDetail | null>(null)
const freshTask = ref('')
const showSummary = computed(() =>
  !!freshTask.value && freshTask.value === ws.monitor.value?.task_id &&
  !!ws.monitor.value?.result_ready && ws.sameVideo.value)
const totalBirds = computed(() => summary.value?.species.reduce((n, s) => n + s.peak_count, 0) ?? 0)
const noAlarmHint = computed(() => summary.value && !summary.value.alarms.length ? alarmDiagText(summary.value.alarm_diag) : '')
watch(() => ws.monitor.value?.status, st => {
  const task = ws.monitor.value?.task_id
  if ((st === 'ended' || st === 'stopped') && task && task !== freshTask.value) {
    freshTask.value = task; summary.value = null
    void store.request<LibraryDetail>('/library/' + task).then(d => { summary.value = d }).catch(() => { summary.value = null })
  }
})
function goRecord() {
  const task = ws.monitor.value?.task_id
  if (!task) return
  host.archiveTask = task; host.archiveTime = 0; host.archiveNonce++
  host.nav('records')
}
function requestRepel() {
  if (!canRepel.value) return
  host.selectedAlarm = tags.value[0]?.id ?? null
  host.selectedExtraAlarms = []
  host.modal = 'mConfirm'
}
</script>

<template>
  <!-- ==================== 区块 1：AI 实时识鸟主视窗 ==================== -->
  <view class="cmd-card cmd-card--featured">
    <view class="mon-hd">
      <view class="mon-status">
        <i class="mon-dot" :class="{ hot: pendingCount > 0, off: disconnected }" />
        <text class="mon-ttl">AI 实时识鸟监测</text>
        <text class="mon-sub mono">YOLOv8</text>
      </view>
      <text class="lv-pill" :class="{ hot: pendingCount > 0, off: disconnected }" @click="levelModal = true">
        {{ statusPillText }}
      </text>
    </view>

    <view class="mon-stage">
      <VideoPlayer v-if="ws.path.value" :path="ws.path.value" :autoplay="ws.running.value" />
      <view v-else-if="heroShot?.snapshot" class="mon-shot" @click="host.openAlarm(heroShot)">
        <image class="mon-shot__img" :src="store.media('captures/' + heroShot.snapshot)" mode="aspectFill" />
        <text class="mon-shot__tl mono">● {{ ws.running.value ? '分析中 ' + Math.floor(ws.monitor.value?.progress || 0) + '%' : '最近抓拍 · ' + ws.displayName.value }}</text>
        <text class="mon-shot__bl mono">{{ heroShot.species }} {{ Math.round(heroShot.confidence * 100) }}%</text>
        <text class="mon-shot__br">🛡 国家三有保护</text>
      </view>
      <view v-else class="mon-empty">
        <text class="mon-empty__t">{{ ws.displayName.value }}</text>
        <text class="mon-empty__s">点击下方「开始检测」，启动 YOLOv8 实时识鸟</text>
      </view>
    </view>

    <view class="mon-acts">
      <button
        class="mon-btn mon-btn--main"
        :disabled="ws.uploading.value || host.store.busy || ws.monitor.value?.status === 'stopping'"
        @click="ws.running.value ? ws.stop() : ws.start()"
      >
        {{ ws.running.value ? '■ 停止检测' : '▶ 开始检测' }}
      </button>
      <button
        class="mon-btn mon-btn--sec"
        :disabled="ws.running.value || ws.uploading.value || host.store.busy"
        @click="ws.choose"
      >
        选择视频
      </button>
    </view>

    <view v-if="ws.uploading.value || ws.running.value || ws.error.value || (ws.sameVideo.value && ws.monitor.value?.result_ready && ws.monitor.value?.task_id)" class="mon-extra">
      <view v-if="ws.uploading.value" class="mon-prog">
        <text class="mono">上传 {{ ws.percent.value }}%</text>
        <view class="bar"><view :style="{ width: ws.percent.value + '%' }" /></view>
      </view>
      <view v-if="ws.running.value" class="mon-prog">
        <text class="mono">分析 {{ Math.floor(ws.monitor.value?.progress || 0) }}%</text>
        <view class="bar"><view :style="{ width: (ws.monitor.value?.progress || 0) + '%' }" /></view>
      </view>
      <text v-if="ws.error.value" class="mon-err">{{ ws.error.value }}</text>
      <text v-if="ws.sameVideo.value && ws.monitor.value?.result_ready && ws.monitor.value?.task_id" class="mon-archived">
        结果已归档 ·
        <a :href="store.media(`media/${ws.monitor.value!.task_id}/result.mp4`) + '&download=true'" style="color:#1b4332;font-weight:800">下载带框视频</a>
      </text>
    </view>
  </view>

  <!-- 本次检测汇总（仅刚完成检测时按需出现） -->
  <view v-if="showSummary" class="cmd-card cmd-sum">
    <view class="sum-hd">
      <text class="sum-t">本次检测汇总</text>
      <text v-if="summary" class="sum-badge mono">{{ summary.species.length }} 种 · {{ totalBirds }} 只</text>
      <text v-else class="sum-badge mono">汇总中…</text>
    </view>
    <template v-if="summary">
      <view v-for="s in summary.species" :key="s.species" class="sum-row">
        <text class="sp">{{ s.species }}</text><view class="dots" /><text class="n mono">{{ s.peak_count }} 只</text>
      </view>
      <text v-if="!summary.species.length" class="sum-note">本次未检出鸟类 — 结果已归档，可回看完整视频</text>
      <text v-if="noAlarmHint" class="sum-diag">{{ noAlarmHint }}</text>
      <view class="sum-btns">
        <button class="sum-btn ghost" @click="goRecord">查看记录</button>
        <button class="sum-btn" @click="host.openScene(ws.monitor.value?.task_id)">3D 场景复现</button>
      </view>
    </template>
  </view>

  <!-- ==================== 区块 2：鸟情响应 + 驱离 + 今日 3 指标合一 ==================== -->
  <view class="cmd-card">
    <view class="ctrl-top">
      <view class="ctrl-info" @click="latest ? host.nav('alarms') : host.nav('records')">
        <template v-if="latest">
          <view class="ctrl-r1">
            <text class="ctrl-t">{{ latest.species }} ×{{ latest.count }}</text>
            <text v-if="latestGuide" class="ctrl-badge" :class="'is-' + latestGuide.level">
              {{ latestGuide.level === 'high' ? '高危果鸟' : LEVEL_META[latestGuide.level].label }}
            </text>
          </view>
          <text class="ctrl-s mono">{{ shortTime(latest.at) }} · {{ latest.site }} · 置信 {{ Math.round(latest.confidence * 100) }}%</text>
        </template>
        <template v-else>
          <view class="ctrl-r1">
            <text class="ctrl-t">当前无待确认鸟情</text>
            <text class="ctrl-badge mono" @click.stop="host.nav('control')">{{ modeCn[host.mode] }}·{{ host.duration }}s ⚙</text>
          </view>
          <text class="ctrl-s">
            {{ host.offline ? '模拟设备离线 · 无法下发指令' : host.store.active ? '声光驱离执行中 · 剩余 ' + Math.max(0, host.remaining) + 's' : '非接触温和待命 · 历史回放见「记录」' }}
          </text>
        </template>
      </view>
      <button
        class="ctrl-repel"
        :class="{ hot: !!latest && canRepel, run: !!host.store.active }"
        :disabled="!canRepel"
        @click="requestRepel"
      >
        {{ host.store.active ? `执行中 ${Math.max(0, host.remaining)}s` : latest ? '▲ 确认驱离' : '▲ 声光驱离' }}
      </button>
    </view>

    <view class="kpi-row">
      <view class="kpi" @click="host.nav('alarms')">
        <text class="kpi__n mono"><OdometerNum :value="todayTotal" /></text>
        <text class="kpi__l">今日告警</text>
      </view>
      <view class="kpi" @click="host.nav('records')">
        <text class="kpi__n mono"><OdometerNum :value="stats?.exec.completed ?? 0" /></text>
        <text class="kpi__l">驱离完成</text>
      </view>
      <view class="kpi" @click="host.nav('analytics')">
        <text class="kpi__n mono">{{ stats?.exec.dual_share == null ? '暂无' : Math.round(stats.exec.dual_share * 100) + '%' }}</text>
        <text class="kpi__l">双模占比</text>
      </view>
    </view>
  </view>

  <!-- ==================== 区块 3：精简果园农情摘要卡（详情在抽屉） ==================== -->
  <OrchardAdvisorCard />

  <text class="cmd-foot">模拟执行器演示环境 · 护果同时守护野生鸟类</text>

  <!-- 预警等级说明弹层 -->
  <view v-if="levelModal" class="qh-mask qh-mask--center is-open" @click.self="levelModal = false">
    <view class="qh-dialog">
      <view class="qh-dialog__titlerow">
        <text class="qh-dialog__title">鸟情待处理预警分级</text>
        <button class="qh-iconbtn--sm" aria-label="关闭预警分级说明" @click="levelModal = false">×</button>
      </view>
      <view class="lv-list">
        <view class="lv-item" :class="{ cur: level === 0 }"><text class="sq lv0">静</text><view><text class="t1">观测平稳（0 条待处理）</text><text class="t2">果园当前暂无待确认鸟情</text></view></view>
        <view class="lv-item" :class="{ cur: level === 1 }"><text class="sq lv1">1</text><view><text class="t1">轻度鸟情（1 条待处理）</text><text class="t2">偶发到访 · 核对抓拍，三有保护鸟建议温和声波</text></view></view>
        <view class="lv-item" :class="{ cur: level === 2 }"><text class="sq lv2">2</text><view><text class="t1">频繁活动（2 条待处理）</text><text class="t2">建议重点值守，留意同物种短期返场习惯化</text></view></view>
        <view class="lv-item" :class="{ cur: level === 3 }"><text class="sq lv3">3</text><view><text class="t1">密集高危（≥3 条待处理）</text><text class="t2">鸟群集中取食 · 建议启动声光双模非接触驱散</text></view></view>
      </view>
      <button class="qh-btn qh-btn--primary" @click="levelModal = false">知道了</button>
    </view>
  </view>
</template>

<style scoped>
/* 统一清爽圆角生态卡片体系 */
.cmd-card {
  background: var(--surface-card);
  border: 1.5px solid #c9d8ce;
  border-radius: 12px;
  box-shadow: 0 2px 8px rgba(19, 49, 36, 0.05);
  overflow: hidden;
}
.cmd-card--featured {
  border: 2px solid #1b4332;
  box-shadow: 0 4px 12px rgba(19, 49, 36, 0.08);
}

/* 区块 1：主视窗 */
.mon-hd {
  padding: 9px 12px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  border-bottom: 1px solid #e6eee8;
  background: #fbfdfb;
}
.mon-status {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
}
.mon-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #16a34a;
  box-shadow: 0 0 0 3px rgba(22, 163, 74, 0.18);
  flex-shrink: 0;
}
.mon-dot.hot {
  background: #c93135;
  box-shadow: 0 0 0 3px rgba(201, 49, 53, 0.22);
}
.mon-dot.off {
  background: #d97706;
  box-shadow: 0 0 0 3px rgba(217, 119, 6, 0.22);
}
.mon-ttl {
  font-size: 13px;
  font-weight: 900;
  color: #133124;
}
.mon-sub {
  font-size: 10px;
  font-weight: 700;
  color: #7c9287;
}
.lv-pill {
  font-size: 10px;
  font-weight: 800;
  padding: 2px 9px;
  border-radius: 99px;
  background: #e9f5ec;
  color: #1b4332;
  border: 1px solid #b7d7c2;
  cursor: pointer;
  flex-shrink: 0;
}
.lv-pill.hot {
  background: #fef2f2;
  color: #c93135;
  border-color: #f4b6b8;
}
.lv-pill.off {
  background: #fffbeb;
  color: #b45309;
  border-color: #f5d08a;
}

.mon-stage {
  background: #13281d;
}
.mon-shot {
  position: relative;
  width: 100%;
  aspect-ratio: 16 / 9;
  background: #13281d;
  overflow: hidden;
  cursor: pointer;
}
.mon-shot__img {
  width: 100%;
  height: 100%;
  display: block;
}
.mon-shot__tl {
  position: absolute;
  left: 10px;
  top: 10px;
  max-width: calc(100% - 20px);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  padding: 3px 8px;
  border-radius: 6px;
  background: rgba(19, 49, 36, 0.8);
  color: #e7f3ec;
  border: 1px solid rgba(255, 255, 255, 0.16);
  font-size: 9.5px;
  font-weight: 800;
}
.mon-shot__bl {
  position: absolute;
  left: 10px;
  bottom: 10px;
  padding: 3px 8px;
  border-radius: 6px;
  background: rgba(19, 49, 36, 0.85);
  color: #c8e858;
  font-size: 10px;
  font-weight: 900;
}
.mon-shot__br {
  position: absolute;
  right: 10px;
  bottom: 10px;
  padding: 3px 8px;
  border-radius: 6px;
  background: rgba(19, 49, 36, 0.82);
  color: #e7f3ec;
  font-size: 9.5px;
  font-weight: 800;
}
.mon-empty {
  aspect-ratio: 16 / 9;
  background: linear-gradient(160deg, #214131, #13281d);
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 16px;
  text-align: center;
}
.mon-empty__t {
  font-size: 13px;
  font-weight: 900;
  color: #c8e858;
}
.mon-empty__s {
  font-size: 10.5px;
  color: #b7d2c4;
}

.mon-acts {
  padding: 10px 12px;
  display: flex;
  gap: 8px;
  background: var(--surface-card);
}
.mon-btn {
  height: 38px;
  border-radius: 8px;
  font-size: 12.5px;
  font-weight: 900;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}
.mon-btn--main {
  flex: 1.35;
  background: #1b4332;
  color: #c8e858;
  border: none;
}
.mon-btn--sec {
  flex: 1;
  background: #f7faf7;
  color: #133124;
  border: 1.5px solid #c2d4c8;
}
.mon-btn:disabled {
  opacity: 0.45;
  cursor: default;
}

.mon-extra {
  padding: 0 12px 10px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.mon-prog {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 10px;
  font-weight: 800;
  color: #1b4332;
}
.mon-prog .bar {
  flex: 1;
  height: 6px;
  border-radius: 99px;
  background: #e2ece5;
  overflow: hidden;
}
.mon-prog .bar > view {
  height: 100%;
  background: #1b4332;
}
.mon-err {
  font-size: 10.5px;
  color: #c93135;
  font-weight: 700;
}
.mon-archived {
  font-size: 10.5px;
  color: #4a6357;
}

/* 检测汇总（按需） */
.cmd-sum {
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.sum-hd {
  display: flex;
  justify-content: space-between;
  align-items: center;
}
.sum-t { font-size: 12.5px; font-weight: 900; color: #133124; }
.sum-badge { font-size: 10px; font-weight: 900; padding: 2px 8px; border-radius: 99px; background: #e9f5ec; color: #1b4332; }
.sum-row { display: flex; align-items: center; gap: 6px; font-size: 11.5px; }
.sum-row .sp { font-weight: 800; color: #162920; }
.sum-row .dots { flex: 1; border-bottom: 1px dashed #c8d7cd; }
.sum-row .n { font-weight: 900; color: #1b4332; }
.sum-note { font-size: 10.5px; color: #4a6357; }
.sum-diag { font-size: 10.5px; color: #b45309; background: #fffbeb; padding: 6px 8px; border-radius: 6px; }
.sum-btns { display: flex; gap: 8px; margin-top: 2px; }
.sum-btn { flex: 1; height: 32px; border-radius: 7px; border: none; background: #1b4332; color: #c8e858; font-size: 11px; font-weight: 900; cursor: pointer; }
.sum-btn.ghost { background: #f4f8f4; color: #133124; border: 1px solid #c2d4c8; }

/* 区块 2：鸟情 + 驱离 + 轻量 3 指标 */
.ctrl-top {
  padding: 11px 12px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.ctrl-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
  cursor: pointer;
}
.ctrl-r1 {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.ctrl-t {
  font-size: 13px;
  font-weight: 900;
  color: #162920;
}
.ctrl-badge {
  font-size: 9.5px;
  font-weight: 800;
  padding: 1px 6px;
  border-radius: 4px;
  background: #edf3ec;
  color: #1b4332;
}
.ctrl-badge.is-high {
  background: #fef2f2;
  color: #c93135;
}
.ctrl-badge.is-mid {
  background: #fffbeb;
  color: #b45309;
}
.ctrl-s {
  font-size: 10.5px;
  color: #4a6357;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ctrl-repel {
  flex-shrink: 0;
  height: 36px;
  padding: 0 12px;
  border-radius: 8px;
  border: 1.5px solid #1b4332;
  background: #f1f7f0;
  color: #133124;
  font-size: 11.5px;
  font-weight: 900;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}
.ctrl-repel.hot {
  background: #c93135;
  border-color: #c93135;
  color: #fff;
}
.ctrl-repel.run {
  background: #1b4332;
  border-color: #1b4332;
  color: #c8e858;
}
.ctrl-repel:disabled {
  opacity: 0.45;
  cursor: default;
}

.kpi-row {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  border-top: 1px solid #e7efe9;
  background: #fafcfa;
}
.kpi {
  padding: 8px 6px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  border-right: 1px solid #e7efe9;
  cursor: pointer;
}
.kpi:last-child {
  border-right: none;
}
.kpi__n {
  font-size: 16px;
  font-weight: 900;
  color: #133124;
  line-height: 1.15;
}
.kpi__l {
  font-size: 9.5px;
  font-weight: 700;
  color: #7c9287;
}

.cmd-foot {
  display: block;
  text-align: center;
  font-size: 9.5px;
  color: #7c9287;
  padding: 2px 0 8px;
}

/* 等级说明弹窗 */
.lv-list { display: flex; flex-direction: column; gap: 7px; }
.lv-item { display: flex; align-items: center; gap: 9px; padding: 7px 8px; border: 1px solid #d4e0d8; border-radius: 8px; background: var(--surface-card); }
.lv-item.cur { border-color: #1b4332; background: #eef5ec; }
.lv-item > view { display: flex; flex-direction: column; gap: 2px; }
.lv-item .sq { width: 28px; height: 28px; border-radius: 6px; display: flex; align-items: center; justify-content: center; font-weight: 900; font-size: 13px; flex-shrink: 0; }
.lv-item .sq.lv0 { background: #1b4332; color: #c8e858; }
.lv-item .sq.lv1 { background: #fef3c7; color: #92400e; }
.lv-item .sq.lv2 { background: #fed7aa; color: #9a3412; }
.lv-item .sq.lv3 { background: #c93135; color: #fff; }
.lv-item .t1 { font-size: 11.5px; font-weight: 900; color: #133124; }
.lv-item .t2 { font-size: 10px; color: #4a6357; }
</style>
