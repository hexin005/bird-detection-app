// 因地制宜护果防鸟与农事协同规则引擎（纯 TypeScript，零框架依赖，供前端实时计算与 node --test 直接单测）。
// 规则完全透明可解释：按「定位气候带 × 主栽果树 × 当前物候期 × 实时与未来3日气象」联合推导，
// 聚焦护果防鸟为主、物理农事协同为辅，不生成任何农药处方。

export type FruitId =
  | 'cherry' | 'grape' | 'peach' | 'apple' | 'pear'
  | 'citrus' | 'blueberry' | 'bayberry' | 'lychee' | 'kiwi'

export type GrowthStageId = 'dormant' | 'bloom' | 'young' | 'coloring' | 'harvest'
export type ClimateZoneId = 'south' | 'yangtze' | 'north' | 'cold'
export type GuardLevel = 'critical' | 'high' | 'moderate' | 'eco_rest'

export type FruitCrop = {
  id: FruitId
  name: string
  keyBirds: string[]
  harmNote: string
  rainSensitive: boolean
  windSensitive: boolean
}

export type OrchardProfileData = {
  fruit: FruitId
  stage_mode: 'auto' | 'manual'
  stage: GrowthStageId
  location_name: string | null
  latitude: number | null
  longitude: number | null
  configured?: boolean
}

export type DailyForecast = {
  date: string
  code: number
  tempMax: number
  tempMin: number
  rainProb: number
  rainSum: number
}

export type LiveWeather = {
  temperature: number
  code: number
  humidity?: number | null
  windSpeed?: number | null // km/h (Open-Meteo default)
  daily?: DailyForecast[]
}

export type OrchardQuickAction =
  | {
      kind: 'patrol'
      label: string
      patrolPatch: {
        enabled: number
        start_minute?: number
        end_minute?: number
        interval_minutes?: number
        mode?: 'acoustic' | 'infrared' | 'both'
        duration?: number
      }
    }
  | { kind: 'threshold'; label: string; threshold: number }
  | { kind: 'roi'; label: string }

export type DayOutlook = {
  date: string
  dayLabel: string
  weatherLabel: string
  tempRange: string
  rainProb: number
  birdTag: string
  level: 'high' | 'mid' | 'low'
}

export type OrchardStrategy = {
  fruit: FruitCrop
  zoneId: ClimateZoneId
  zoneLabel: string
  stageId: GrowthStageId
  stageLabel: string
  stageIsAuto: boolean
  guardLevel: GuardLevel
  guardLabel: string
  headline: string
  basisLine: string
  birdStrategy: string
  farmingTips: string[]
  keyBirds: string[]
  quickActions: OrchardQuickAction[]
  next3Days: DayOutlook[]
  windKmh: number | null
  humidity: number | null
  rainProb24h: number | null
}

