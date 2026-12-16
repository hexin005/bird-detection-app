// AppHost 上下文:跨主题共享的业务状态与统一语义动作。
// 所有主题布局/页面只通过 inject(hostKey) 发语义调用,不各自持有业务状态。
import { computed, reactive, ref } from 'vue'
import { ApiError, useOrchard } from '../../store'
import type { Alarm, AutoRule, Command, Event, FeedbackReason, LibrarySummary, Patrol, Preferences, SpeciesKnowledge } from '../../types'
import { askAssistant, assistantState, resetAssistant, stopAssistant } from '../../data/assistantStore'
import { applyTheme, startupTheme, type ThemeId } from '../../theme'
import { adviseRepel } from '../../utils/repelAdvisor'
import { resolveOrchardMeta, type FruitId, type GrowthStageId } from '../../utils/orchardAdvisor'
import { applyServerOrchardProfile, effectiveOrchardProfile } from '../../data/orchardContext'
import { useWorkspace } from './useWorkspace'

export type PageId = 'monitor' | 'alarms' | 'control' | 'records' | 'guide' | 'me' | 'themes' | 'analytics'
export type RepelMode = 'acoustic' | 'infrared' | 'both'

export const statusNames: Record<string, string> = {
  new: '待处理', processing: '执行中', handled: '已处理', ignored: '已忽略',
  pending: '待执行', running: '执行中', completed: '已完成', failed: '执行超时',
  cancelled: '已停止', unknown: '结果未知', idle: '未开始', starting: '加载模型',
  stopping: '正在停止', stopped: '已停止', ended: '检测完成', interrupted: '服务中断', error: '检测异常',
}
export const names = (v: string) => statusNames[v] || v
export const time = (v: number) => new Date(v * 1000).toLocaleString('zh-CN', { hour12: false })
export const clock = (v: number) => new Date(v * 1000).toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit' })
export const shortTime = (v: number) => new Date(v * 1000).toLocaleString('zh-CN', { hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
export const notify = (m: string) => uni.showToast({ title: m, icon: 'none', duration: 3000 })

/* 徽标映射：监控 8 态 / 告警 4 态 / 指令 6 态，全部落到 qh-badge 体系 */
const monBadge: Record<string, string> = { idle: 'neutral', starting: 'info', running: 'running', stopping: 'info', stopped: 'neutral', ended: 'ended', interrupted: 'new', error: 'failed' }
export const monClass = (st: string) => 'qh-badge qh-badge--' + (monBadge[st] || 'ended')
export const alarmClass = (st: string) => 'qh-badge qh-badge--' + st
export const badgeText = (st: string) => st === 'running' ? '正在监测' : names(st)

export const modeMeta: Record<RepelMode, { name: string; device: string; code: string; desc: string }> = {
  acoustic: { name: '声学驱鸟器 01', device: '声学驱鸟器 01', code: '东区果园 · ACOUSTIC 01', desc: '设备将以声波方式驱离鸟类，定时结束后自动停止。' },
  infrared: { name: '红外驱鸟器 02', device: '红外驱鸟器 02', code: '东区果园 · INFRARED 02', desc: '设备将以红外脉冲方式驱离鸟类，定时结束后自动停止。' },
  both: { name: '双模驱离系统', device: '声学 01 + 红外 02', code: '东区果园 · DUAL-MODE', desc: '声波与红外脉冲将同时执行，双模联动驱离鸟类，定时结束后自动停止。' },
}
export const modeCn: Record<RepelMode, string> = { acoustic: '声波', infrared: '红外', both: '双模' }
export const triggerCn: Record<string, string> = { alarm_any: '告警出现', alarm_burst: '10 分钟内 ≥3 报' }
export const FEEDBACK_REASONS: { id: FeedbackReason; label: string; desc: string }[] = [
  { id: 'wrong_species', label: '认错鸟种', desc: '实际为其他鸟种或益鸟' },
  { id: 'outside_zone', label: '不在挂果区', desc: '仅路过画面边缘，未靠近果实' },
  { id: 'blurry', label: '画质模糊/阴影', desc: '逆光、枝叶遮挡或抖动误判' },
  { id: 'non_bird', label: '非鸟类目标', desc: '落叶、光斑或飞虫被误认' },
]
export const feedbackReasonLabel = (reason?: string | null) =>
  FEEDBACK_REASONS.find(item => item.id === reason)?.label || ''

/** 检测完成却无告警的可读原因(后端 alarm_diag),供汇总卡友好提示 */
export function alarmDiagText(diag?: { reason: string; max_confidence: number; threshold: number; longest_streak: number; required: number } | null): string {
  if (!diag) return ''
  const pct = (v: number) => Math.round(v * 100)
  switch (diag.reason) {
    case 'low_conf': return `检出鸟类但置信度偏低（最高 ${pct(diag.max_confidence)}% ＜ 阈值 ${pct(diag.threshold)}%），未触发告警 · 可在设置调低置信度阈值`
    case 'short_streak': return `鸟类停留太短（最长连续 ${diag.longest_streak} 帧 ＜ 要求 ${diag.required} 帧），未触发告警 · 可在设置调小连续检出帧数`
    case 'merged': return `已达告警条件，但同鸟种在合并间隔内被吸收 · 见告警页该鸟种记录`
    default: return ''
  }
}

/* R1 巡逻日志:事件按指令链(ref=C*)归组,自动化上下文事件作为组副标题 */
export type EventGroup = {
  key: string; kind: 'command' | 'detection' | 'ignored' | 'auto'
  ref: string; title: string; status?: string; automatic: boolean; autoMsg?: string
  lines: Event[]; at: number; day: string; today: boolean
}

export function createHost() {
  const store = useOrchard()
  const page = ref<PageId>('monitor')
  const modal = ref('')
  const selectedAlarm = ref<string | null>(null)
  /** 合并鸟群事件下附带的同组告警 ID:主告警提交驱离成功后一并归并清理,避免同群重复告警残留 */
  const selectedExtraAlarms = ref<string[]>([])
  /** 误报反馈弹窗绑定的告警对象与变更计数（供筛选列表刷新） */
  const feedbackTarget = ref<Alarm | null>(null)
  const feedbackVersion = ref(0)
  const mode = ref<RepelMode>('both')
  const duration = ref(5)
  const recordMode = ref('videos'), archiveTask = ref(''), archiveTime = ref(0), archiveNonce = ref(0)
  const recordFilter = ref('all')
  const detailId = ref('')
  const preferences = reactive<Preferences>({ scenario: 'normal', confidence: .45, consecutive: 3, cooldown: 60 })
  const older = ref<Event[]>([]), historyEnd = ref(false)
  /** 时间轴(只记鸟情)专用:检测事件单独分页,避免混入指令/自动化事件导致「加载更多」空点 */
  const detectionEnd = ref(false)
  const fetchedAlarm = ref<Alarm | null>(null), fetchedCommand = ref<Command | null>(null)
  const theme = ref<ThemeId>(startupTheme())
  const rules = ref<AutoRule[]>([])
  const patrol = ref<Patrol | null>(null)
  /** 记录页统计(一检一记):今日/累计的检测场次与发现鸟数,进入记录页时刷新 */
  const recordsSummary = ref<LibrarySummary | null>(null)
  /** 告警页物种过滤(状态提升到 host:图鉴「查看该鸟告警」等语义动作可外部设置) */
  const alarmSpecies = ref('')
  /** 记录页单日筛选(''=全部,YYYY-MM-DD=只看该日;B 检测记录/视频档案走后端 date,C 时间轴客户端过滤) */
  const recordDate = ref('')
  const guideSpecies = ref('')
  /** AI 助手三态:按钮(两者皆 false)/小窗(open)/整页(max);消息与草稿在 data/assistantStore,切态不丢 */
  const assistantOpen = ref(false)
  const assistantMax = ref(false)
  /** 鸟类知识库缓存(用于驱离前保护物种提醒与危害分级判定,未加载时自动回落静态表) */
  const knowledgeMap = ref<Map<string, SpeciesKnowledge>>(new Map())

  const s = computed(() => store.state)
  const alarm = computed(() => s.value?.alarms.find(a => a.id === detailId.value) || (fetchedAlarm.value?.id === detailId.value ? fetchedAlarm.value : null))
  const selectedAlarmRow = computed(() => selectedAlarm.value
    ? (s.value?.alarms.find(a => a.id === selectedAlarm.value) || (fetchedAlarm.value?.id === selectedAlarm.value ? fetchedAlarm.value : null))
    : null)
  function orchardContextFor(species?: string | null) {
    const meta = resolveOrchardMeta(effectiveOrchardProfile())
    return {
      fruitName: meta.fruit.name,
      stage: meta.stageId,
      stageLabel: meta.stageLabel,
      isKeyBird: !!species && meta.fruit.keyBirds.includes(species),
    }
  }
  const confirmAdvice = computed(() => adviseRepel({
    alarm: selectedAlarmRow.value,
    alarms: s.value?.alarms || [],
    commands: s.value?.commands || [],
    knowledge: knowledgeMap.value,
    orchard: orchardContextFor(selectedAlarmRow.value?.species),
  }))
  const detailAdvice = computed(() => adviseRepel({
    alarm: alarm.value,
    alarms: s.value?.alarms || [],
    commands: s.value?.commands || [],
    knowledge: knowledgeMap.value,
    orchard: orchardContextFor(alarm.value?.species),
  }))
  const command = computed(() => s.value?.commands.find(c => c.id === detailId.value) || (fetchedCommand.value?.id === detailId.value ? fetchedCommand.value : null))
  const pending = computed(() => s.value?.alarms.filter(a => a.status === 'new') || [])
  const events = computed(() => {
    const unique = new Map<number, Event>()
    for (const e of [...older.value, ...(s.value?.events || [])]) unique.set(e.id, e)
    return [...unique.values()].sort((a, b) => b.id - a.id).filter(e => recordFilter.value === 'all' || (recordFilter.value === 'detection' ? e.kind === 'detection' : e.kind !== 'detection'))
  })
  const remaining = computed(() => store.active ? Math.min(store.active.duration, Math.max(0, Math.ceil(store.active.duration - (store.now - (store.active.started_at || store.now))))) : 0)
  const offline = computed(() => s.value?.settings.scenario === 'offline')
  const activeMode = computed(() => modeMeta[mode.value])
  const tickerText = computed(() => {
    const items = (s.value?.events || []).slice(0, 5).map(e => `${clock(e.at)} ${e.message}`)
    return items.length ? items.join('  ｜  ') + '  ｜  ' : '暂无鸟情播报 — 开始监测后自动滚动  ｜  '
  })
  const todayAlarms = ref(0)
  /** R1 巡逻日志:把事件流归组——指令链(确认→执行→回执)合并,自动化事件做组标题,检测/忽略为单行 */
  const groupedEvents = computed<EventGroup[]>(() => {
    const now = new Date()
    const today = `${now.getFullYear()}-${now.getMonth()}-${now.getDate()}`
    const dayOf = (ts: number) => {
      const d = new Date(ts * 1000)
      const key = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`
      return { key, label: `${d.getMonth() + 1}月${d.getDate()}日`, today: key === today }
    }
    const groups: EventGroup[] = []
    const byRef = new Map<string, EventGroup>()
    for (const e of [...events.value].sort((a, b) => a.id - b.id)) {
      const chain = e.kind !== 'detection' && e.kind !== 'ignored' && e.ref_id.startsWith('C')
      const day = dayOf(e.at)
      if (chain && byRef.has(e.ref_id)) {
        const g = byRef.get(e.ref_id)!
        g.lines.push(e)
        g.at = e.at
        g.status = e.kind
        continue
      }
      if (e.kind === 'automation' && byRef.has(e.ref_id)) {
        const g = byRef.get(e.ref_id)!
        g.autoMsg = e.message
        g.automatic = true
        g.lines.push(e)
        continue
      }
      const kind: EventGroup['kind'] = e.kind === 'detection' ? 'detection' : e.kind === 'ignored' ? 'ignored' : chain ? 'command' : 'auto'
      const g: EventGroup = {
        key: String(e.id), kind, ref: e.ref_id, automatic: false, lines: [e], at: e.at,
        day: day.label, today: day.today,
        title: kind === 'detection' ? e.message : kind === 'ignored' ? e.message : kind === 'auto' ? e.message
          : e.message.startsWith('自动策略触发') ? '自动驱离' : '人工驱离',
        status: chain ? e.kind : undefined,
      }
      if (chain) byRef.set(e.ref_id, g)
      groups.push(g)
    }
    return groups.reverse()
  })

  async function run(action: () => Promise<unknown>) {
    if (store.busy) return
    store.busy = true
    try { await action() } catch (e) { notify((e as Error).message) } finally { store.busy = false }
  }

  function nav(p: PageId) {
    if (p !== 'records') archiveTask.value = ''
    // 离开首页即收起 AI 助手;进行中的流式回答按产品约定中断并标记"已停止"(消息保留)
    if (p !== 'monitor') {
      assistantOpen.value = false
      assistantMax.value = false
      stopAssistant()
    }
    page.value = p
    uni.pageScrollTo({ scrollTop: 0, duration: 0 })
  }
  function openAlarm(a: Alarm) { fetchedAlarm.value = a; detailId.value = a.id; modal.value = 'mAlarm' }
  function openFeedback(a: Alarm) { feedbackTarget.value = a; modal.value = 'mFeedback' }
  async function submitFeedback(reason: FeedbackReason, note = '') {
    const target = feedbackTarget.value
    if (!target) return
    try {
      await store.mutate('/alarms/' + target.id + '/feedback', 'POST', { reason, note: note.trim(), ignore_alarm: true })
    } catch (e) {
      if (e instanceof ApiError && e.status === 405) {
        throw new Error('当前后端服务版本较旧，尚未加载误报接口，请重启后端服务后重试')
      }
      throw e
    }
    if (fetchedAlarm.value?.id === target.id) fetchedAlarm.value = { ...fetchedAlarm.value, feedback_reason: reason }
    feedbackVersion.value++
    modal.value = ''
    feedbackTarget.value = null
    notify('已记录误报反馈，统计页已更新阈值建议')
  }
  async function applySuggestedThreshold(threshold: number) {
    const val = Number(Math.min(0.95, Math.max(0.1, threshold)).toFixed(2))
    await store.mutate('/me/threshold', 'PUT', { confidence: val })
    preferences.confidence = val
    notify(`本人识别阈值已更新为 ${val.toFixed(2)}`)
  }
  function openOrchardProfile() { modal.value = 'mOrchard' }
  async function loadOrchardProfile() {
    try {
      const data = await store.request<{
        fruit: FruitId; stage_mode: 'auto' | 'manual'; stage: GrowthStageId
        location_name: string | null; latitude: number | null; longitude: number | null; configured?: boolean
      }>('/me/orchard')
      applyServerOrchardProfile(data)
    } catch { /* 档案拉取失败时保留本地默认值，不阻塞进入 */ }
  }
  async function saveOrchardProfile(payload: {
    fruit: FruitId; stage_mode: 'auto' | 'manual'; stage: GrowthStageId
    location_name?: string | null; latitude?: number | null; longitude?: number | null
  }) {
    const saved = await store.request<{
      fruit: FruitId; stage_mode: 'auto' | 'manual'; stage: GrowthStageId
      location_name: string | null; latitude: number | null; longitude: number | null; configured?: boolean
    }>('/me/orchard', 'PUT', payload)
    applyServerOrchardProfile(saved)
    modal.value = ''
    notify('本园档案已保存，护果与农事建议已更新')
  }
  function openFruitZoneSetup() {
    const ws = useWorkspace(store)
    ws.zoneOpenRequested.value = true
    nav('monitor')
    notify('请在视频首帧上依次点选挂果区两个对角')
  }
  function replayTaskTime(taskId: string, videoTime: number) {
    modal.value = ''; recordMode.value = 'videos'; recordDate.value = ''
    archiveTask.value = taskId; archiveTime.value = videoTime
    archiveNonce.value++; nav('records')
  }
  function replayAlarm(a: Alarm) {
    replayTaskTime(a.task_id, a.video_time)
  }
  function settings() { if (s.value) Object.assign(preferences, s.value.settings); modal.value = 'mSet' }
  function openScene(taskId?: unknown) {
    if (typeof window === 'undefined') return
    // 场景挂载在后端 /scene/；开发时前端在 5178，必须用后端绝对地址。
    // taskId 仅接受字符串(模板里 @click="host.openScene" 会把 MouseEvent 传进来,需忽略)
    const task = typeof taskId === 'string' && taskId ? `?task=${encodeURIComponent(taskId)}` : ''
    const base = (store.server || window.location.origin).replace(/\/$/, '')
    window.open(base + '/scene/' + task, '_blank')
  }
  function handle() { selectedAlarm.value = detailId.value; selectedExtraAlarms.value = []; modal.value = 'mConfirm' }
  async function execute() {
    const extras = [...selectedExtraAlarms.value]
    await store.command(duration.value, selectedAlarm.value, mode.value)
    if (extras.length) {
      for (const id of extras) {
        try { await store.request('/alarms/' + id + '/ignore', 'POST') } catch { /* 已处理则跳过 */ }
      }
      await store.sync()
    }
    modal.value = ''; selectedAlarm.value = null; selectedExtraAlarms.value = []
    notify(extras.length ? `已提交驱离（并归并同群 ${extras.length} 条重复告警）` : '已提交至模拟执行器')
  }
  async function inspectEvent(e: Event) {
    const isAlarm = e.ref_id.startsWith('A')
    if (!(isAlarm ? s.value?.alarms : s.value?.commands)?.find(x => x.id === e.ref_id)) {
      const row = await store.request<Alarm | Command>('/detail/' + (isAlarm ? 'alarms' : 'commands') + '/' + e.ref_id)
      if (isAlarm) fetchedAlarm.value = row as Alarm
      else fetchedCommand.value = row as Command
    }
    detailId.value = e.ref_id; modal.value = isAlarm ? 'mAlarm' : 'mLog'
  }
  async function loadHistory() {
    const before = Math.min(...[...older.value, ...(s.value?.events || [])].map(e => e.id))
    const result = await store.request<{ items: Event[] }>('/history?kind=events&before=' + before)
    older.value.push(...result.items); historyEnd.value = result.items.length < 100
  }
  /** 时间轴续拉:只取检测事件,保证每次「加载更多」都有鸟情行可见(或到底隐藏按钮) */
  async function loadDetectionHistory() {
    const ids = [...older.value, ...(s.value?.events || [])].filter(e => e.kind === 'detection').map(e => e.id)
    const query = ids.length ? '/history?kind=detection&before=' + Math.min(...ids) : '/history?kind=detection'
    const result = await store.request<{ items: Event[] }>(query)
    older.value.push(...result.items); detectionEnd.value = result.items.length < 100
  }
  /** 统一忽略动作(主题页语义调用;告警弹窗同款接口) */
  async function requestIgnore(id: string) {
    await store.mutate('/alarms/' + id + '/ignore')
    notify('已忽略该告警')
  }
  /** 批量忽略(合并鸟群事件整组忽略 / 告警页一键全部忽略) */
  async function requestIgnoreMany(ids: string[]) {
    const unique = [...new Set(ids)].filter(Boolean)
    if (!unique.length) return
    if (unique.length === 1) return requestIgnore(unique[0])
    let ok = 0
    for (const id of unique) {
      try { await store.request('/alarms/' + id + '/ignore', 'POST'); ok++ } catch { /* 单条已被处理不中断 */ }
    }
    await store.sync()
    notify(`已批量忽略 ${ok} 条告警`)
  }
  /** 今日检测告警数(语义=告警事件,口径见 /api/stats);供各主题 HUD/信号牌使用 */
  async function refreshToday() {
    try {
      const stats = await store.request<{ breakdown: Record<string, number> }>('/stats?range=today')
      const b = stats.breakdown
      todayAlarms.value = b.new + b.processing + b.handled + b.ignored
    } catch { todayAlarms.value = 0 }
  }
  /** 记录页统计(口径=已归档任务,鸟数=各场峰值合计,见 /api/library/summary) */
  async function loadRecordsSummary() {
    try { recordsSummary.value = await store.request<LibrarySummary>('/library/summary') } catch { recordsSummary.value = null }
  }
  /** 拉取知识库保护级别(静默兜底,失败时 repelAdvisor 使用内置逐种核实表) */
  async function loadKnowledge() {
    try {
      const res = await store.request<{ items: SpeciesKnowledge[] }>('/knowledge')
      knowledgeMap.value = new Map(res.items.map(k => [k.name, k]))
    } catch { /* fallback to STATIC_MAP */ }
  }
  /** 保护物种温和驱离一键切换:仅声波 · 3秒 */
  function applyGentleMode() {
    mode.value = 'acoustic'
    duration.value = 3
  }
  /** 防习惯化一键轮换:切到顾问推荐的方式与时长 */
  function applyHabituationRotation() {
    const h = confirmAdvice.value?.habituation
    if (!h) return
    mode.value = h.nextMode
    duration.value = h.nextDuration
  }
  /** A1 分诊台:跳过详情直接弹确认框驱离指定告警(可选附带同组重复告警 ID) */
  function quickRepel(id: string, extraIds: string[] = []) {
    selectedAlarm.value = id
    selectedExtraAlarms.value = extraIds
    modal.value = 'mConfirm'
  }
  /** 图鉴详情 → 告警页按物种过滤(过滤状态在 host.alarmSpecies,BirdAlarms watch 它自动刷新) */
  function viewSpeciesAlarms(name: string) {
    alarmSpecies.value = name
    nav('alarms')
  }
  function viewSpeciesGuide(name: string) {
    guideSpecies.value = name
    nav('guide')
  }
  /** 告警详情「问 AI 怎么处理」:关掉详情弹窗(其遮罩层级高于助手窗),打开助手小窗并携带告警上下文自动提问;
   *  alarm_id 随提问传给后端,AI 建议按钮可直接对该告警执行;流式进行中则预填草稿 */
  function askAIAbout(a: Alarm) {
    const pct = Math.round((a.confidence || 0) * 100)
    const question = `刚检测到${a.species} ${a.count} 只（置信度 ${pct}%），这条告警现在该怎么处理？`
    modal.value = ''
    assistantOpen.value = true
    assistantMax.value = false
    if (assistantState.busy) {
      assistantState.draft = question
      notify('AI 正在回答上一条，问题已填入输入框')
    } else {
      void askAssistant(question, { server: store.server, token: store.token }, a.id)
    }
  }
  /** AI 助手处置建议按钮:点击即确认并真实执行(用户已确认此交互),完成后回到告警页。
   *  alarm_id 为空 = 该鸟种当前无待处理告警,提示后打开告警页人工处理;409 冲突经 run 统一 toast,不跳页。 */
  async function applyAdvice(advice: { action: 'repel' | 'ignore'; alarm_id?: string | null }) {
    await run(async () => {
      if (!advice.alarm_id) {
        notify('当前没有待处理告警 · 已打开告警页可手动处理')
        assistantOpen.value = false
        assistantMax.value = false
        nav('alarms')
        return
      }
      if (advice.action === 'ignore') {
        await requestIgnore(advice.alarm_id)
      } else {
        await store.command(duration.value, advice.alarm_id, mode.value)
        notify('已提交驱离指令')
      }
      assistantOpen.value = false
      assistantMax.value = false
      nav('alarms')
    })
  }
  /** S1 自动哨兵:规则/巡逻的读取与变更(错误经 run→toast 呈现) */
  async function loadAutomation() {
    const [r, p] = await Promise.all([
      store.request<{ items: AutoRule[] }>('/automation/rules'),
      store.request<Patrol>('/automation/patrol'),
    ])
    rules.value = r.items
    patrol.value = p
  }
  async function saveRule(patch: Partial<AutoRule>, id?: number) {
    const row = await store.request<AutoRule>(id ? '/automation/rules/' + id : '/automation/rules', id ? 'PUT' : 'POST', id ? patch : patch as Record<string, unknown>)
    if (id) rules.value = rules.value.map(r => (r.id === id ? row : r))
    else rules.value = [...rules.value, row]
    notify(id ? '规则已更新' : '规则已添加')
  }
  async function removeRule(id: number) {
    await store.request('/automation/rules/' + id, 'DELETE')
    rules.value = rules.value.filter(r => r.id !== id)
    notify('规则已删除')
  }
  async function savePatrol(patch: Partial<Patrol>) {
    patrol.value = await store.request<Patrol>('/automation/patrol', 'PUT', patch)
    notify('巡逻计划已保存')
  }
  /** 未提交的确认弹窗在切主题时关闭并清理关联(切主题规则表) */
  function resetTransient() {
    if (modal.value === 'mConfirm' || modal.value === 'mFeedback') {
      modal.value = ''; selectedAlarm.value = null; selectedExtraAlarms.value = []; feedbackTarget.value = null
    }
  }
  /** 切主题:ref + DOM 同步应用(全局缓存写在 applyTheme 内;账号权威偏好存服务端) */
  function setTheme(id: ThemeId) {
    theme.value = id
    applyTheme(id)
  }
  /** 登录/登出时的会话级清理 */
  function onTokenChange(token: string | undefined) {
    modal.value = ''; older.value = []; selectedAlarm.value = null; selectedExtraAlarms.value = []; feedbackTarget.value = null
    historyEnd.value = false; detectionEnd.value = false
    fetchedAlarm.value = fetchedCommand.value = null
    assistantOpen.value = false
    assistantMax.value = false
    resetAssistant()
    if (!token) page.value = 'monitor'
  }

  const host = reactive({
    store, s, page, modal, selectedAlarm, selectedExtraAlarms, feedbackTarget, feedbackVersion, mode, duration, detailId,
    recordMode, archiveTask, archiveTime, archiveNonce, recordFilter,
    preferences, older, historyEnd, fetchedAlarm, fetchedCommand, theme,
    alarm, selectedAlarmRow, confirmAdvice, detailAdvice, command, pending, events, groupedEvents, remaining, offline, activeMode, tickerText, todayAlarms,
    rules, patrol, recordsSummary, alarmSpecies, guideSpecies, recordDate, assistantOpen, assistantMax,
    run, nav, openAlarm, openFeedback, submitFeedback, applySuggestedThreshold, openFruitZoneSetup, openOrchardProfile, loadOrchardProfile, saveOrchardProfile, replayAlarm, replayTaskTime, settings, openScene, handle, execute, notify, requestIgnore, requestIgnoreMany, viewSpeciesAlarms, viewSpeciesGuide,
    quickRepel, loadAutomation, saveRule, removeRule, savePatrol, askAIAbout, applyAdvice, loadKnowledge, applyGentleMode, applyHabituationRotation,
    inspectEvent, loadHistory, loadDetectionHistory, detectionEnd, refreshToday, loadRecordsSummary, resetTransient, setTheme, onTokenChange,
  })
  return host
}

export type Host = ReturnType<typeof createHost>

import { inject } from 'vue'
export const hostKey: unique symbol = Symbol('orchard-host')
export function useHost(): Host {
  const host = inject<Host>(hostKey)
  if (!host) throw new Error('HostContext 缺失:该组件必须在 AppHost 内使用')
  return host
}
