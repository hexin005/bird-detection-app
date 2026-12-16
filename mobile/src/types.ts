export type FeedbackReason = 'wrong_species' | 'outside_zone' | 'blurry' | 'non_bird'
export type OrchardProfile = {
  fruit: 'cherry' | 'grape' | 'peach' | 'apple' | 'pear' | 'citrus' | 'blueberry' | 'bayberry' | 'lychee' | 'kiwi'
  stage_mode: 'auto' | 'manual'
  stage: 'dormant' | 'bloom' | 'young' | 'coloring' | 'harvest'
  location_name: string | null
  latitude: number | null
  longitude: number | null
  configured?: boolean
  updated_at?: number | null
}
export type Alarm = { id: string; task_id: string; species: string; count: number; confidence: number; at: number; last_seen: number; hits: number; status: string; snapshot: string; video_time: number; frame_id: number; site: string; feedback_reason?: FeedbackReason | null }
export type Command = { id: string; alarm_id: string | null; duration: number; scenario: string; status: string; at: number; started_at: number | null; ended_at: number | null; message: string; mode?: 'acoustic' | 'infrared' | 'both' }
export type Event = { id: number; kind: string; ref_id: string; at: number; message: string }
export type Frame = { key: string; frame_id: number; video_time: number; duration: number; at: number; count: number; inference_ms: number; detections: { species: string; class_name: string; confidence: number; bbox: number[] }[] }
export type Preferences = { scenario: 'normal' | 'offline' | 'timeout'; confidence: number; consecutive: number; cooldown: number }
export type AutoRule = { id: number; user_id: number; name: string; trigger: 'alarm_any' | 'alarm_burst'; mode: 'acoustic' | 'infrared' | 'both'; duration: number; cooldown_minutes: number; enabled: number; last_fired_at: number | null; created_at: number }
export type Patrol = { user_id: number; enabled: number; start_minute: number; end_minute: number; interval_minutes: number; mode: 'acoustic' | 'infrared' | 'both'; duration: number; last_fired_at: number | null }
export type Me = { username: string; display_name: string; email: string | null; avatar: string | null; theme: 'b1bit' | 'tower' | 'signal' | 'pixel'; is_device_admin?: boolean; confidence?: number }
export type RepelComparisonItem = {
  command_id: string; alarm_id: string; task_id: string; species: string
  mode: 'acoustic' | 'infrared' | 'both'; duration: number; at: number; video_time: number
  window_seconds: number; before_count: number; after_count: number | null
  delta: number | null; cleared: boolean | null; observable: boolean
}
export type RepelComparisonStats = {
  total: number; observable_count: number; cleared_count: number
  clear_rate: number | null; avg_before: number | null; avg_after: number | null
  items: RepelComparisonItem[]
}
export type SpeciesThresholdAdvice = {
  species: string; alarms: number; false_positives: number; fp_rate: number
  avg_fp_confidence: number; top_reason: FeedbackReason; top_reason_label: string
  action_kind?: 'roi' | 'threshold' | 'review'
  suggested_threshold: number | null; advice: string
}
export type FeedbackStats = {
  total: number
  reasons: Record<FeedbackReason, number>
  current_threshold: number
  species_advice: SpeciesThresholdAdvice[]
}
export type Stats = {
  range_days: number
  dates: string[]
  trend: number[]
  task_trend: number[]
  bird_trend: number[]
  bird_species: { species: string; count: number }[]
  species: { species: string; count: number }[]
  hourly: number[]
  breakdown: { new: number; processing: number; handled: number; ignored: number }
  exec: { total: number; completed: number; failed: number; avg_start_seconds: number | null; avg_done_seconds: number | null; dual_share: number | null }
  repel_comparison?: RepelComparisonStats
  feedback?: FeedbackStats
}
export type LibrarySpecies = { species: string; first_seen: number; last_seen: number; peak_count: number }
export type LibraryItem = { id: string; name: string; status: string; at: number; ended_at: number | null; message: string; duration: number; progress: number; result_ready: number; video_id: string; species: LibrarySpecies[] }
export type LibrarySummary = { tasks_total: number; birds_total: number; today_tasks: number; today_birds: number }
export type AlarmDiag = { reason: 'no_bird' | 'low_conf' | 'short_streak' | 'merged'; max_confidence: number; threshold: number; longest_streak: number; required: number }
export type ZoneReport = {
  baseline: { species: string; time_s: number }[]
  area_alerts: { species: string; time_s: number }[]
  events: { id: number; species: string; time_s: number; level: 'priority' | 'review' | 'record'; reason: string }[]
}
export type LibraryDetail = LibraryItem & { zone_report?: ZoneReport; intervals: { species: string; start: number; end: number; peak_count: number }[]; alarms: Alarm[]; stream_ready?: boolean; alarm_diag?: AlarmDiag | null }
export type State = {
  alarms: Alarm[]; commands: Command[]; events: Event[];
  counts: { total: number; pending: number; completed: number }; settings: Preferences;
  is_device_admin?: boolean;
  latest_detection?: { id: string; species: string; count: number; at: number } | null;
  monitor: { status: string; task_id: string | null; message: string; frame: Frame | null; source: string; model: string; device: string; sample_fps: number; source_ready: boolean; model_ready: boolean; progress?: number; result_ready?: boolean; stream_ready?: boolean; video_id?: string };
  media_ticket: string; server_time: number;
}

// ===== 鸟类知识库(/api/knowledge,种子见 backend/knowledge.py) =====
export type SpeciesRecords = {
  total: number; pending: number; last_seen: number | null;
  cover: string | null; best_confidence: number | null;
  videos: number; peak_count: number; first_seen: number | null;
  hour_buckets: number[]; // 全历史告警按本地时间一天 0-23 时聚合
}
export type SpeciesKnowledge = {
  name: string; en: string;
  scientific_name: string | null; family: string | null;
  domestic_protection: string | null; iucn_status: string | null;
  level: 'high' | 'mid' | 'low';
  desc: string; harm: string; traits: string; hours: string; advice: string;
  voice?: string | null; diet?: string | null; ecology?: string | null;
  records: SpeciesRecords;
}
// api=接口数据;fallback=请求失败回落内置静态数据,此时本园统计不可用(不得当 0 展示)
export type KnowledgeSource = 'loading' | 'api' | 'fallback'

// ===== AI 助手(/api/assistant,SSE 流式) =====
export type AssistantRef = { kind: 'species' | 'stats'; name?: string }
/** AI 处置建议(回答末尾暗号剥离而来):点击按钮真实执行,alarm_id 为空表示无待处理告警 */
export type AssistantAdvice = { action: 'repel' | 'ignore'; alarm_id?: string | null }
export type ChatMsg = {
  role: 'user' | 'assistant'
  text: string
  refs?: AssistantRef[]
  advice?: AssistantAdvice
  streaming?: boolean
  error?: boolean
  stopped?: boolean
  image?: string // 用户提问附带的图片预览(dataURL)
  phase?: 'retrieve' | 'think' // 流式回答阶段指示:meta(检索完成)前检索,后思考,首字后清除
}