export const FRUIT_CATALOG: FruitCrop[] = [
  {
    id: 'cherry', name: '大樱桃',
    keyBirds: ['白喉红臀鹎', '八哥', '红嘴蓝鹊', '树麻雀'],
    harmNote: '皮薄色红，转色至成熟期极易成群啄食，单果破损即迅速腐烂',
    rainSensitive: true, windSensitive: false,
  },
  {
    id: 'grape', name: '葡萄',
    keyBirds: ['白喉红臀鹎', '八哥', '黑领椋鸟', '丝光椋鸟'],
    harmNote: '成熟浆果被啄破后汁液外流，高湿雨天易整串灰霉烂果',
    rainSensitive: true, windSensitive: false,
  },
  {
    id: 'peach', name: '水蜜桃',
    keyBirds: ['八哥', '红嘴蓝鹊', '白喉红臀鹎', '大嘴乌鸦'],
    harmNote: '近熟软果香气浓，单啄即失去商品价值并招引果蝇',
    rainSensitive: true, windSensitive: true,
  },
  {
    id: 'apple', name: '苹果',
    keyBirds: ['大嘴乌鸦', '八哥', '红嘴蓝鹊', '东方喜鹊'],
    harmNote: '摘袋转色至采收期重点防大嘴乌鸦与八哥啄果、叼果',
    rainSensitive: false, windSensitive: true,
  },
  {
    id: 'pear', name: '梨',
    keyBirds: ['八哥', '红嘴蓝鹊', '白喉红臀鹎', '大嘴乌鸦'],
    harmNote: '皮脆多汁，成熟期啄伤易诱发黑斑与褐腐',
    rainSensitive: false, windSensitive: true,
  },
  {
    id: 'citrus', name: '柑橘',
    keyBirds: ['白喉红臀鹎', '黑领椋鸟', '丝光椋鸟', '八哥'],
    harmNote: '秋冬转色挂果周期长，温暖产区须做好晨昏轮换防护',
    rainSensitive: false, windSensitive: false,
  },
  {
    id: 'blueberry', name: '蓝莓',
    keyBirds: ['白喉红臀鹎', '树麻雀', '八哥', '丝光椋鸟'],
    harmNote: '小浆果易被整粒吞食，成熟期需紧盯防鸟网破口与晨昏高峰',
    rainSensitive: true, windSensitive: false,
  },
  {
    id: 'bayberry', name: '杨梅',
    keyBirds: ['白喉红臀鹎', '八哥', '红嘴蓝鹊'],
    harmNote: '裸露多汁且常遇梅雨，熟果啄损与雨淋落果叠加损失大',
    rainSensitive: true, windSensitive: true,
  },
  {
    id: 'lychee', name: '荔枝/龙眼',
    keyBirds: ['白喉红臀鹎', '黑领椋鸟', '丝光椋鸟', '八哥'],
    harmNote: '华南夏熟高糖果，成熟季常遇椋鸟集群晨昏突袭',
    rainSensitive: true, windSensitive: true,
  },
  {
    id: 'kiwi', name: '猕猴桃',
    keyBirds: ['红嘴蓝鹊', '八哥', '树麻雀'],
    harmNote: '幼果防嫩芽啄伤，膨果近熟期注意架面防风与防鸟啄果',
    rainSensitive: false, windSensitive: true,
  },
]

export const FRUIT_MAP = new Map<FruitId, FruitCrop>(FRUIT_CATALOG.map(f => [f.id, f]))

export const GROWTH_STAGES: { id: GrowthStageId; label: string; short: string; desc: string }[] = [
  { id: 'dormant', label: '休眠/采后期', short: '休眠期', desc: '无挂果，鸟类多助除越冬虫卵，适合生态休防' },
  { id: 'bloom', label: '萌芽/花期', short: '花期', desc: '慎用强声波惊扰传粉生物，关注降温阴雨' },
  { id: 'young', label: '幼果期', short: '幼果期', desc: '防树麻雀啄嫩芽幼果，整体鸟害风险中等' },
  { id: 'coloring', label: '膨果转色期', short: '转色期', desc: '糖度爬升、果色转艳，鸟情进入高发预警' },
  { id: 'harvest', label: '成熟采收期', short: '成熟期', desc: '全年最高鸟害窗口，须晨昏双模防习惯化' },
]

export const STAGE_LABEL_MAP = new Map<GrowthStageId, { label: string; short: string }>(
  GROWTH_STAGES.map(s => [s.id, { label: s.label, short: s.short }]),
)

export const CLIMATE_ZONES: Record<ClimateZoneId, { label: string; short: string; fruits: FruitId[] }> = {
  south: { label: '华南亚热带果区', short: '华南果区', fruits: ['lychee', 'citrus', 'bayberry', 'grape', 'blueberry'] },
  yangtze: { label: '长江流域江南果区', short: '长江果区', fruits: ['peach', 'grape', 'bayberry', 'pear', 'citrus', 'blueberry', 'kiwi'] },
  north: { label: '华北/胶东/黄土果区', short: '华北果区', fruits: ['cherry', 'apple', 'peach', 'pear', 'grape', 'kiwi'] },
  cold: { label: '东北/西北寒温果区', short: '寒温果区', fruits: ['apple', 'grape', 'blueberry', 'pear', 'cherry'] },
}

