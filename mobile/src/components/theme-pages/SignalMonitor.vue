<script setup lang="ts">
// 青禾护果 · 生态仪器风监控驾驶舱（方案 A 一屏闭环）：
// L1 融合状态横额（紧凑等级翻牌，点击查等级说明 + 3D 沙盘入口）
// L2 YOLOv8 挂果区实时监测主视窗 + 单行操作条 + 挂果区圈选 + 本次检测汇总
// L3 决策快操（最新带抓拍鸟情条 + 生态声光驱离主控条）
// L4 4 列深林绿翻牌统计带
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import FruitZonePicker from '../FruitZonePicker.vue'
import { useHost, clock, shortTime, modeCn, alarmDiagText } from '../host/hostContext'
import { useWorkspace } from '../host/useWorkspace'
import { useOrchard } from '../../store'
import { SPECIES_GUIDE, LEVEL_META } from '../../data/speciesGuide'
import VideoPlayer from '../VideoPlayer.vue'
import OdometerNum from '../host/OdometerNum.vue'
import FlapText from '../host/FlapText.vue'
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
const plateChar = computed(() => level.value > 0 ? String(level.value) : '静')
const levelTag = computed(() => ['平稳', '轻度鸟情', '频繁活动', '密集高危'][level.value])

/* 等级变化 → 紧凑徽标单次脉冲 */
const plateKick = ref(false)
let kickTimer: ReturnType<typeof setTimeout> | undefined
watch(level, () => {
  plateKick.value = false
  requestAnimationFrame(() => { plateKick.value = true })
  clearTimeout(kickTimer)
  kickTimer = setTimeout(() => { plateKick.value = false }, 760)
})

const canRepel = computed(() => !host.store.busy && !host.offline && !host.store.active)
const tags = computed(() => (host.s?.alarms || []).filter(a => a.status === 'new' || a.status === 'processing').slice(0, 3))
const latest = computed(() => tags.value[0] ?? null)
const heroShot = computed(() => (latest.value ?? host.s?.alarms?.[0] ?? null))

const latestGuide = computed(() => {
  const sp = latest.value?.species
  return sp ? SPECIES_GUIDE.find(item => item.name === sp) ?? null : null
})

const statusSub = computed(() => {
  if (disconnected.value) return `连接中断（${host.store.connection}），正在自动重连…`
  if (latest.value) return `${clock(latest.value.at)} 检出 ${latest.value.species} ×${latest.value.count} · 点左牌查等级`
  const ev = host.s?.events?.[0]
  if (ev) return `${clock(ev.at)} ${ev.message.replace(/[；;]\s*不代表实际驱鸟效果/g, '')}`
  return '挂果区待命监测 · 点左牌查看预警分级'
})

