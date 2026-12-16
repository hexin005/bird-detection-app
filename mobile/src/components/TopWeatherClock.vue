<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useOrchard } from '../store'
import {
  computeCurrentStrategy,
  orchardState,
  refreshOrchardWeather,
  requestOpenOrchardModal,
  setOrchardPlace,
  type Place,
} from '../data/orchardContext'
import { weatherCodeLabel } from '../utils/orchardAdvisor'

type GeocodingResult = { name: string; admin1?: string; country?: string; latitude: number; longitude: number; population?: number }

const store = useOrchard()
const now = ref(new Date())
const panelOpen = ref(false)
const query = ref('')
const matches = ref<GeocodingResult[]>([])
const busy = ref(false)
const approximateBusy = ref(false)
const localError = ref('')
let clockTimer: ReturnType<typeof setInterval> | undefined
let weatherTimer: ReturnType<typeof setInterval> | undefined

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

const place = computed(() => orchardState.place)
const weather = computed(() => orchardState.weather)
const error = computed(() => localError.value || orchardState.weatherError)

const clockText = computed(() => {
  const date = now.value
  return [date.getHours(), date.getMinutes(), date.getSeconds()].map(n => String(n).padStart(2, '0')).join(':')
})

const weatherText = computed(() => weather.value
  ? `${weatherCodeLabel(weather.value.code)} ${Math.round(weather.value.temperature)}°C`
  : orchardState.weatherBusy ? '更新中…' : place.value ? '天气暂不可用' : '获取天气')

const strategy = computed(() => computeCurrentStrategy({
  hour: now.value.getHours(),
  currentThreshold: store.state?.settings.confidence ?? 0.35,
}))

const riskLevelClass = computed(() => {
  if (strategy.value.guardLevel === 'critical' || strategy.value.guardLevel === 'high') return 'is-high'
  if (strategy.value.guardLevel === 'eco_rest') return 'is-eco'
  return 'is-low'
})

function choosePlace(next: Place, closePanel = true) {
  setOrchardPlace(next)
  if (closePanel) panelOpen.value = false
  matches.value = []
  localError.value = ''
}

async function approximateLocation() {
  approximateBusy.value = true
  try {
    const result = await requestJson<{
      city?: string; locality?: string; principalSubdivision?: string
      countryName?: string; latitude?: number; longitude?: number
    }>('https://api.bigdatacloud.net/data/reverse-geocode-client?localityLanguage=zh')
    if (place.value && place.value.source !== 'ip') return
    if (!Number.isFinite(result.latitude) || !Number.isFinite(result.longitude)) throw new Error('无法估算所在地区')
    choosePlace({
      name: result.city || result.locality || result.principalSubdivision || result.countryName || '附近',
      latitude: result.latitude!,
      longitude: result.longitude!,
      source: 'ip',
      savedAt: Date.now(),
    }, false)
  } catch (cause) {
    if (!place.value || place.value.source === 'ip') localError.value = (cause as Error).message
  } finally {
    approximateBusy.value = false
  }
}

async function locatePrecisely() {
  if (busy.value) return
  busy.value = true
  localError.value = ''
  try {
    const coords = await new Promise<{ latitude: number; longitude: number }>((resolve, reject) => {
      uni.getLocation({
        type: 'wgs84',
        success: value => resolve(value),
        fail: () => reject(new Error('定位不可用，请搜索城市')),
      })
    })
    const params = new URLSearchParams({
      latitude: String(coords.latitude),
      longitude: String(coords.longitude),
      localityLanguage: 'zh',
    })
    let name = '当前位置'
    try {
      const result = await requestJson<{ city?: string; locality?: string; principalSubdivision?: string }>(
        'https://api.bigdatacloud.net/data/reverse-geocode-client?' + params)
      name = result.city || result.locality || result.principalSubdivision || name
    } catch { /* 地名读取失败时仍可按坐标显示天气 */ }
    choosePlace({
      name,
      latitude: Number(coords.latitude.toFixed(4)),
      longitude: Number(coords.longitude.toFixed(4)),
      source: 'gps',
      savedAt: Date.now(),
    })
  } catch (cause) {
    localError.value = (cause as Error).message
  } finally {
    busy.value = false
  }
}

