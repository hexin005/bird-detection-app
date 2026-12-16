// 本园定位、实时气象与果园档案共享响应式状态（模块级单例）。
// 供 TopWeatherClock（顶部栏）、OrchardAdvisorCard（首页策略卡）、AppHost（配置弹窗）、
// hostContext（驱离物候提示）与 assistantStore（AI 上下文）统一读写。
import { computed, reactive } from 'vue'
import {
  classifyClimateZone,
  evaluateOrchardStrategy,
  formatWeatherSummaryForAI,
  inferGrowthStage,
  type DailyForecast,
  type FruitId,
  type GrowthStageId,
  type LiveWeather,
  type OrchardProfileData,
} from '../utils/orchardAdvisor'

export type Place = {
  name: string
  latitude: number
  longitude: number
  source: 'gps' | 'ip' | 'manual'
  savedAt: number
}

const PLACE_KEY = 'bird-weather-place'
const PROFILE_KEY = 'bird-orchard-profile'

function readSavedPlace(): Place | null {
  try {
    const raw = uni.getStorageSync(PLACE_KEY) as Place | string | null
    const value = typeof raw === 'string' ? JSON.parse(raw) as Place : raw
    if (
      value
      && typeof value.name === 'string'
      && Number.isFinite(value.latitude)
      && Number.isFinite(value.longitude)
      && ['gps', 'ip', 'manual'].includes(value.source)
    ) {
      return value
    }
  } catch { /* 无效缓存按首次使用处理 */ }
  return null
}

function readSavedProfile(): OrchardProfileData {
  try {
    const raw = uni.getStorageSync(PROFILE_KEY) as OrchardProfileData | string | null
    const v = typeof raw === 'string' ? JSON.parse(raw) as OrchardProfileData : raw
    if (v && typeof v.fruit === 'string' && typeof v.stage === 'string') {
      return {
        fruit: v.fruit as FruitId,
        stage_mode: v.stage_mode === 'manual' ? 'manual' : 'auto',
        stage: v.stage as GrowthStageId,
        location_name: v.location_name ?? null,
        latitude: typeof v.latitude === 'number' ? v.latitude : null,
        longitude: typeof v.longitude === 'number' ? v.longitude : null,
        configured: !!v.configured,
      }
    }
  } catch { /* 忽略损坏缓存 */ }
  const p = readSavedPlace()
  const zone = classifyClimateZone(p?.latitude, p?.name)
  const fruit: FruitId = zone === 'south' ? 'citrus' : zone === 'north' ? 'cherry' : zone === 'cold' ? 'apple' : 'grape'
  return {
    fruit,
    stage_mode: 'auto',
    stage: inferGrowthStage(fruit, zone),
    location_name: p?.name ?? null,
    latitude: p?.latitude ?? null,
    longitude: p?.longitude ?? null,
    configured: false,
  }
}

export const orchardState = reactive({
  place: readSavedPlace() as Place | null,
  weather: null as LiveWeather | null,
  weatherBusy: false,
  weatherError: '',
  profile: readSavedProfile() as OrchardProfileData,
  profileLoaded: false,
  openModalNonce: 0,
})

export function requestOpenOrchardModal() {
  orchardState.openModalNonce++
}

let weatherVersion = 0

function requestJson<T>(url: string): Promise<T> {
  return new Promise((resolve, reject) => {
    uni.request({
      url,
      timeout: 8000,
      success: response => response.statusCode >= 200 && response.statusCode < 300
        ? resolve(response.data as T)
        : reject(new Error('天气服务暂不可用')),
      fail: () => reject(new Error('网络连接失败，请稍后重试')),
    })
  })
}