const fmtSec = (v: number | null | undefined) => v == null ? '暂无' : `${v.toFixed(1)}s`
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
  clearTimeout(kickTimer)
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
  <!-- L1 融合状态横额：左侧紧凑等级翻牌（点开查等级表）+ 站点状态 + 3D 沙盘入口 -->
  <view class="orch-hero" :class="{ down: disconnected }">
    <view class="orch-lv" :class="['lv' + level, { 'is-kick': plateKick }]" @click="levelModal = true">
      <text class="orch-lv__num"><FlapText :value="plateChar" /></text>
      <text class="orch-lv__tag">{{ levelTag }}</text>
    </view>
    <view class="orch-hero__mid" @click="levelModal = true">
      <text class="orch-hero__t">AI 识鸟值守 · {{ pendingCount ? pendingCount + ' 条待确认' : '当前平稳' }}</text>
      <text class="orch-hero__s">{{ statusSub }}</text>
    </view>
    <button class="orch-3d mono" @click="host.openScene">3D 沙盘 ▸</button>
  </view>

  <!-- L2 核心视窗：YOLOv8 挂果区实时监测 -->
  <view class="orch-ws">
    <view class="orch-ws__hd">
      <view class="orch-ws__ttl">
        <text class="orch-ai mono">YOLOv8</text>
        <text class="orch-ws__name">挂果区实时监测</text>
      </view>
      <text class="orch-ws__src mono">{{ ws.running.value ? '分析中 ' + Math.floor(ws.monitor.value?.progress || 0) + '%' : ws.displayName.value }}</text>
    </view>

    <VideoPlayer v-if="ws.path.value" :path="ws.path.value" :autoplay="ws.running.value" />
    <view v-else-if="heroShot?.snapshot" class="orch-shot" @click="host.openAlarm(heroShot)">
      <image class="orch-shot__img" :src="store.media('captures/' + heroShot.snapshot)" mode="aspectFill" />
      <text class="orch-shot__tr"><i class="orch-live-dot" />{{ ws.running.value ? '挂果区监测中' : '最近 AI 抓拍' }}</text>
      <text class="orch-shot__bl mono">{{ heroShot.species }} {{ Math.round(heroShot.confidence * 100) }}% · 框选追踪</text>
      <text class="orch-shot__br">🛡 三有保护</text>
    </view>
    <view v-else class="orch-empty">
      <text class="orch-empty__t">{{ ws.displayName.value }}</text>
      <text class="orch-empty__s">点击下方「开始检测」，启动 YOLOv8 实时识鸟</text>
    </view>

    <view class="orch-ws__bar">
      <button class="orch-btn main" :disabled="ws.uploading.value || host.store.busy || ws.monitor.value?.status === 'stopping'" @click="ws.running.value ? ws.stop() : ws.start()">
        {{ ws.running.value ? '■ 停止检测' : '▶ 开始检测' }}
      </button>
      <button class="orch-btn" :disabled="ws.running.value || ws.uploading.value || host.store.busy" @click="ws.choose">选择视频</button>
    </view>

    <FruitZonePicker />

    <view v-if="ws.uploading.value" class="orch-prog">
      <text class="lbl mono">上传 {{ ws.percent.value }}%</text>
      <view class="bar"><view :style="{ width: ws.percent.value + '%' }" /></view>
    </view>
    <view v-if="ws.running.value" class="orch-prog">
      <text class="lbl mono">分析 {{ Math.floor(ws.monitor.value?.progress || 0) }}%</text>
      <view class="bar"><view :style="{ width: (ws.monitor.value?.progress || 0) + '%' }" /></view>
    </view>
    <text v-if="ws.error.value" class="orch-err">{{ ws.error.value }}</text>
    <text v-if="ws.sameVideo.value && ws.monitor.value?.result_ready && ws.monitor.value?.task_id" class="orch-archived">
      结果已归档 ·
      <a :href="store.media(`media/${ws.monitor.value!.task_id}/result.mp4`) + '&download=true'" style="color:inherit;font-weight:800">下载带框视频</a>
    </text>
  </view>

  <!-- 本次检测汇总卡（一检一记） -->
  <view v-if="showSummary" class="orch-sum">
    <view class="orch-sum__hd">
      <text class="orch-sum__t">本次检测汇总</text>
      <text v-if="summary" class="orch-sum__badge mono">{{ summary.species.length }} 种 · {{ totalBirds }} 只</text>
      <text v-else class="orch-sum__badge is-idle mono">汇总中…</text>
    </view>
    <template v-if="summary">
      <view v-for="s in summary.species" :key="s.species" class="orch-sum__row">
        <text class="sp">{{ s.species }}</text><view class="dots" /><text class="n mono">{{ s.peak_count }} 只</text>
      </view>
      <text v-if="!summary.species.length" class="orch-sum__empty">本次未检出鸟类 — 结果已归档，可回看完整视频</text>
      <text v-if="noAlarmHint" class="orch-sum__diag">{{ noAlarmHint }}</text>
      <text class="orch-sum__meta">逐帧明细与回放已归档到「记录」 · 本次产生 {{ summary.alarms.length }} 条告警</text>
      <view class="orch-sum__btns">
        <button class="orch-sum__btn ghost" @click="goRecord">查看记录</button>
        <button class="orch-sum__btn" @click="host.openScene(ws.monitor.value?.task_id)">3D 场景复现驱赶</button>
      </view>
    </template>
  </view>

  <!-- L3 决策与快操：最新带抓拍鸟情条 -->
  <view class="orch-latest" @click="host.nav('alarms')">
    <template v-if="latest">
      <image v-if="latest.snapshot" class="orch-latest__snap" :src="store.media('captures/' + latest.snapshot)" mode="aspectFill" />
      <view v-else class="orch-latest__snap is-empty"><text class="mono">AI</text></view>
      <view class="orch-latest__mid">
        <view class="orch-latest__r1">
          <text class="orch-latest__sp">{{ latest.species }}</text>
          <text class="orch-latest__x mono">×{{ latest.count }}</text>
          <text v-if="latestGuide" class="orch-latest__eco" :class="'is-' + latestGuide.level">🛡 {{ LEVEL_META[latestGuide.level].label }}</text>
        </view>
        <text class="orch-latest__m mono">{{ shortTime(latest.at) }} · {{ latest.site }} · 置信 {{ Math.round(latest.confidence * 100) }}%</text>
      </view>
      <text class="orch-latest__go">{{ latest.status === 'new' ? '处置 ›' : '执行中' }}</text>
    </template>
    <template v-else>
      <view class="orch-latest__snap is-calm"><text class="mono">OK</text></view>
      <view class="orch-latest__mid">
        <text class="orch-latest__sp">当前无待确认鸟情</text>
        <text class="orch-latest__m">历史抓拍与回放见「记录」页</text>
      </view>
      <text class="orch-latest__go ghost">告警墙 ›</text>
    </template>
  </view>

  <!-- L3 生态声光驱离主控条 -->
  <view class="orch-repel" :class="{ off: !canRepel && !host.store.active, run: !!host.store.active }">
    <view class="orch-repel__rail"><i class="flagdot" :class="{ up: !!host.store.active }" /></view>
    <button class="orch-repel__main" :disabled="!canRepel" @click="requestRepel">
      <view class="orch-repel__txt">
        <text class="orch-repel__t">▲ 启动生态声光驱离</text>
        <text class="orch-repel__s mono">
          {{ host.offline ? '设备离线 · 无法下发' : host.store.active ? '声光驱离执行中 · 剩余 ' + Math.max(0, host.remaining) + 's' : '非接触温和惊离 · 人工确认后执行' }}
        </text>
      </view>
      <text class="orch-repel__cfg mono" @click.stop="host.nav('control')">{{ modeCn[host.mode] }}·{{ host.duration }}s ⚙</text>
    </button>
  </view>

  <!-- L4 4 列深林绿青柠翻牌统计带 -->
  <view class="orch-stats">
    <view class="orch-stat"><text class="b mono"><OdometerNum :value="todayTotal" /></text><text class="s">今日告警</text></view>
    <view class="orch-stat"><text class="b mono"><OdometerNum :value="stats?.exec.completed ?? 0" /></text><text class="s">执行完成</text></view>
    <view class="orch-stat"><text class="b mono">{{ fmtSec(stats?.exec.avg_start_seconds) }}</text><text class="s">平均响应</text></view>
    <view class="orch-stat"><text class="b mono">{{ stats?.exec.dual_share == null ? '暂无' : Math.round(stats.exec.dual_share * 100) + '%' }}</text><text class="s">双模占比</text></view>
  </view>

  <!-- L5 因地制宜 · 护果与农事协同卡（地域气候 × 果树 × 物候 × 气象） -->
  <OrchardAdvisorCard />

  <text class="orch-foot">模拟执行器演示环境 · 护果同时守护野生鸟类</text>

  <!-- 预警等级说明弹层（点击 L1 左侧等级徽标查看，不再常驻占用首页首屏） -->
  <view v-if="levelModal" class="qh-mask qh-mask--center is-open" @click.self="levelModal = false">
    <view class="qh-dialog">
      <view class="qh-dialog__titlerow">
        <text class="qh-dialog__title">鸟情待处理预警分级</text>
        <button class="qh-iconbtn--sm" aria-label="关闭预警分级说明" @click="levelModal = false">×</button>
      </view>
      <view class="lv-list">
        <view class="lv-item" :class="{ cur: level === 0 }"><text class="sq lv0">静</text><view><text class="t1">观测平稳（0 条待处理）</text><text class="t2">果园挂果区暂无待确认鸟情</text></view></view>
        <view class="lv-item" :class="{ cur: level === 1 }"><text class="sq lv1">1</text><view><text class="t1">轻度鸟情（1 条待处理）</text><text class="t2">偶发到访 · 核对抓拍，三有保护鸟建议温和声波</text></view></view>
        <view class="lv-item" :class="{ cur: level === 2 }"><text class="sq lv2">2</text><view><text class="t1">频繁活动（2 条待处理）</text><text class="t2">建议重点值守，留意同物种短期返场习惯化</text></view></view>
        <view class="lv-item" :class="{ cur: level === 3 }"><text class="sq lv3">3</text><view><text class="t1">密集高危（≥3 条待处理）</text><text class="t2">鸟群集中取食 · 建议启动声光双模非接触驱散</text></view></view>
      </view>
      <button class="qh-btn qh-btn--primary" @click="levelModal = false">知道了</button>
    </view>
  </view>
