// 生态护鸟与防习惯化顾问(纯函数,无 Vue 依赖,供 node --test 直接验证):
// 1. 保护物种提醒:对接知识库 domestic_protection(国家"三有"保护动物)与果园危害分级,推荐非伤害性温和驱离;
// 2. 防鸟习惯化:检测同一鸟种短时间内反复返场,建议轮换声波/红外/双模参数,避免单一刺激失效;
// 3. 鸟情时段气象风险:结合时段(晨昏觅食高峰)与天气代码给出简明风险提示。
import { SPECIES_GUIDE, type GuideLevel } from '../data/speciesGuide.ts'
import type { GrowthStageId } from './orchardAdvisor.ts'

export type AdvisorMode = 'acoustic' | 'infrared' | 'both'
export type AdvisorAlarm = { id: string; species: string; at: number; status: string }
export type AdvisorCommand = { id: string; alarm_id: string | null; status: string; mode?: AdvisorMode; duration: number; ended_at: number | null; at: number }
export type SpeciesProtection = { protection: string; level: GuideLevel; advice: string }

const DEFAULT_PROTECTION = '国家“三有”保护动物'
const STATIC_MAP = new Map<string, SpeciesProtection>(
  SPECIES_GUIDE.map(s => [s.name, { protection: DEFAULT_PROTECTION, level: s.level, advice: s.advice }]),
)

const MODE_CN: Record<AdvisorMode, string> = { acoustic: '声波', infrared: '红外', both: '双模' }

export type HabituationAdvice = {
  returnCount: number
  lastMode: AdvisorMode
  nextMode: AdvisorMode
  nextDuration: number
  note: string
}

export type RepelAdvice = {
  species: string
  protection: string | null
  level: GuideLevel | null
  ecoNote: string
  orchardNote?: string
  /** 是否推荐切换为温和驱离(声波 · 3秒):中/低危害保护鸟类或休眠期且尚未发生习惯化返场 */
  recommendGentle: boolean
  habituation: HabituationAdvice | null
}

function nextRotation(lastMode: AdvisorMode, lastDuration: number): { mode: AdvisorMode; duration: number } {
  if (lastMode === 'acoustic') return { mode: 'infrared', duration: 5 }
  if (lastMode === 'infrared') return { mode: 'both', duration: 5 }
  return { mode: 'both', duration: lastDuration < 8 ? 8 : 3 }
}

export function adviseRepel(params: {
  alarm: AdvisorAlarm | null
  alarms?: readonly AdvisorAlarm[]
  commands?: readonly AdvisorCommand[]
  knowledge?: ReadonlyMap<string, { domestic_protection: string | null; level: GuideLevel; advice: string }>
  orchard?: { fruitName: string; stage: GrowthStageId; stageLabel: string; isKeyBird: boolean } | null
  windowSec?: number
}): RepelAdvice | null {
  const { alarm, alarms = [], commands = [], knowledge, orchard = null, windowSec = 900 } = params
  if (!alarm) return null
  const kn = knowledge?.get(alarm.species)
  const fallback = STATIC_MAP.get(alarm.species)
  const protection = kn ? kn.domestic_protection : (fallback?.protection ?? null)
  const level = kn?.level ?? fallback?.level ?? null

  // 统计窗口内该物种出现/返场次数(以当前告警时间为基准向前看 windowSec)
  const anchor = alarm.at
  const recentSameSpecies = alarms.filter(a => a.species === alarm.species && Math.abs(anchor - a.at) <= windowSec)
  const alarmById = new Map(alarms.map(a => [a.id, a]))
  const recentDoneCmds = [...commands]
    .filter(c => c.status === 'completed' && Math.abs(anchor - (c.ended_at ?? c.at)) <= windowSec)
    .filter(c => !c.alarm_id || alarmById.get(c.alarm_id)?.species === alarm.species)
    .sort((a, b) => (b.ended_at ?? b.at) - (a.ended_at ?? a.at))

  let habituation: HabituationAdvice | null = null
  if (recentSameSpecies.length >= 3 || (recentDoneCmds.length >= 1 && recentSameSpecies.length >= 2)) {
    const lastCmd = recentDoneCmds[0]
    const lastMode: AdvisorMode = lastCmd?.mode || 'acoustic'
    const rot = nextRotation(lastMode, lastCmd?.duration ?? 5)
    habituation = {
      returnCount: recentSameSpecies.length,
      lastMode,
      nextMode: rot.mode,
      nextDuration: rot.duration,
      note: `${alarm.species} ${Math.round(windowSec / 60)} 分钟内已出现 ${recentSameSpecies.length} 次${lastCmd ? `（上次${MODE_CN[lastMode]}驱离后返场）` : ''}，建议切换「${MODE_CN[rot.mode]} · ${rot.duration}秒」防止习惯化失效。`,
    }
  }

  let ecoNote = ''
  if (protection) {
    if (level === 'low') {
      ecoNote = `属${protection}，在果园基本无害（兼助传粉/路过），建议优先忽略或仅用「声波 · 3秒」温和惊离。`
    } else if (level === 'mid') {
      ecoNote = `属${protection}，果园危害有限，推荐「声波 · 3秒」温和非接触驱离，既护果也护鸟。`
    } else {
      ecoNote = `属${protection}（果园重点防鸟），请采用非伤害性声光驱离，严禁捕猎或物理伤害。`
    }
  }

  let orchardNote = ''
  if (orchard) {
    if (orchard.stage === 'dormant') {
      orchardNote = `本园${orchard.fruitName}当前处${orchard.stageLabel}（无挂果），鸟类多以越冬虫卵或草籽为食，建议优先忽略或仅用温和声波惊离。`
    } else if (orchard.stage === 'bloom' && alarm.species === '花蜜鸟') {
      orchardNote = `本园${orchard.fruitName}正值${orchard.stageLabel}，花蜜鸟可协助传粉，强烈建议忽略告警、切勿强声波惊扰。`
    } else if ((orchard.stage === 'harvest' || orchard.stage === 'coloring') && orchard.isKeyBird) {
      orchardNote = `本园${orchard.fruitName}正值${orchard.stageLabel}，${alarm.species}为本果高危害鸟，啄伤果实易诱发次生霉变，建议及时非接触驱散。`
    }
  }

  const recommendGentle = Boolean((protection && (level === 'low' || level === 'mid') || orchard?.stage === 'dormant') && !habituation)
  return { species: alarm.species, protection, level, ecoNote, ...(orchardNote ? { orchardNote } : {}), recommendGentle, habituation }
}

export type BirdRiskForecast = { level: 'high' | 'mid' | 'low'; label: string; tip: string }

export function forecastBirdRisk(hour: number, weatherCode?: number | null): BirdRiskForecast {
  if (weatherCode != null && weatherCode >= 51) {
    return { level: 'low', label: '降水低风险', tip: '降水天气鸟类外出觅食明显减少' }
  }
  if (hour < 5 || hour >= 19) {
    return { level: 'low', label: '夜间低风险', tip: '果园常见昼行鸟类已归巢' }
  }
  if ((hour >= 6 && hour <= 9) || (hour >= 15 && hour <= 18)) {
    return { level: 'high', label: '晨昏高风险', tip: '当前处果园鸟类集中觅食时段，建议保持双模待机' }
  }
  return { level: 'mid', label: '日间常规', tip: '日间零星到访，按告警确认处置即可' }
}