async function searchCity() {
  const name = query.value.trim()
  if (name.length < 2 || busy.value) return
  busy.value = true
  localError.value = ''
  matches.value = []
  try {
    const fetchOne = async (q: string) => {
      const params = new URLSearchParams({ name: q, count: '8', language: 'zh', format: 'json' })
      const res = await requestJson<{ results?: GeocodingResult[] }>('https://geocoding-api.open-meteo.com/v1/search?' + params)
      return res.results || []
    }
    const list = await fetchOne(name)
    // 中文不带"市"时 GeoNames 常把同名乡镇排在前面，补充检索「地名+市」并按人口降序合并去重
    if (/^[\u4e00-\u9fff]{2,6}$/.test(name) && !/[市县区州盟]$/.test(name)) {
      const extra = await fetchOne(name + '市').catch(() => [] as GeocodingResult[])
      list.push(...extra)
    }
    const seen = new Set<string>()
    const dedup = list.filter(r => {
      const key = `${r.name}-${r.latitude.toFixed(2)}-${r.longitude.toFixed(2)}`
      if (seen.has(key)) return false
      seen.add(key)
      return true
    }).sort((a, b) => (b.population || 0) - (a.population || 0))
    matches.value = dedup.slice(0, 6)
    if (!matches.value.length) localError.value = '未找到城市，请输入更完整的地名'
  } catch (cause) {
    localError.value = (cause as Error).message
  } finally {
    busy.value = false
  }
}

function useSearchResult(result: GeocodingResult) {
  choosePlace({
    name: result.name,
    latitude: result.latitude,
    longitude: result.longitude,
    source: 'manual',
    savedAt: Date.now(),
  })
}

function openOrchardConfig() {
  panelOpen.value = false
  requestOpenOrchardModal()
}

onMounted(() => {
  clockTimer = setInterval(() => { now.value = new Date() }, 1000)
  if (place.value && (place.value.source !== 'ip' || Date.now() - place.value.savedAt < 6 * 60 * 60 * 1000)) {
    void refreshOrchardWeather()
  } else {
    void approximateLocation()
  }
  weatherTimer = setInterval(() => { void refreshOrchardWeather() }, 20 * 60 * 1000)
})
onBeforeUnmount(() => {
  if (clockTimer) clearInterval(clockTimer)
  if (weatherTimer) clearInterval(weatherTimer)
})
</script>

<template>
  <view class="twc">
    <button class="twc__place" :aria-label="`天气地区：${place?.name || '未设置'}，${weatherText}，点击更改`" @click="panelOpen = !panelOpen">
      <svg width="12" height="14" viewBox="0 0 12 14" fill="none" aria-hidden="true"><path d="M6 13s4.5-4.4 4.5-7.5a4.5 4.5 0 10-9 0C1.5 8.6 6 13 6 13z" stroke="currentColor" stroke-width="1.4"/><circle cx="6" cy="5.5" r="1.5" stroke="currentColor" stroke-width="1.3"/></svg>
      <text class="twc__city">{{ place ? `${place.source === 'ip' ? '约·' : ''}${place.name}` : '地区' }}</text>
      <text class="twc__weather">{{ weatherText }}</text>
      <text class="twc__risk" :class="riskLevelClass" :title="strategy.headline">{{ strategy.fruit.name }}·{{ strategy.guardLabel }}</text>
    </button>
    <text class="twc__time" :aria-label="`当前时间 ${clockText}`">{{ clockText }}</text>

    <view v-if="panelOpen" class="twc__panel">
      <view class="twc__panel-head"><text>果园气象与因地制宜定位</text><button aria-label="关闭天气地区设置" @click="panelOpen = false">×</button></view>
      <view class="twc__forecast">
        <text class="twc__f1">{{ strategy.basisLine }}</text>
        <text class="twc__f2"><b>{{ strategy.guardLabel }}</b> — {{ strategy.headline }}</text>
      </view>
      <button v-if="store.token" class="twc__orchard-btn" @click="openOrchardConfig">
        主栽果树：{{ strategy.fruit.name }}（{{ strategy.stageLabel }}）· 点击修改 ›
      </button>
      <text class="twc__note">{{ place?.source === 'ip' ? '当前为网络估算地区，可改用设备定位或搜索城市；切换城市后将自动匹配果区气候带。' : '切换城市后，将实时刷新 3 日天气并联动果区物候建议。' }}</text>
      <button class="twc__action" :disabled="busy" @click="locatePrecisely">使用当前位置</button>
      <view class="twc__search"><input v-model="query" placeholder="搜索城市，例如烟台 / 南京 / 广州" confirm-type="search" @confirm="searchCity"/><button :disabled="busy || query.trim().length < 2" @click="searchCity">搜索</button></view>
      <button v-for="result in matches" :key="`${result.name}-${result.latitude}-${result.longitude}`" class="twc__result" @click="useSearchResult(result)">{{ result.name }}<text>{{ [result.admin1, result.country].filter(Boolean).join(' · ') }}</text></button>
      <text v-if="busy || approximateBusy" class="twc__note">正在获取地区…</text>
      <text v-if="error" class="twc__error">{{ error }}</text>
      <text class="twc__source">天气：Open-Meteo（实时 + 3日预报） · 地区：BigDataCloud / GeoNames</text>
    </view>
  </view>
