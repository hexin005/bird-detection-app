<script setup lang="ts">
// AppHost:稳定业务宿主。持有跨主题状态与统一语义动作,provide 给主题布局/页面;
// 主题切换只替换布局组件,本组件不卸载 → 页面位置/上传/指令/弹窗规则可控。
import { computed, onMounted, provide, ref, watch } from 'vue'
import { createHost, hostKey, time, names, clock, alarmClass, notify, modeCn, FEEDBACK_REASONS, feedbackReasonLabel } from './hostContext'
import { useWorkspace } from './useWorkspace'
import { useOrchard } from '../../store'
import type { FeedbackReason, Preferences } from '../../types'
import type { ThemeId } from '../../theme'
import BLayout from './layouts/BLayout.vue'
import TowerLayout from './layouts/TowerLayout.vue'
import SignalLayout from './layouts/SignalLayout.vue'
import PixelLayout from './layouts/PixelLayout.vue'
import MeHome from '../MeHome.vue'
import ThemePicker from '../ThemePicker.vue'
import Analytics from '../Analytics.vue'
import AssistantWidget from '../assistant/AssistantWidget.vue'
import AssistantChat from '../assistant/AssistantChat.vue'
import { alertNewAlarms, stopAlertTitleFlash } from '../../utils/alertNotify'
import { effectiveOrchardProfile, orchardState } from '../../data/orchardContext'
import {
  CLIMATE_ZONES,
  GROWTH_STAGES,
  classifyClimateZone,
  inferGrowthStage,
  sortedFruitsForZone,
  type FruitId,
  type GrowthStageId,
} from '../../utils/orchardAdvisor'

const store = useOrchard()
const host = createHost()
const workspace = useWorkspace(store)
provide(hostKey, host)

const meHomeRef = ref<{ load: () => Promise<void> } | null>(null)
const analyticsRef = ref<{ load: () => Promise<void> } | null>(null)
const feedbackReason = ref<FeedbackReason>('wrong_species')
const feedbackNote = ref('')
const orchardFruit = ref<FruitId>('grape')
const orchardStageMode = ref<'auto' | 'manual'>('auto')
const orchardStage = ref<GrowthStageId>('harvest')

const orchardZoneId = computed(() => classifyClimateZone(
  orchardState.place?.latitude ?? orchardState.profile.latitude,
  orchardState.place?.name ?? orchardState.profile.location_name,
))
const orchardZoneLabel = computed(() => CLIMATE_ZONES[orchardZoneId.value].label)
const orchardFruitsList = computed(() => sortedFruitsForZone(orchardZoneId.value))
const orchardAutoStage = computed(() => inferGrowthStage(orchardFruit.value, orchardZoneId.value))
const orchardAutoStageLabel = computed(() => GROWTH_STAGES.find(s => s.id === orchardAutoStage.value)?.label || '')

watch(() => host.modal, m => {
  if (m === 'mFeedback') {
    feedbackReason.value = (host.feedbackTarget?.feedback_reason as FeedbackReason) || 'wrong_species'
    feedbackNote.value = ''
  } else if (m === 'mOrchard') {
    const p = effectiveOrchardProfile()
    orchardFruit.value = p.fruit
    orchardStageMode.value = p.stage_mode
    orchardStage.value = p.stage_mode === 'manual' ? p.stage : inferGrowthStage(p.fruit, orchardZoneId.value)
  }
})
watch(() => orchardState.openModalNonce, () => {
  if (store.token) host.openOrchardProfile()
})

defineExpose({ host })

// 登录/登出:会话级清理 + 工作区重置;登录后按账号偏好恢复主题。
// AppHost 在 token 变 true 后才挂载(v-if),onMounted 兜底首次登录,watch 覆盖后续登出/登录。
async function onTokenChanged(token?: string) {
  host.onTokenChange(token)
  workspace.reset()
  if (token) {
    void host.loadKnowledge()
    void host.loadOrchardProfile()
    void host.loadAutomation()
    try {
      const me = await store.request<{ theme: ThemeId }>('/me')
      host.setTheme(me.theme === 'tower' || me.theme === 'pixel' ? 'b1bit' : me.theme) // setTheme 内部同步应用 DOM 与全局缓存
    } catch { /* me 拉取失败不阻塞进入 */ }
  }
}
onMounted(() => { if (store.token) void onTokenChanged(store.token) })
watch(() => store.token, token => { void onTokenChanged(token) })

// 告警状态变化:确认弹窗里关联的告警被处理后,清理关联并提示
watch(() => host.s?.alarms.find(a => a.id === host.selectedAlarm)?.status, st => {
  if (st && st !== 'new') host.selectedAlarm = null
})