const STAGE_WINDOWS: Record<FruitId, Record<'bloom' | 'young' | 'coloring' | 'harvest', [number, number]>> = {
  cherry:    { bloom: [3, 3], young: [4, 4], coloring: [4, 5], harvest: [5, 6] },
  grape:     { bloom: [4, 5], young: [5, 6], coloring: [7, 7], harvest: [8, 9] },
  peach:     { bloom: [3, 4], young: [4, 5], coloring: [6, 6], harvest: [7, 8] },
  apple:     { bloom: [4, 4], young: [5, 7], coloring: [8, 9], harvest: [9, 11] },
  pear:      { bloom: [3, 4], young: [4, 6], coloring: [7, 7], harvest: [8, 9] },
  citrus:    { bloom: [4, 5], young: [6, 8], coloring: [9, 10], harvest: [11, 1] },
  blueberry: { bloom: [3, 4], young: [4, 5], coloring: [5, 5], harvest: [6, 7] },
  bayberry:  { bloom: [3, 4], young: [4, 5], coloring: [5, 5], harvest: [6, 6] },
  lychee:    { bloom: [2, 3], young: [4, 4], coloring: [5, 5], harvest: [6, 7] },
  kiwi:      { bloom: [4, 5], young: [5, 7], coloring: [8, 8], harvest: [9, 10] },
}

export function weatherCodeLabel(code: number): string {
  if (code === 0) return '晴'
  if (code === 1 || code === 2) return '多云'
  if (code === 3) return '阴'
  if (code === 45 || code === 48) return '雾'
  if (code >= 51 && code <= 57) return '小雨'
  if (code >= 61 && code <= 67) return '雨'
  if (code >= 71 && code <= 77) return '雪'
  if (code >= 80 && code <= 82) return '阵雨'
  if (code >= 85 && code <= 86) return '阵雪'
  if (code >= 95) return '雷雨'
  return '天气'
}

export function classifyClimateZone(latitude?: number | null, locationName?: string | null): ClimateZoneId {
  if (latitude != null && Number.isFinite(latitude)) {
    if (latitude < 25) return 'south'
    if (latitude < 33) return 'yangtze'
    if (latitude < 40) return 'north'
    return 'cold'
  }
  const name = (locationName || '').trim()
  if (/广州|深圳|佛山|东莞|湛江|茂名|南宁|桂林|福州|厦门|漳州|海口|三亚/.test(name)) return 'south'
  if (/哈尔滨|长春|沈阳|大连|呼和浩特|乌鲁木齐|阿克苏|吐鲁番|银川/.test(name)) return 'cold'
  if (/北京|天津|烟台|青岛|济南|潍坊|石家庄|郑州|洛阳|西安|延安|运城|太原/.test(name)) return 'north'
  return 'yangtze'
}

function monthIn(month: number, start: number, end: number): boolean {
  return start <= end ? (month >= start && month <= end) : (month >= start || month <= end)
}

export function inferGrowthStage(fruit: FruitId, zoneId: ClimateZoneId, month = new Date().getMonth() + 1): GrowthStageId {
  const shift = zoneId === 'south' ? 1 : zoneId === 'cold' ? -1 : 0
  const adj = ((month - 1 + shift + 12) % 12) + 1
  const win = STAGE_WINDOWS[fruit] || STAGE_WINDOWS.grape
  for (const st of ['harvest', 'coloring', 'young', 'bloom'] as const) {
    if (monthIn(adj, win[st][0], win[st][1])) return st
  }
  return 'dormant'
}

export function sortedFruitsForZone(zoneId: ClimateZoneId): (FruitCrop & { recommended: boolean })[] {
  const rec = new Set(CLIMATE_ZONES[zoneId].fruits)
  const list = FRUIT_CATALOG.map(f => ({ ...f, recommended: rec.has(f.id) }))
  return list.sort((a, b) => Number(b.recommended) - Number(a.recommended))
}