export async function refreshOrchardWeather() {
  if (!orchardState.place) return
  const version = ++weatherVersion
  const current = orchardState.place
  orchardState.weatherBusy = true
  try {
    const params = new URLSearchParams({
      latitude: String(current.latitude),
      longitude: String(current.longitude),
      current: 'temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m',
      daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,precipitation_sum',
      forecast_days: '3',
      timezone: 'auto',
    })
    type OpenMeteoResp = {
      current?: {
        temperature_2m?: number
        relative_humidity_2m?: number
        weather_code?: number
        wind_speed_10m?: number
      }
      daily?: {
        time?: string[]
        weather_code?: number[]
        temperature_2m_max?: number[]
        temperature_2m_min?: number[]
        precipitation_probability_max?: number[]
        precipitation_sum?: number[]
      }
    }
    const result = await requestJson<OpenMeteoResp>('https://api.open-meteo.com/v1/forecast?' + params)
    if (version !== weatherVersion) return
    const temperature = result.current?.temperature_2m
    const code = result.current?.weather_code
    if (!Number.isFinite(temperature) || !Number.isFinite(code)) throw new Error('天气数据暂不可用')
    const daily: DailyForecast[] = []
    const dates = result.daily?.time || []
    for (let i = 0; i < dates.length; i++) {
      daily.push({
        date: dates[i],
        code: Number(result.daily?.weather_code?.[i] ?? code),
        tempMax: Number(result.daily?.temperature_2m_max?.[i] ?? temperature),
        tempMin: Number(result.daily?.temperature_2m_min?.[i] ?? temperature),
        rainProb: Number(result.daily?.precipitation_probability_max?.[i] ?? 0),
        rainSum: Number(result.daily?.precipitation_sum?.[i] ?? 0),
      })
    }
    orchardState.weather = {
      temperature: temperature!,
      code: code!,
      humidity: Number.isFinite(result.current?.relative_humidity_2m) ? result.current!.relative_humidity_2m! : null,
      windSpeed: Number.isFinite(result.current?.wind_speed_10m) ? result.current!.wind_speed_10m! : null,
      daily,
    }
    orchardState.weatherError = ''
  } catch (cause) {
    if (version === weatherVersion) {
      orchardState.weather = null
      orchardState.weatherError = (cause as Error).message
    }
  } finally {
    if (version === weatherVersion) orchardState.weatherBusy = false
  }
}

export function setOrchardPlace(next: Place) {
  orchardState.place = next
  orchardState.weather = null
  orchardState.weatherError = ''
  uni.setStorageSync(PLACE_KEY, next)
  // 若用户尚未手动指定果园定位，同步更新内存中的展示定位
  orchardState.profile = {
    ...orchardState.profile,
    location_name: next.name,
    latitude: next.latitude,
    longitude: next.longitude,
  }
  void refreshOrchardWeather()
}

export function applyServerOrchardProfile(data: OrchardProfileData) {
  const p = orchardState.place
  const merged: OrchardProfileData = {
    fruit: data.fruit,
    stage_mode: data.stage_mode,
    stage: data.stage,
    location_name: data.location_name || p?.name || null,
    latitude: data.latitude ?? p?.latitude ?? null,
    longitude: data.longitude ?? p?.longitude ?? null,
    configured: !!data.configured,
  }
  orchardState.profile = merged
  orchardState.profileLoaded = true
  uni.setStorageSync(PROFILE_KEY, merged)
}

export function effectiveOrchardProfile(): OrchardProfileData {
  const p = orchardState.place
  return {
    ...orchardState.profile,
    location_name: p?.name || orchardState.profile.location_name,
    latitude: p?.latitude ?? orchardState.profile.latitude,
    longitude: p?.longitude ?? orchardState.profile.longitude,
  }
}

export const aiWeatherSummary = computed(() =>
  formatWeatherSummaryForAI(orchardState.place?.name || orchardState.profile.location_name, orchardState.weather),
)

export function computeCurrentStrategy(opts?: { hour?: number; currentThreshold?: number; patrolEnabled?: boolean }) {
  return evaluateOrchardStrategy({
    profile: effectiveOrchardProfile(),
    weather: orchardState.weather,
    hour: opts?.hour,
    currentThreshold: opts?.currentThreshold,
    patrolEnabled: opts?.patrolEnabled,
  })
}