// 新告警提醒:待处理新增时提示音/通知/标题闪烁 + B 主题壳层反色闪(系统 beep 视觉);进入告警页或清零后停止
watch(() => host.s?.counts.pending, (now, prev) => {
  if (prev !== undefined && (now ?? 0) > prev) {
    alertNewAlarms((now ?? 0) - prev)
    if (host.theme === 'b1bit' && typeof document !== 'undefined') {
      const shell = document.querySelector('.phone')
      if (shell) {
        shell.classList.remove('qh-invertflash')
        void (shell as HTMLElement).offsetWidth
        shell.classList.add('qh-invertflash')
        setTimeout(() => shell.classList.remove('qh-invertflash'), 220)
      }
    }
  }
  if ((now ?? 0) === 0) stopAlertTitleFlash()
})
watch(() => host.page, p => { if (p === 'alarms') stopAlertTitleFlash() })

// P1 鸟情提醒:检测到鸟即提示(不限状态)——自动规则接管后 pending 不增,靠 latest_detection 补位。
// 首屏守卫:第一次快照(prev===undefined)只记基线不弹窗,登录/刷新不重复播报历史鸟情。
let lastDetectionNotifyId = ''
watch(() => host.s?.latest_detection?.id, (now, prev) => {
  if (!now || prev === undefined || now === prev || now === lastDetectionNotifyId) return
  lastDetectionNotifyId = now
  const d = host.s?.latest_detection
  if (d) notify(`监测到鸟情：${d.species} ${d.count} 只`)
})

// 页面进入按需刷新(我的/分析为常驻组件)
function onPageEnter(p: string) {
  if (p === 'me') meHomeRef.value?.load()
  if (p === 'analytics') analyticsRef.value?.load()
  if (p === 'monitor' || p === 'me') void host.refreshToday()
  if (p === 'control') void host.run(host.loadAutomation)
  if (p === 'records') void host.loadRecordsSummary()
}
watch(() => host.page, onPageEnter, { immediate: true })

const layouts = { b1bit: BLayout, tower: TowerLayout, signal: SignalLayout, pixel: PixelLayout } as const
const layout = computed(() => layouts[host.theme] || BLayout)
// AI 助手整页态优先于常规 overlay;常规切页时 nav() 已清 assistantMax,二者不会同时成立
const overlayPage = computed(() => host.assistantMax ? 'assistant'
  : (['me', 'themes', 'analytics'].includes(host.page) ? host.page : ''))
function updatePreference(key: 'confidence' | 'consecutive' | 'cooldown', value: number) {
  if (!Number.isFinite(value)) return
  if (key === 'confidence') host.preferences.confidence = Math.min(.95, Math.max(.1, value / 100))
  else if (key === 'consecutive') host.preferences.consecutive = Math.min(10, Math.max(1, Math.round(value)))
  else host.preferences.cooldown = Math.min(300, Math.max(1, Math.round(value)))
}

</script>