</template>

<style scoped>
.twc{height:calc(28px + env(safe-area-inset-top));box-sizing:border-box;flex-shrink:0;display:flex;align-items:center;gap:8px;padding:env(safe-area-inset-top) 10px 0;background:var(--surface-card);border-bottom:1px solid var(--line-strong);color:var(--ink-900);position:relative;z-index:30}
.twc__place{flex:1;min-width:0;display:flex;align-items:center;gap:5px;font-size:10px;font-weight:700;cursor:pointer;overflow:hidden;white-space:nowrap}
.twc__place svg{flex-shrink:0}.twc__city{flex-shrink:0;max-width:68px;overflow:hidden;text-overflow:ellipsis}.twc__weather{flex-shrink:0;color:var(--ink-600)}
.twc__risk{flex-shrink:0;font-size:9px;font-weight:900;padding:1px 5px;border:1px solid var(--ink-900);background:var(--surface-sunken);color:var(--ink-900)}
.twc__risk.is-high{background:#fef2f2;color:#b91c1c;border-color:#b91c1c}
.twc__risk.is-eco{background:#e8f5e9;color:#1b4332;border-color:#1b4332}
.twc__forecast{display:flex;flex-direction:column;gap:3px;font-size:10.5px;padding:7px 8px;border:1.5px solid var(--ink-900);background:var(--surface-sunken);line-height:1.45}
.twc__f1{font-size:9.5px;color:var(--ink-600)}
.twc__f2{color:var(--ink-900)}
.twc__orchard-btn{min-height:34px;padding:6px 10px;border:1.5px solid #1b4332;background:#eef5ec;color:#1b4332;font-size:11px;font-weight:900;text-align:left;cursor:pointer}
.twc__time{flex-shrink:0;font-family:var(--font-num);font-size:12px;font-weight:800;font-variant-numeric:tabular-nums;letter-spacing:.5px}
.twc__panel{position:absolute;top:100%;left:8px;right:8px;padding:12px;background:var(--surface-card);border:2px solid var(--ink-900);box-shadow:4px 4px 0 var(--shadow-ink);display:flex;flex-direction:column;gap:8px;color:var(--ink-900)}
.twc__panel-head{display:flex;justify-content:space-between;align-items:center;font-size:13.5px;font-weight:800}.twc__panel-head button{width:22px;height:22px;border:1px solid var(--ink-900);text-align:center;font-size:18px;line-height:18px;cursor:pointer}
.twc__note,.twc__source{font-size:10px;color:var(--ink-600);line-height:1.5}.twc__source{padding-top:4px;border-top:1px solid var(--line)}
.twc__action,.twc__search button{min-height:34px;padding:0 10px;background:var(--ink-900);color:var(--surface-card);font-size:11px;font-weight:800;text-align:center;cursor:pointer}.twc__action[disabled],.twc__search button[disabled]{opacity:.45;cursor:default}
.twc__search{display:flex;border:2px solid var(--ink-900);min-height:36px}.twc__search input{flex:1;min-width:0;padding:0 8px;font-size:12px}.twc__search button{min-height:32px}
.twc__result{display:flex;justify-content:space-between;align-items:center;gap:6px;padding:8px;border:1px solid var(--line-strong);font-size:12px;font-weight:700;text-align:left;cursor:pointer}.twc__result text{font-size:10px;color:var(--ink-600);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.twc__error{font-size:10px;color:var(--danger-fg)}
</style>