export function resolveOrchardMeta(profile: OrchardProfileData, month = new Date().getMonth() + 1) {
  const fruit = FRUIT_MAP.get(profile.fruit) || FRUIT_CATALOG[1]
  const zoneId = classifyClimateZone(profile.latitude, profile.location_name)
  const stageId: GrowthStageId = profile.stage_mode === 'manual' && STAGE_LABEL_MAP.has(profile.stage)
    ? profile.stage
    : inferGrowthStage(fruit.id, zoneId, month)
  const stageMeta = STAGE_LABEL_MAP.get(stageId) || { label: '成熟采收期', short: '成熟期' }
  return {
    fruit,
    zoneId,
    zoneLabel: CLIMATE_ZONES[zoneId].label,
    zoneShort: CLIMATE_ZONES[zoneId].short,
    stageId,
    stageLabel: stageMeta.label,
    stageShort: stageMeta.short,
    stageIsAuto: profile.stage_mode !== 'manual',
  }
}

export function evaluateOrchardStrategy(params: {
  profile: OrchardProfileData
  weather: LiveWeather | null
  hour?: number
  month?: number
  currentThreshold?: number
  patrolEnabled?: boolean
}): OrchardStrategy {
  const hour = params.hour ?? new Date().getHours()
  const month = params.month ?? (new Date().getMonth() + 1)
  const curThreshold = params.currentThreshold ?? 0.35
  const meta = resolveOrchardMeta(params.profile, month)
  const { fruit, zoneId, zoneLabel, stageId, stageLabel, stageIsAuto } = meta
  const weather = params.weather

  const temp = weather?.temperature ?? null
  const code = weather?.code ?? null
  const humidity = weather?.humidity ?? null
  const windKmh = weather?.windSpeed ?? null
  const daily = weather?.daily ?? []
  const todayForecast = daily[0]
  const tomorrowForecast = daily[1]
  const rainProb24h = todayForecast ? Math.max(todayForecast.rainProb, tomorrowForecast?.rainProb ?? 0) : null

  const isRaining = code != null && code >= 51
  const rainComing = !isRaining && ((todayForecast?.rainProb ?? 0) >= 60 || (tomorrowForecast?.rainProb ?? 0) >= 65)
  const isWindy = windKmh != null && windKmh >= 28 // ≥ 5 级清风，枝叶晃动明显
  const isHot = temp != null && temp >= 33
  const isFreezing = temp != null && temp <= 2
  const isDawnDusk = (hour >= 6 && hour <= 9) || (hour >= 15 && hour <= 18)
  const isNight = hour < 5 || hour >= 19
  const highFruitWindow = stageId === 'harvest' || stageId === 'coloring'

  // 1. 综合防鸟戒备等级与核心结论
  let guardLevel: GuardLevel = 'moderate'
  let guardLabel = '常规值守'
  let headline = ''
  let birdStrategy = ''
  const farmingTips: string[] = []
  const quickActions: OrchardQuickAction[] = []

  if (stageId === 'dormant') {
    guardLevel = 'eco_rest'
    guardLabel = '生态休防'
    headline = `${fruit.name}当前处${stageLabel}，无挂果可啄，建议切换生态休防`
    birdStrategy = '休眠期果树无果实受损风险，东方喜鹊、树麻雀等反助捕食越冬害虫与草籽，建议仅监测记录、优先忽略告警。'
    if (params.patrolEnabled) {
      quickActions.push({ kind: 'patrol', label: '关闭自动巡逻 · 切换生态休防', patrolPatch: { enabled: 0 } })
    }
    if (isFreezing) {
      farmingTips.push(`当前气温仅 ${Math.round(temp!)}°C，注意树盘覆草/树干涂白防冻，暂停室外高压喷灌。`)
    } else {
      farmingTips.push('利用休眠窗口完成清园修剪、清理落果枯枝，减少来年越冬病虫源。')
    }
    farmingTips.push('可检查防鸟网收储状态与果园摄像头支架紧固情况，为春芽期做准备。')
  } else if (stageId === 'bloom') {
    guardLevel = 'moderate'
    guardLabel = '护花轻防'
    headline = `${fruit.name}处${stageLabel}，慎用强声波惊扰传粉生物`
    birdStrategy = '花期鸟类对果园整体危害偏低，花蜜鸟等还协助传粉；如遇树麻雀啄嫩芽，建议优先用低频温和驱离或人工复核。'
    if (isFreezing || (todayForecast && todayForecast.tempMin <= 3)) {
      farmingTips.push('警惕倒春寒低温冻花，必要时提前做好熏烟/覆膜等物理防冻准备。')
    }
    if (isRaining || rainComing) {
      farmingTips.push('阴雨湿度高不利自然授粉，雨停后注意园内排水降湿，避免花腐。')
    } else {
      farmingTips.push('晴好花期尽量减少午间强声波高频触发，保护蜜蜂与传粉鸟类活动。')
    }
  } else if (highFruitWindow) {
    if (isRaining) {
      guardLevel = 'moderate'
      guardLabel = '雨天低敏'
      headline = `${fruit.name}${stageLabel}遇降水，鸟情暂缓但烂果风险骤升`
      birdStrategy = '降水期间昼行鸟类外出觅食减少，可维持基础监测待机；雨停放晴后的 2 小时往往会出现集中补食高峰。'
    } else if (isNight) {
      guardLevel = 'moderate'
      guardLabel = '夜间待机'
      headline = `${fruit.name}${stageLabel}夜间鸟类归巢，提前备好明晨双模值守`
      birdStrategy = `明晨 06:00 起进入${fruit.name}觅食高峰，重点盯防${fruit.keyBirds.slice(0, 3).join('、')}。`
    } else {
      guardLevel = isDawnDusk || stageId === 'harvest' ? 'critical' : 'high'
      guardLabel = guardLevel === 'critical' ? '高危戒备' : '重点巡防'
      headline = isDawnDusk
        ? `${fruit.name}${stageLabel}叠加晨昏高峰，建议双模轮换重点防护`
        : `${fruit.name}处${stageLabel}，重点防${fruit.keyBirds.slice(0, 2).join('、')}啄果`
      birdStrategy = `${fruit.harmNote}。建议 06:00–09:00 与 15:00–18:00 启用双模巡逻，并结合防习惯化提示轮换声波/红外。`
    }
    if (!params.patrolEnabled) {
      quickActions.push({
        kind: 'patrol',
        label: '开启晨昏双模自动巡逻',
        patrolPatch: { enabled: 1, start_minute: 360, end_minute: 1080, interval_minutes: 90, mode: 'both', duration: 5 },
      })
    }
    if (rainComing && fruit.rainSensitive) {
      farmingTips.push(`未来 24 小时降水概率 ${rainProb24h}%，建议雨前抢收已成熟${fruit.name}，并及时摘除鸟啄破果防止整串灰霉烂果。`)
    } else if (isRaining && fruit.rainSensitive) {
      farmingTips.push(`雨后第一时间巡园清理被鸟啄破的裂果与落果，减少高湿引发的次生烂果，并检查户外设备防水。`)
    } else if (isHot) {
      farmingTips.push(`今日高温（${Math.round(temp!)}°C），鸟类避开正午改在清晨 05:30–08:30 突袭；同时注意清晨补水防日灼。`)
    } else {
      farmingTips.push(`定期分批采收向阳成熟果，同步巡查防鸟网边角与果袋破损，减少气味招鸟。`)
    }
    if (quickActions.length < 2) {
      quickActions.push({ kind: 'roi', label: '圈选挂果区防误报' })
    }
  } else {
    // young 幼果期
    guardLevel = isRaining || isNight ? 'moderate' : 'high'
    guardLabel = guardLevel === 'high' ? '幼果巡防' : '常规值守'
    headline = `${fruit.name}处${stageLabel}，重点留意树麻雀等小型鸟啄食嫩果`
    birdStrategy = '幼果糖度尚未上升，大型浆果鸟兴趣有限，以树麻雀集群啄食为主；检出后优先使用温和声波惊离即可。'
    farmingTips.push('结合幼果期疏果定果与套袋准备，检查果园架面和摄像头视角是否被新梢遮挡。')
  }

  // 2. 大风防误报联动（跨物候期通用：高优先级置顶，直接挂钩已有个人置信度阈值接口）
  if (isWindy) {
    const bumped = Number(Math.min(0.85, Math.max(curThreshold + 0.05, 0.45)).toFixed(2))
    farmingTips.push(`当前风速 ${Math.round(windKmh!)} km/h，枝叶晃动易引发视觉误报且声波衰减，建议检查支架/防鸟网并适当上调本人识别阈值。`)
    if (bumped > curThreshold) {
      quickActions.unshift({ kind: 'threshold', label: `抗风防误报：阈值调至 ${bumped.toFixed(2)}`, threshold: bumped })
    }
  } else if (humidity != null && humidity >= 82 && highFruitWindow && !isRaining) {
    farmingTips.push(`空气湿度达 ${Math.round(humidity)}%，被鸟啄伤的果皮极易发霉，建议加强熟果巡检与园间通风。`)
  }

  // 3. 未来 3 日趋势
  const dayNames = ['今天', '明天', '后天']
  const next3Days: DayOutlook[] = daily.slice(0, 3).map((d, idx) => {
    const rainy = d.code >= 51 || d.rainProb >= 65
    let birdTag = '常规'
    let level: 'high' | 'mid' | 'low' = 'mid'
    if (stageId === 'dormant') {
      birdTag = '休防'
      level = 'low'
    } else if (rainy) {
      birdTag = '雨天低险'
      level = 'low'
    } else if (highFruitWindow) {
      birdTag = '护果高危'
      level = 'high'
    }
    return {
      date: d.date,
      dayLabel: dayNames[idx] || d.date.slice(5),
      weatherLabel: weatherCodeLabel(d.code),
      tempRange: `${Math.round(d.tempMin)}~${Math.round(d.tempMax)}°C`,
      rainProb: Math.round(d.rainProb),
      birdTag,
      level,
    }
  })

  const locName = (params.profile.location_name || '').trim() || '当前果园'
  const weatherBrief = weather ? `${weatherCodeLabel(weather.code)} ${Math.round(weather.temperature)}°C` : '气象待同步'
  const basisLine = `依据：${locName}（${CLIMATE_ZONES[zoneId].short}） · ${fruit.name} · ${stageLabel} · ${weatherBrief}`

  return {
    fruit,
    zoneId,
    zoneLabel,
    stageId,
    stageLabel,
    stageIsAuto,
    guardLevel,
    guardLabel,
    headline,
    basisLine,
    birdStrategy,
    farmingTips: farmingTips.slice(0, 3),
    keyBirds: fruit.keyBirds,
    quickActions: quickActions.slice(0, 2),
    next3Days,
    windKmh: windKmh != null ? Math.round(windKmh) : null,
    humidity: humidity != null ? Math.round(humidity) : null,
    rainProb24h: rainProb24h != null ? Math.round(rainProb24h) : null,
  }
}

export function formatWeatherSummaryForAI(placeName: string | null, weather: LiveWeather | null): string {
  if (!placeName && !weather) return ''
  const parts: string[] = []
  if (placeName) parts.push(placeName)
  if (weather) {
    parts.push(`${weatherCodeLabel(weather.code)} ${Math.round(weather.temperature)}°C`)
    if (weather.humidity != null) parts.push(`湿度 ${Math.round(weather.humidity)}%`)
    if (weather.windSpeed != null) parts.push(`风速 ${Math.round(weather.windSpeed)}km/h`)
    const d0 = weather.daily?.[0]
    if (d0) parts.push(`今日降水概率 ${Math.round(d0.rainProb)}%`)
  }
  return parts.join(' · ')
}