</template>

<style scoped>
/* ===== L1 融合状态横额 ===== */
.orch-hero {
  background: #1b4332;
  color: #f2f7f4;
  border: 2px solid #163327;
  box-shadow: 3px 3px 0 var(--shadow-ink);
  padding: 9px 10px;
  display: flex;
  align-items: center;
  gap: 10px;
}
.orch-hero.down { background: #7f1d1d; }
.orch-lv {
  width: 48px;
  height: 48px;
  border: 2px solid #f2f7f4;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  cursor: pointer;
}
.orch-lv.is-kick { animation: qhPlateImpulse 700ms cubic-bezier(.3,.7,.4,1); }
.orch-lv.lv0 { background: #e5eee8; color: #163327; }
.orch-lv.lv1 { background: #e09f24; color: #0f291e; }
.orch-lv.lv2 { background: #d97706; color: #ffffff; }
.orch-lv.lv3 { background: #c93135; color: #ffffff; }
.orch-lv__num { font-size: 20px; font-weight: 900; line-height: 1; }
.orch-lv__tag { font-size: 7.5px; font-weight: 900; margin-top: 2px; letter-spacing: .5px; }
.orch-hero__mid { flex: 1; min-width: 0; cursor: pointer; display: flex; flex-direction: column; gap: 3px; }
.orch-hero__t { font-size: 13.5px; font-weight: 900; letter-spacing: .8px; color: #ffffff; }
.orch-hero__s { font-size: 9.5px; color: #b9d2c5; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.orch-3d {
  border: 1.5px solid #c8e858;
  border-radius: 0;
  background: rgba(200, 232, 88, 0.12);
  color: #c8e858;
  font-size: 10px;
  font-weight: 900;
  letter-spacing: 1px;
  padding: 5px 8px;
  cursor: pointer;
  flex-shrink: 0;
}
.orch-3d:active { background: rgba(200, 232, 88, 0.25); }

/* ===== L2 YOLOv8 核心视窗 ===== */
.orch-ws {
  border: 2px solid #163327;
  background: var(--surface-card);
  box-shadow: 3px 3px 0 var(--shadow-ink);
  padding: 9px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.orch-ws__hd { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
.orch-ws__ttl { display: flex; align-items: center; gap: 6px; min-width: 0; }
.orch-ai { background: #1b4332; color: #c8e858; font-size: 9.5px; font-weight: 900; padding: 1px 6px; flex-shrink: 0; }
.orch-ws__name { font-size: 12px; font-weight: 900; color: #163327; }
.orch-ws__src { font-size: 9.5px; color: var(--ink-400); font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 150px; }

.orch-shot {
  position: relative;
  height: 184px;
  border: 2px solid #163327;
  background: #12241b;
  overflow: hidden;
  cursor: pointer;
}
.orch-shot__img { width: 100%; height: 100%; display: block; }
.orch-shot__tr {
  position: absolute; top: 6px; right: 6px;
  background: #1b4332; border: 1px solid #c8e858; color: #c8e858;
  font-size: 9px; font-weight: 900; padding: 2px 6px;
  display: inline-flex; align-items: center; gap: 4px;
}
.orch-live-dot { width: 6px; height: 6px; background: #c8e858; border-radius: 50%; display: inline-block; }
.orch-shot__bl {
  position: absolute; left: 6px; bottom: 6px;
  background: rgba(15, 41, 30, 0.9); color: #c8e858;
  font-size: 9.5px; font-weight: 800; padding: 2px 7px;
}
.orch-shot__br {
  position: absolute; right: 6px; bottom: 6px;
  background: #fef7e6; border: 1.5px solid #163327; color: #163327;
  font-size: 8.5px; font-weight: 900; padding: 1px 6px;
}

.orch-empty {
  height: 150px; border: 2px solid #163327; background: #12241b;
  display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 4px;
}
.orch-empty__t { font-size: 12px; font-weight: 800; color: #c8e858; }
.orch-empty__s { font-size: 10px; color: #a7bdb2; }

.orch-ws__bar { display: flex; gap: 7px; }
.orch-btn {
  flex: 0.85;
  min-height: 36px;
  border: 2px solid #163327;
  border-radius: 0;
  background: var(--surface-card);
  color: #163327;
  font-size: 11.5px;
  font-weight: 800;
  cursor: pointer;
}
.orch-btn.main { flex: 1.35; background: #1b4332; color: #c8e858; font-weight: 900; letter-spacing: 1px; }
.orch-btn[disabled] { opacity: .5; cursor: default; }

.orch-prog { display: flex; align-items: center; gap: 8px; }
.orch-prog .lbl { font-size: 10px; font-weight: 800; white-space: nowrap; color: #163327; }
.orch-prog .bar { flex: 1; height: 9px; border: 2px solid #163327; background: #e5eee8; }
.orch-prog .bar view { height: 100%; background: #1b4332; }
.orch-err { font-size: 10px; color: #c93135; font-weight: 700; }
.orch-archived { font-size: 10px; color: var(--ink-500); font-weight: 700; }

/* ===== 本次检测汇总 ===== */
.orch-sum {
  border: 2px solid #163327; background: var(--surface-card);
  box-shadow: 3px 3px 0 var(--shadow-ink);
  animation: qhThunk 160ms steps(2, end) both;
}
.orch-sum__hd { display: flex; align-items: center; justify-content: space-between; padding: 8px 11px; border-bottom: 2px solid #163327; }
.orch-sum__t { font-size: 12px; font-weight: 900; letter-spacing: 1px; color: #163327; }
.orch-sum__badge { font-size: 10px; font-weight: 900; background: #c8e858; border: 1.5px solid #163327; padding: 1px 8px; color: #0f291e; }
.orch-sum__badge.is-idle { background: #e5eee8; color: var(--ink-400); }
.orch-sum__row { display: flex; align-items: baseline; gap: 8px; padding: 6px 11px; border-bottom: 1px dashed var(--line-soft); }
.orch-sum__row .sp { font-size: 12.5px; font-weight: 900; }
.orch-sum__row .dots { flex: 1; border-bottom: 2px dotted var(--ink-300); transform: translateY(-3px); }
.orch-sum__row .n { font-size: 13.5px; font-weight: 800; color: #1b4332; }
.orch-sum__empty { display: block; padding: 8px 11px; font-size: 10.5px; color: var(--ink-400); }
.orch-sum__diag { display: block; margin: 7px 11px 0; padding: 6px 8px; border: 1.5px dashed #163327; background: #e5eee8; font-size: 10px; color: var(--ink-700); line-height: 1.5; }
.orch-sum__meta { display: block; padding: 6px 11px 0; font-size: 9px; color: var(--ink-400); }
.orch-sum__btns { display: flex; gap: 8px; padding: 9px 11px 11px; }
.orch-sum__btn { flex: 1; min-height: 34px; border: 2px solid #163327; border-radius: 0; background: #1b4332; color: #c8e858; font-size: 11.5px; font-weight: 900; cursor: pointer; }
.orch-sum__btn.ghost { background: var(--surface-card); color: #163327; }

/* ===== L3 最新抓拍鸟情条 ===== */
.orch-latest {
  border: 2px solid #163327;
  background: var(--surface-card);
  box-shadow: 3px 3px 0 var(--shadow-ink);
  padding: 8px 9px;
  display: flex;
  align-items: center;
  gap: 9px;
  cursor: pointer;
}
.orch-latest__snap { width: 48px; height: 48px; border: 2px solid #163327; flex-shrink: 0; background: #12241b; }
.orch-latest__snap.is-empty, .orch-latest__snap.is-calm {
  display: flex; align-items: center; justify-content: center;
  background: #e5eee8; color: #1b4332; font-size: 11px; font-weight: 900;
}
.orch-latest__mid { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
.orch-latest__r1 { display: flex; align-items: center; flex-wrap: wrap; gap: 5px; }
.orch-latest__sp { font-size: 13.5px; font-weight: 900; color: #163327; }
.orch-latest__x { font-size: 9.5px; font-weight: 900; background: #1b4332; color: #c8e858; padding: 1px 5px; }
.orch-latest__eco { font-size: 8.5px; font-weight: 800; padding: 0 5px; border: 1px solid #265943; background: #e5eee8; color: #1b4332; }
.orch-latest__eco.is-high { border-color: #c93135; background: #fdeeee; color: #c93135; }
.orch-latest__eco.is-mid { border-color: #e09f24; background: #fef7e6; color: #8c5a00; }
.orch-latest__m { font-size: 9.5px; color: var(--ink-400); }
.orch-latest__go {
  background: #1b4332; color: #c8e858;
  font-size: 10px; font-weight: 900; padding: 6px 9px; flex-shrink: 0;
}
.orch-latest__go.ghost { background: #e5eee8; color: #163327; border: 1.5px solid #163327; }

/* ===== L3 生态声光驱离条 ===== */
.orch-repel {
  display: flex; align-items: stretch;
  border: 2px solid #163327;
  background: #163327;
  box-shadow: 3px 3px 0 var(--shadow-ink);
}
.orch-repel.off { opacity: .62; }
.orch-repel__rail {
  width: 13px; flex-shrink: 0; position: relative;
  background: repeating-linear-gradient(-45deg, #c8e858 0 6px, #163327 6px 12px);
  border-right: 2px solid #c8e858;
}
.orch-repel__rail .flagdot {
  position: absolute; left: 3px; bottom: 7px; width: 6px; height: 6px;
  background: #c8e858; border: 1px solid #163327; transition: bottom 400ms ease-in;
}
.orch-repel__rail .flagdot.up { bottom: calc(100% - 13px); transition: bottom 500ms cubic-bezier(.3,.7,.2,1); }
.orch-repel__main {
  flex: 1; display: flex; align-items: center; justify-content: space-between; gap: 8px;
  padding: 9px 10px; background: transparent; border: 0; border-radius: 0; text-align: left; cursor: pointer;
}
.orch-repel.run .orch-repel__main[disabled] { opacity: 1; background: #163327; cursor: default; }
.orch-repel__txt { flex: 1; min-width: 0; }
.orch-repel__t { display: block; color: #c8e858; font-size: 13px; font-weight: 900; letter-spacing: 1.5px; }
.orch-repel__s { display: block; color: #b9d2c5; font-size: 9px; margin-top: 2px; }
.orch-repel__cfg {
  border: 1.5px solid #c8e858; color: #c8e858;
  font-size: 9.5px; font-weight: 800; padding: 3px 7px; flex-shrink: 0;
}

/* ===== L4 深林绿翻牌统计带 ===== */
.orch-stats { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; }
.orch-stat {
  background: #163327; border: 2px solid #163327;
  padding: 7px 2px; text-align: center; display: flex; flex-direction: column; gap: 2px;
}
.orch-stat .b { font-size: 16px; font-weight: 900; color: #c8e858; }
.orch-stat .s { font-size: 8.5px; color: #b9d2c5; font-weight: 700; }

.orch-foot { display: block; text-align: center; font-size: 9.5px; color: var(--ink-400); padding: 2px 6px 8px; }

/* ===== 等级说明弹窗列表 ===== */
.lv-list { display: flex; flex-direction: column; gap: 8px; }
.lv-item { display: flex; align-items: center; gap: 9px; padding: 7px 8px; border: 1.5px solid var(--line-soft); background: var(--surface-card); }
.lv-item.cur { border: 2px solid #163327; background: #e5eee8; }
.lv-item .sq { width: 28px; height: 28px; flex-shrink: 0; border: 2px solid #163327; display: flex; align-items: center; justify-content: center; font-size: 13px; font-weight: 900; }
.lv-item .sq.lv0 { background: #e5eee8; color: #163327; }
.lv-item .sq.lv1 { background: #e09f24; color: #0f291e; }
.lv-item .sq.lv2 { background: #d97706; color: #ffffff; }
.lv-item .sq.lv3 { background: #c93135; color: #ffffff; }
.lv-item .t1 { display: block; font-size: 11.5px; font-weight: 900; color: #163327; }
.lv-item .t2 { display: block; font-size: 9.5px; color: var(--ink-500); margin-top: 2px; line-height: 1.4; }
</style>