<template>
  <!-- 覆盖视图:我的 / 主题 / 数据分析(布局无关,主题 token 已换肤)。
       置于布局组件之前,保证 overlay 显示时 dock 仍沉底(flex 尾部)。 -->
  <view class="page" :class="{ 'is-current': overlayPage === 'me' }">
    <view class="statusbar">
      <view class="qh-menubar">
        <svg width="16" height="13" viewBox="0 0 16 13" fill="none"><path d="M2 11V6L6 2h6l2 3v6h-3V8H5v3z" fill="currentColor"/><rect x="6" y="4" width="2" height="2" style="fill:var(--surface-card)"/></svg>
        <text class="qh-menubar__ttl">果园守护</text>
        <text class="qh-menubar__item">个人中心</text>
        <view class="qh-menubar__right"></view>
      </view>
    </view>
    <view class="page__content"><MeHome ref="meHomeRef" @nav="host.nav" /></view>
  </view>

  <view class="page" :class="{ 'is-current': overlayPage === 'themes' }">
    <view class="statusbar">
      <view class="qh-menubar">
        <text class="qh-menubar__back" @click="host.nav('me')">◂ 返回</text>
        <svg width="16" height="13" viewBox="0 0 16 13" fill="none"><path d="M2 11V6L6 2h6l2 3v6h-3V8H5v3z" fill="currentColor"/><rect x="6" y="4" width="2" height="2" style="fill:var(--surface-card)"/></svg>
        <text class="qh-menubar__ttl">主题</text>
        <text class="qh-menubar__item">大图预览</text>
        <view class="qh-menubar__right"></view>
      </view>
    </view>
    <view class="page__content"><ThemePicker :current="host.theme" @apply="host.setTheme" /></view>
  </view>

  <view class="page" :class="{ 'is-current': overlayPage === 'analytics' }">
    <view class="statusbar">
      <view class="qh-menubar">
        <text class="qh-menubar__back" @click="host.nav('me')">◂ 返回</text>
        <svg width="16" height="13" viewBox="0 0 16 13" fill="none"><path d="M2 11V6L6 2h6l2 3v6h-3V8H5v3z" fill="currentColor"/><rect x="6" y="4" width="2" height="2" style="fill:var(--surface-card)"/></svg>
        <text class="qh-menubar__ttl">数据分析</text>
        <text class="qh-menubar__item">东区 · 01 号监控点</text>
        <view class="qh-menubar__right"></view>
      </view>
    </view>
    <view class="page__content"><Analytics ref="analyticsRef" /></view>
  </view>

  <!-- AI 助手整页态:紧贴顶部天气条下方覆盖全屏,提供「◂ 返回」直接退出与「小窗」缩回双操作 -->
  <view class="page page--assistant" :class="{ 'is-current': overlayPage === 'assistant' }">
    <view class="statusbar">
      <view class="qh-menubar">
        <button class="qh-menubar__back as-back-btn" aria-label="退出 AI 助手返回" @click="host.assistantMax = false; host.assistantOpen = false">◂ 返回</button>
        <text class="qh-menubar__ttl">AI 助手</text>
        <text class="qh-menubar__item">青禾问答</text>
        <view class="qh-menubar__right">
          <button class="as-mini-btn" aria-label="缩回小窗" @click="host.assistantMax = false; host.assistantOpen = true">小窗</button>
        </view>
      </view>
    </view>
    <view class="page__content as-page"><AssistantChat /></view>
  </view>

  <!-- 主题布局(四核心页 + dock,dock 沉底) -->
  <component :is="layout" />

  <!-- AI 助手悬浮层:首页侧边按钮 / 小窗(整页态由上方 overlay 承载) -->
  <AssistantWidget />

  <!-- ======================= 弹窗:设置 ======================= -->
  <view v-if="host.modal === 'mSet'" class="qh-mask qh-mask--bottom is-open" @click.self="host.modal = ''">
    <view class="qh-sheet">
      <view class="qh-sheet__grab"/>
      <view class="qh-sheet__titlerow"><text class="qh-sheet__title">设置</text><view class="qh-iconbtn--sm" @click="host.modal = ''"><svg width="12" height="12" viewBox="0 0 12 12" fill="none"><path d="M2 2l8 8M10 2l-8 8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg></view></view>
      <text class="qh-svcinfo" style="margin-top:-2px">
        {{ host.s?.is_device_admin ? '设备管理员 · 可修改全部设备与检测参数' : '普通账号 · 可自由调整本人识别置信度阈值；设备场景与告警连帧参数仅设备管理员可改' }}
      </text>
      <text style="font-size:var(--text-base);font-weight:500;color:var(--ink-900);">场景切换{{ host.s?.is_device_admin ? '' : '（仅设备管理员）' }}</text>
      <view
        v-for="opt in [{id:'normal',name:'正常执行',desc:'识别到鸟类后人工确认驱离'},{id:'offline',name:'设备离线',desc:'演示设备不在线时的界面与提示'},{id:'timeout',name:'执行超时',desc:'演示指令无响应时的状态与恢复'}]"
        :key="opt.id"
        class="qh-radio"
        :class="{ 'is-selected': host.preferences.scenario === opt.id }"
        :style="host.s?.is_device_admin ? '' : 'opacity:0.55;pointer-events:none'"
        @click="host.s?.is_device_admin && (host.preferences.scenario = opt.id as Preferences['scenario'])"
      >
        <view class="qh-radio__circle"><view class="qh-radio__dot"/></view>
        <view class="qh-radio__info"><text class="qh-radio__name">{{ opt.name }}</text><text class="qh-radio__desc">{{ opt.desc }}</text></view>
      </view>
      <view class="qh-paramrow"><view class="qh-paramrow__top"><text class="qh-paramrow__name">置信度阈值{{ host.s?.is_device_admin ? '' : '（按本人账号生效）' }}</text><text class="qh-paramrow__value">{{ host.preferences.confidence.toFixed(2) }}</text></view><slider :min="10" :max="95" :step="5" :value="Math.round(host.preferences.confidence * 100)" activeColor="var(--accent)" backgroundColor="var(--ink-100)" @change="updatePreference('confidence', Number($event.detail.value))" /></view>
      <view class="qh-paramrow" :style="host.s?.is_device_admin ? '' : 'opacity:0.55'"><view class="qh-paramrow__top"><text class="qh-paramrow__name">连续检出帧数{{ host.s?.is_device_admin ? '' : '（仅管理员）' }}</text><text class="qh-paramrow__value">{{ host.preferences.consecutive }} 帧</text></view><slider :min="1" :max="10" :step="1" :disabled="!host.s?.is_device_admin" :value="host.preferences.consecutive" activeColor="var(--accent)" backgroundColor="var(--ink-100)" @change="updatePreference('consecutive', Number($event.detail.value))" /></view>
      <view class="qh-paramrow" :style="host.s?.is_device_admin ? '' : 'opacity:0.55'"><view class="qh-paramrow__top"><text class="qh-paramrow__name">事件合并间隔{{ host.s?.is_device_admin ? '' : '（仅管理员）' }}</text><text class="qh-paramrow__value">{{ host.preferences.cooldown }} 秒</text></view><slider :min="1" :max="300" :step="1" :disabled="!host.s?.is_device_admin" :value="host.preferences.cooldown" activeColor="var(--accent)" backgroundColor="var(--ink-100)" @change="updatePreference('cooldown', Number($event.detail.value))" /></view>
      <button
        class="qh-btn qh-btn--primary"
        :disabled="host.store.busy || (!!host.s?.is_device_admin && !!host.store.active)"
        @click="host.run(async() => {
          if (host.s?.is_device_admin) {
            await host.store.mutate('/settings', 'PUT', host.preferences)
            host.modal = ''
            host.notify('设置已保存')
          } else {
            await host.store.mutate('/me/threshold', 'PUT', { confidence: host.preferences.confidence })
            host.modal = ''
            host.notify('本人识别阈值已保存')
          }
        })"
      >{{ host.s?.is_device_admin ? '保存设置' : '保存本人识别阈值' }}</button>
      <view class="qh-logoutrow"><text style="color:var(--danger-fg)" @click="host.run(() => host.store.logout())">退出登录</text><text style="color:var(--brand-500)" @click="host.run(() => host.store.logout())">更换服务</text></view>
      <text class="qh-svcinfo">服务 {{ host.store.server }} · 视频 HLS · 推理 {{ host.s?.monitor.device || 'cpu' }} · {{ host.s?.monitor.sample_fps || 2 }} 帧/秒抽样</text>
    </view>
  </view>

  <!-- ======================= 弹窗:告警详情 ======================= -->
  <view v-if="host.modal === 'mAlarm' && host.alarm" class="qh-mask qh-mask--center is-open" @click.self="host.modal = ''">
    <view class="qh-dialog">
      <view class="qh-dialog__hang"/>
      <view class="qh-dialog__titlerow"><text class="qh-dialog__title">告警详情</text><button class="qh-iconbtn--sm" aria-label="关闭告警详情" @click="host.modal = ''">×</button></view>
      <image class="qh-detailimg" :src="host.store.media('captures/' + host.alarm!.snapshot)" mode="aspectFill"/>
      <view class="qh-dialog__titlerow"><text class="qh-dialog__title">{{ host.alarm!.species }} · {{ host.alarm!.count }} 只</text><text :class="alarmClass(host.alarm!.status)">{{ names(host.alarm!.status) }}</text></view>
      <view v-if="host.detailAdvice?.protection" class="eco-pill" @click="host.modal = ''; host.viewSpeciesGuide(host.alarm!.species)">
        <text class="eco-pill__tag">生态护鸟</text>
        <text class="eco-pill__txt">{{ host.detailAdvice.protection }} · 查看知识卡 ›</text>
      </view>
      <view class="qh-infogrid">
        <view class="qh-infogrid__row">
          <view class="qh-infocell"><text class="qh-infocell__label">置信度</text><text class="qh-infocell__value">{{ (host.alarm!.confidence * 100).toFixed(0) }}%</text></view>
          <view class="qh-infocell"><text class="qh-infocell__label">发现时间</text><text class="qh-infocell__value">{{ clock(host.alarm!.at) }}</text></view>
        </view>
        <view class="qh-infogrid__row">
          <view class="qh-infocell"><text class="qh-infocell__label">录像位置</text><text class="qh-infocell__value">{{ host.alarm!.video_time.toFixed(1) }}s</text></view>
          <view class="qh-infocell"><text class="qh-infocell__label">监控点</text><text class="qh-infocell__value">东区·01</text></view>
        </view>
      </view>
      <view class="qh-btnrow">
        <button class="qh-btn qh-btn--half qh-btn--ghost-danger" :disabled="host.store.busy" @click="host.alarm!.status === 'new' ? host.run(async() => { await host.store.mutate('/alarms/' + host.alarm!.id + '/ignore'); host.modal = '' }) : host.replayAlarm(host.alarm!)">{{ host.alarm!.status === 'new' ? '忽略' : '回看视频' }}</button>
        <button class="qh-btn qh-btn--half qh-btn--primary" :disabled="host.store.busy" @click="host.alarm!.status === 'new' ? host.handle() : host.modal = ''">{{ host.alarm!.status === 'new' ? '确认驱离' : '关闭' }}</button>
      </view>
      <view class="qh-btnrow" style="margin-top:8px">
        <button class="qh-btn qh-btn--half qh-btn--secondary as-ask-btn" style="margin-top:0" @click="host.askAIAbout(host.alarm!)">问 AI 怎么处理</button>
        <button class="qh-btn qh-btn--half qh-btn--secondary fp-mark-btn" @click="host.openFeedback(host.alarm!)">
          {{ host.alarm!.feedback_reason ? '已标误报 · ' + feedbackReasonLabel(host.alarm!.feedback_reason) : '标记误报' }}
        </button>
      </view>
    </view>
  </view>

  <!-- ======================= 弹窗:本园档案配置(果树与物候期) ======================= -->
  <view v-if="host.modal === 'mOrchard'" class="qh-mask qh-mask--bottom is-open" @click.self="host.modal = ''">
    <view class="qh-sheet">
      <view class="qh-sheet__grab"/>
      <view class="qh-sheet__titlerow">
        <text class="qh-sheet__title">本园档案 · 因地制宜护果</text>
        <button class="qh-iconbtn--sm" aria-label="关闭本园档案配置" @click="host.modal = ''">×</button>
      </view>
      <text class="fp-sub mono">
        当前定位：{{ orchardState.place?.name || orchardState.profile.location_name || '未定位（可点顶部地区条设置）' }} · {{ orchardZoneLabel }}
      </text>

      <text class="oc-sec">主栽果树（已按所在果区优先排序）</text>
      <view class="oc-fruits">
        <view
          v-for="item in orchardFruitsList"
          :key="item.id"
          class="oc-chip"
          :class="{ 'is-on': orchardFruit === item.id }"
          @click="orchardFruit = item.id"
        >
          <text class="oc-chip__t">{{ item.name }}</text>
          <text v-if="item.recommended" class="oc-chip__rec">本区常见</text>
        </view>
      </view>

      <text class="oc-sec">当前物候期（支持大棚/早晚熟手动覆盖）</text>
      <view class="oc-mode">
        <button class="oc-mbtn" :class="{ 'is-on': orchardStageMode === 'auto' }" @click="orchardStageMode = 'auto'">
          自动推算（{{ orchardAutoStageLabel }}）
        </button>
        <button class="oc-mbtn" :class="{ 'is-on': orchardStageMode === 'manual' }" @click="orchardStageMode = 'manual'; orchardStage = orchardAutoStage">
          手动指定阶段
        </button>
      </view>
      <view v-if="orchardStageMode === 'manual'" class="oc-stages">
        <view
          v-for="st in GROWTH_STAGES"
          :key="st.id"
          class="fp-opt"
          :class="{ 'is-on': orchardStage === st.id }"
          @click="orchardStage = st.id"
        >
          <text class="fp-opt__t">{{ st.label }}</text>
          <text class="fp-opt__d">{{ st.desc }}</text>
        </view>
      </view>

      <button
        class="qh-btn qh-btn--primary"
        :disabled="host.store.busy"
        @click="host.run(() => host.saveOrchardProfile({
          fruit: orchardFruit,
          stage_mode: orchardStageMode,
          stage: orchardStageMode === 'manual' ? orchardStage : orchardAutoStage,
          location_name: orchardState.place?.name ?? orchardState.profile.location_name,
          latitude: orchardState.place?.latitude ?? orchardState.profile.latitude,
          longitude: orchardState.place?.longitude ?? orchardState.profile.longitude,
        }))"
      >{{ host.store.busy ? '正在保存…' : '保存本园档案' }}</button>
      <text class="qh-svcinfo">保存后将联动首页防鸟与农事策略、驱离物候提醒及 AI 助手果园上下文（按账号独立保存）</text>
    </view>
  </view>

  <!-- ======================= 弹窗:标记误报反馈 ======================= -->
  <view v-if="host.modal === 'mFeedback' && host.feedbackTarget" class="qh-mask qh-mask--bottom is-open" @click.self="host.modal = ''">
    <view class="qh-sheet">
      <view class="qh-sheet__grab"/>
      <view class="qh-sheet__titlerow">
        <text class="qh-sheet__title">标记误报 · 校准阈值</text>
        <button class="qh-iconbtn--sm" aria-label="关闭误报反馈" @click="host.modal = ''">×</button>
      </view>
      <text class="fp-sub mono">
        {{ host.feedbackTarget!.species }} ×{{ host.feedbackTarget!.count }} · 置信 {{ Math.round(host.feedbackTarget!.confidence * 100) }}% · 录像 {{ host.feedbackTarget!.video_time.toFixed(1) }}s
      </text>
      <view class="fp-grid">
        <view
          v-for="item in FEEDBACK_REASONS"
          :key="item.id"
          class="fp-opt"
          :class="{ 'is-on': feedbackReason === item.id }"
          @click="feedbackReason = item.id"
        >
          <text class="fp-opt__t">{{ item.label }}</text>
          <text class="fp-opt__d">{{ item.desc }}</text>
        </view>
      </view>
      <view class="qh-input" style="min-height:38px">
        <input v-model="feedbackNote" type="text" placeholder="补充说明（选填，例如：树叶晃动反光）" maxlength="120" />
      </view>
      <button
        class="qh-btn qh-btn--primary"
        :disabled="host.store.busy"
        @click="host.run(() => host.submitFeedback(feedbackReason, feedbackNote))"
      >{{ host.store.busy ? '正在提交…' : (host.feedbackTarget!.status === 'new' ? '提交误报反馈并忽略' : '保存误报反馈') }}</button>
      <text class="qh-svcinfo">误报记录将按物种聚合在「数据分析 → 误报反馈与阈值建议」，辅助优化识别阈值</text>
    </view>
  </view>

  <!-- ======================= 弹窗:确认执行 ======================= -->
  <view v-if="host.modal === 'mConfirm'" class="qh-mask qh-mask--center is-open" @click.self="host.modal = ''">
    <view class="qh-dialog">
      <view class="qh-dialog__hang"/>
      <view style="width:44px;height:44px;background:var(--accent);color:var(--accent-fg);border:2px solid var(--ink-900);display:flex;align-items:center;justify-content:center;">
        <svg width="20" height="20" viewBox="0 0 20 20" fill="none"><path d="M3 8v4h3l4 3.5v-11L6 8H3z" fill="currentColor"/><path d="M13 7a4.5 4.5 0 010 6M15.5 5a8 8 0 010 10" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>
      </view>
      <text class="qh-dialog__title">确认启动非接触声光驱离？</text>
      <text class="qh-dialog__desc">{{ host.activeMode.desc }}</text>

      <!-- 保护物种与物候护果提醒(既护果也护鸟) -->
      <view v-if="host.confirmAdvice?.protection || host.confirmAdvice?.orchardNote" class="eco-card">
        <view v-if="host.confirmAdvice?.protection" class="eco-card__hd">
          <text class="eco-card__badge">护鸟提醒</text>
          <text class="eco-card__sp">{{ host.confirmAdvice.species }} · {{ host.confirmAdvice.protection }}</text>
        </view>
        <text v-if="host.confirmAdvice?.ecoNote" class="eco-card__desc">{{ host.confirmAdvice.ecoNote }}</text>
        <text v-if="host.confirmAdvice?.orchardNote" class="eco-card__desc eco-card__orch">🌱 {{ host.confirmAdvice.orchardNote }}</text>
        <button
          v-if="host.confirmAdvice.recommendGentle && (host.mode !== 'acoustic' || host.duration !== 3)"
          class="eco-card__btn"
          @click="host.applyGentleMode"
        >切换温和驱离（仅声波 · 3 秒）</button>
        <text v-else-if="host.confirmAdvice.recommendGentle" class="eco-card__ok mono">✓ 当前已选温和驱离（声波 · 3 秒）</text>
      </view>

      <!-- 防鸟习惯化轮换建议 -->
      <view v-if="host.confirmAdvice?.habituation" class="eco-card eco-card--hab">
        <view class="eco-card__hd">
          <text class="eco-card__badge hab">防习惯化</text>
          <text class="eco-card__sp">短期返场 {{ host.confirmAdvice.habituation.returnCount }} 次</text>
        </view>
        <text class="eco-card__desc">{{ host.confirmAdvice.habituation.note }}</text>
        <button
          v-if="host.mode !== host.confirmAdvice.habituation.nextMode || host.duration !== host.confirmAdvice.habituation.nextDuration"
          class="eco-card__btn"
          @click="host.applyHabituationRotation"
        >采用轮换方案（{{ modeCn[host.confirmAdvice.habituation.nextMode] }} · {{ host.confirmAdvice.habituation.nextDuration }} 秒）</button>
        <text v-else class="eco-card__ok mono">✓ 已采用防习惯化轮换参数</text>
      </view>

      <view class="qh-confinfo">
        <view class="qh-confinfo__row"><text class="qh-confinfo__label">执行参数</text><text class="qh-confinfo__value">{{ modeCn[host.mode] }} · {{ host.duration }} 秒 · 定时结束</text></view>
        <view class="qh-confinfo__row"><text class="qh-confinfo__label">关联事件</text><text class="qh-confinfo__value">{{ host.selectedAlarm || '手动操作' }}<text v-if="host.selectedExtraAlarms.length">（含同群 +{{ host.selectedExtraAlarms.length }} 报）</text></text></view>
        <view class="qh-confinfo__row"><text class="qh-confinfo__label">执行设备</text><text class="qh-confinfo__value">{{ host.activeMode.device }} · {{ host.offline ? '离线' : '在线' }}</text></view>
      </view>
      <view class="qh-btnrow">
        <button class="qh-btn qh-btn--half qh-btn--ghost-danger" @click="host.modal = ''">取消</button>
        <button class="qh-btn qh-btn--half qh-btn--primary" :disabled="host.store.busy" @click="host.run(host.execute)">{{ host.store.busy ? '正在提交…' : '确认执行' }}</button>
      </view>
      <text class="qh-confnote">模拟执行器 · 不会控制真实硬件</text>
    </view>
  </view>

  <!-- ======================= 弹窗:操作记录 ======================= -->
  <view v-if="host.modal === 'mLog' && host.command" class="qh-mask qh-mask--bottom is-open" @click.self="host.modal = ''">
    <view class="qh-sheet">
      <view class="qh-sheet__grab"/>
      <view class="qh-sheet__titlerow">
        <view><text class="qh-sheet__title">操作记录</text><text style="display:block;font-size:var(--text-xs);color:var(--ink-400);margin-top:3px;">{{ host.command!.id }}<text v-if="host.command!.alarm_id"> · {{ host.command!.alarm_id }}</text></text></view>
        <view class="qh-iconbtn--sm" @click="host.modal = ''"><svg width="12" height="12" viewBox="0 0 12 12" fill="none"><path d="M2 2l8 8M10 2l-8 8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg></view>
      </view>
      <view class="qh-tl">
        <view class="qh-tl__item"><view class="qh-tl__dot qh-tl__dot--confirm"/><view class="qh-tl__info"><view class="qh-tl__head"><text class="qh-tl__title">人工确认</text><text class="qh-tl__time">{{ time(host.command!.at) }}</text></view><text class="qh-tl__msg">确认了下发一次 {{ host.command!.duration }} 秒驱离操作</text></view></view>
        <view class="qh-tl__item"><view class="qh-tl__dot" :class="host.command!.started_at ? 'qh-tl__dot--running' : 'qh-tl__dot--confirm'"/><view class="qh-tl__info"><view class="qh-tl__head"><text class="qh-tl__title">{{ host.command!.started_at ? '开始执行' : '尚未执行' }}</text><text v-if="host.command!.started_at" class="qh-tl__time">{{ time(host.command!.started_at) }}</text></view><text class="qh-tl__msg">{{ host.command!.mode === 'infrared' ? '红外驱鸟器 02' : host.command!.mode === 'both' ? '双模驱离系统（声学+红外）' : '声学驱鸟器 01' }} · 时长 {{ host.command!.duration }} 秒 · 定时结束</text></view></view>
        <view class="qh-tl__item"><view class="qh-tl__dot" :class="host.command!.status === 'completed' ? 'qh-tl__dot--done' : host.command!.status === 'failed' ? 'qh-tl__dot--confirm' : 'qh-tl__dot--running'"/><view class="qh-tl__info"><view class="qh-tl__head"><text class="qh-tl__title">{{ names(host.command!.status) }}</text><text v-if="host.command!.ended_at" class="qh-tl__time">{{ time(host.command!.ended_at) }}</text></view><text class="qh-tl__msg">{{ host.command!.message }}</text></view></view>
      </view>
      <text class="qh-svcinfo">{{ host.command!.status === 'completed' ? '此记录只证明模拟指令完成，不代表真实驱鸟成功' : '未完成的操作不会将告警标记为已处理' }}</text>
    </view>
  </view>
</template>

<style scoped>
/* AI 助手整页态:紧贴顶部 TopWeatherClock(28px + safe-area) 下方铺满至底端,绝不被顶部天气栏遮住返回键 */
.page--assistant {
  position: absolute;
  top: calc(28px + env(safe-area-inset-top));
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 18;
  background: var(--dither-light);
}
.as-page {
  padding-bottom: calc(12px + env(safe-area-inset-bottom));
}
.as-back-btn {
  display: inline-flex;
  align-items: center;
  min-height: 24px;
  padding: 0 4px 0 0;
  cursor: pointer;
}
.as-mini-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 20px;
  padding: 0 8px;
  border: 1.5px solid currentColor;
  font-size: 10px;
  font-weight: 800;
  color: var(--ink-900);
  background: transparent;
  cursor: pointer;
}
/* 告警详情「问 AI 怎么处理」:全宽次级按钮,accent 描边以示 AI 入口 */
.as-ask-btn {
  width: 100%;
  margin-top: 8px;
  border: 2px solid var(--accent);
  color: var(--accent);
  background: var(--surface-card);
}
/* 生态护鸟与防习惯化提醒卡 */
.eco-pill {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 5px 8px;
  border: 1.5px solid var(--ink-900);
  background: var(--surface-sunken);
  cursor: pointer;
}
.eco-pill__tag {
  font-size: 9.5px;
  font-weight: 900;
  padding: 1px 5px;
  background: var(--ink-900);
  color: var(--surface-card);
  flex-shrink: 0;
}
.eco-pill__txt {
  font-size: 10.5px;
  font-weight: 700;
  color: var(--ink-900);
}
.eco-card {
  border: 2px solid var(--ink-900);
  background: var(--surface-sunken);
  padding: 8px 10px;
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.eco-card--hab {
  border-style: dashed;
}
.eco-card__hd {
  display: flex;
  align-items: center;
  gap: 6px;
}
.eco-card__badge {
  font-size: 9.5px;
  font-weight: 900;
  padding: 1px 6px;
  background: var(--accent);
  color: var(--accent-fg);
  flex-shrink: 0;
}
.eco-card__badge.hab {
  background: var(--warn-bg);
  color: var(--warn-fg);
}
.eco-card__sp {
  font-size: 11px;
  font-weight: 800;
  color: var(--ink-900);
  min-width: 0;
}
.eco-card__desc {
  font-size: 10.5px;
  line-height: 1.45;
  color: var(--ink-700);
}
.eco-card__orch {
  font-weight: 700;
  color: #1b4332;
  padding-top: 3px;
  border-top: 1px dashed var(--line-strong);
}
.oc-sec {
  font-size: 11px;
  font-weight: 900;
  color: var(--ink-900);
  margin-top: 2px;
}
.oc-fruits {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 6px;
}
.oc-chip {
  border: 2px solid var(--ink-900);
  background: var(--surface-card);
  padding: 7px 8px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  cursor: pointer;
}
.oc-chip.is-on {
  background: var(--accent);
  color: var(--accent-fg);
}
.oc-chip__t {
  font-size: 11.5px;
  font-weight: 900;
}
.oc-chip__rec {
  font-size: 8.5px;
  font-weight: 800;
  padding: 1px 4px;
  border: 1px solid currentColor;
  opacity: 0.85;
}
.oc-mode {
  display: flex;
  gap: 6px;
}
.oc-mbtn {
  flex: 1;
  min-height: 32px;
  padding: 6px 6px;
  line-height: 1.3;
  border: 2px solid var(--ink-900);
  background: var(--surface-card);
  color: var(--ink-900);
  font-size: 10.5px;
  font-weight: 800;
  cursor: pointer;
}
.oc-mbtn.is-on {
  background: var(--accent);
  color: var(--accent-fg);
}
.oc-stages {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px;
}
.eco-card__btn {
  margin-top: 2px;
  min-height: 30px;
  border: 1.5px solid var(--ink-900);
  border-radius: 0;
  background: var(--surface-card);
  color: var(--ink-900);
  font-size: 10.5px;
  font-weight: 800;
  cursor: pointer;
}
.eco-card__ok {
  font-size: 10px;
  font-weight: 800;
  color: var(--ink-700);
}
/* 误报反馈弹窗 */
.fp-mark-btn {
  border: 2px solid var(--ink-900);
  color: var(--ink-900);
  background: var(--surface-sunken);
  font-size: 11.5px;
  height: auto;
  min-height: 44px;
  padding: 6px 8px;
  line-height: 1.3;
  white-space: normal;
  text-align: center;
}
.fp-sub {
  font-size: 10.5px;
  color: var(--ink-500);
}
.fp-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}
.fp-opt {
  border: 2px solid var(--ink-900);
  background: var(--surface-card);
  padding: 8px 9px;
  cursor: pointer;
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.fp-opt.is-on {
  background: var(--accent);
  color: var(--accent-fg);
}
.fp-opt__t {
  font-size: 12px;
  font-weight: 900;
}
.fp-opt__d {
  font-size: 9.5px;
  opacity: 0.85;
  line-height: 1.35;
}
</style>
