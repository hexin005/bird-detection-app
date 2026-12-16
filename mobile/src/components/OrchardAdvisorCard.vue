<script setup lang="ts">
// 方案 A · 精简果园农情摘要卡 + 完整 3 日气象与农事底部抽屉：
// 首页只保留「状态徽标 + 1 行结论 + 1 行要点 + 1 个优先动作 + 详情入口」，
// 完整温湿风指标、防鸟策略、全部农事、3 日预报与重点防鸟图鉴全部收入底部抽屉。
import { computed, ref } from 'vue'
import { useHost } from './host/hostContext'
import { computeCurrentStrategy, orchardState } from '../data/orchardContext'
import type { OrchardQuickAction } from '../utils/orchardAdvisor'

const host = useHost()
const detailOpen = ref(false)
const busy = ref(false)

const strategy = computed(() => computeCurrentStrategy({
  currentThreshold: host.s?.settings.confidence ?? host.preferences.confidence,
  patrolEnabled: !!host.patrol?.enabled,
}))

const placeLabel = computed(() => orchardState.place?.name || orchardState.profile.location_name || '未定位')
const topAction = computed(() => strategy.value.quickActions[0] ?? null)
const tempText = computed(() => orchardState.weather ? `${Math.round(orchardState.weather.temperature)}°C` : '—')

async function runAction(act: OrchardQuickAction) {
  if (busy.value) return
  busy.value = true
  try {
    if (act.kind === 'threshold') {
      await host.applySuggestedThreshold(act.threshold)
    } else if (act.kind === 'patrol') {
      await host.savePatrol(act.patrolPatch)
    }
  } catch (e) {
    host.notify((e as Error).message || '操作失败')
  } finally {
    busy.value = false
  }
}

function jumpBirdGuide(species: string) {
  detailOpen.value = false
  host.viewSpeciesGuide(species)
}
</script>

<template>
  <!-- 首页精简摘要卡 -->
  <view class="ag-card">
    <view class="ag-hd">
      <view class="ag-hd__l">
        <text class="ag-tag" :class="'is-' + strategy.guardLevel">{{ strategy.guardLabel }}</text>
        <text class="ag-meta">{{ placeLabel }} · {{ strategy.fruit.name }} · {{ strategy.stageLabel }}</text>
      </view>
      <text class="ag-cfg" @click="host.openOrchardProfile()">配置 ✎</text>
    </view>

    <view class="ag-bd">
      <text class="ag-line">{{ strategy.headline }}</text>
      <text v-if="strategy.farmingTips[0]" class="ag-tip">· {{ strategy.farmingTips[0] }}</text>
      <view class="ag-foot">
        <button
          v-if="topAction"
          class="ag-cta"
          :disabled="busy || host.store.busy"
          @click="runAction(topAction)"
        >✦ {{ topAction.label }}</button>
        <text v-else class="ag-zone">{{ strategy.zoneLabel }}</text>
        <text class="ag-more" @click="detailOpen = true">3 日气象与详情 ›</text>
      </view>
    </view>
  </view>

  <!-- 底部详情抽屉：完整温湿风 + 防鸟策略 + 全部农事 + 3 日预报 + 重点鸟种 -->
  <view v-if="detailOpen" class="qh-mask qh-mask--bottom is-open" @click.self="detailOpen = false">
    <view class="qh-sheet ag-sheet">
      <view class="qh-sheet__grab" />
      <view class="qh-sheet__titlerow">
        <text class="qh-sheet__title">因地制宜 · 护果与农事详情</text>
        <button class="qh-iconbtn--sm" aria-label="关闭农情详情" @click="detailOpen = false">×</button>
      </view>

      <view class="ag-sh-meta">
        <text class="ag-tag" :class="'is-' + strategy.guardLevel">{{ strategy.guardLabel }}</text>
        <text class="ag-sh-loc">{{ placeLabel }}（{{ strategy.zoneLabel }}）· {{ strategy.fruit.name }}·{{ strategy.stageLabel }}</text>
        <text class="ag-cfg" @click="detailOpen = false; host.openOrchardProfile()">修改 ›</text>
      </view>

      <view class="ag-tele">
        <view class="ag-tele__item"><text class="b mono">{{ tempText }}</text><text class="l">气温</text></view>
        <view class="ag-tele__item"><text class="b mono">{{ strategy.humidity != null ? strategy.humidity + '%' : '—' }}</text><text class="l">湿度</text></view>
        <view class="ag-tele__item"><text class="b mono">{{ strategy.windKmh != null ? strategy.windKmh + 'km/h' : '—' }}</text><text class="l">风速</text></view>
        <view class="ag-tele__item"><text class="b mono">{{ strategy.rainProb24h != null ? strategy.rainProb24h + '%' : '—' }}</text><text class="l">24h降水</text></view>
      </view>

      <view class="ag-sec">
        <text class="ag-sec__t">🛡 防鸟策略</text>
        <text class="ag-sec__p">{{ strategy.birdStrategy }}</text>
      </view>

      <view class="ag-sec">
        <text class="ag-sec__t">🌱 农事协同</text>
        <text v-for="(tip, i) in strategy.farmingTips" :key="i" class="ag-sec__p">· {{ tip }}</text>
      </view>

      <view v-if="strategy.quickActions.length" class="ag-sh-acts">
        <button
          v-for="act in strategy.quickActions"
          :key="act.label"
          class="qh-btn qh-btn--primary ag-sh-btn"
          :disabled="busy || host.store.busy"
          @click="runAction(act)"
        >✦ {{ act.label }}</button>
      </view>

      <view v-if="strategy.next3Days.length" class="ag-sec">
        <text class="ag-sec__t">未来 3 日气象与鸟情风险</text>
        <view class="ag-days">
          <view v-for="d in strategy.next3Days" :key="d.date" class="ag-day">
            <text class="ag-day__t">{{ d.dayLabel }} · {{ d.weatherLabel }}</text>
            <text class="ag-day__v mono">{{ d.tempRange }}</text>
            <text class="ag-day__r mono">降水 {{ d.rainProb }}%</text>
            <text class="ag-day__b" :class="'is-' + d.level">{{ d.birdTag }}</text>
          </view>
        </view>
      </view>

      <view class="ag-sec">
        <text class="ag-sec__t">{{ strategy.fruit.name }}重点防鸟（点查图鉴）</text>
        <view class="ag-birds">
          <text v-for="sp in strategy.keyBirds" :key="sp" class="ag-bird" @click="jumpBirdGuide(sp)">{{ sp }} ›</text>
        </view>
      </view>

      <text class="qh-svcinfo">{{ strategy.basisLine }} · 农事参考，结合大棚与田间实际调整</text>
    </view>
  </view>
</template>

<style scoped>
/* 精简摘要卡 */
.ag-card {
  background: var(--surface-card);
  border: 1.5px solid #c9d8ce;
  border-radius: 12px;
  box-shadow: 0 2px 8px rgba(19, 49, 36, 0.05);
  overflow: hidden;
  color: #162920;
}
.ag-hd {
  padding: 9px 12px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  border-bottom: 1px solid #e7efe9;
  background: #f8fbf8;
}
.ag-hd__l {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  flex: 1;
}
.ag-tag {
  flex-shrink: 0;
  font-size: 10px;
  font-weight: 900;
  padding: 2px 7px;
  border-radius: 5px;
  background: #e9f5ec;
  color: #1b4332;
  border: 1px solid #b5d6c0;
}
.ag-tag.is-critical { background: #fef2f2; color: #c93135; border-color: #f3b5b7; }
.ag-tag.is-high { background: #fffbeb; color: #b45309; border-color: #f3d28f; }
.ag-tag.is-eco_rest { background: #e9f5ec; color: #1b4332; border-color: #b5d6c0; }
.ag-meta {
  font-size: 11.5px;
  font-weight: 800;
  color: #162920;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ag-cfg {
  flex-shrink: 0;
  font-size: 10.5px;
  font-weight: 800;
  color: #265943;
  cursor: pointer;
}
.ag-bd {
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.ag-line {
  font-size: 12px;
  font-weight: 800;
  color: #133124;
  line-height: 1.4;
}
.ag-tip {
  font-size: 11px;
  color: #4a6357;
  line-height: 1.45;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.ag-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: 2px;
}
.ag-cta {
  padding: 5px 10px;
  min-height: 28px;
  line-height: 1.3;
  border: none;
  border-radius: 6px;
  background: #1b4332;
  color: #c8e858;
  font-size: 10.5px;
  font-weight: 900;
  cursor: pointer;
}
.ag-cta:disabled { opacity: 0.5; cursor: default; }
.ag-zone {
  font-size: 10px;
  font-weight: 700;
  color: #7c9287;
}
.ag-more {
  flex-shrink: 0;
  font-size: 10.5px;
  font-weight: 800;
  color: #265943;
  cursor: pointer;
}

/* 详情底部抽屉 */
.ag-sheet {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.ag-sh-meta {
  display: flex;
  align-items: center;
  gap: 6px;
}
.ag-sh-loc {
  flex: 1;
  min-width: 0;
  font-size: 11px;
  font-weight: 800;
  color: #162920;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ag-tele {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 6px;
}
.ag-tele__item {
  background: #edf3ec;
  border-radius: 8px;
  padding: 7px 4px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
}
.ag-tele__item .b { font-size: 13px; font-weight: 900; color: #133124; }
.ag-tele__item .l { font-size: 9px; font-weight: 700; color: #647c70; }
.ag-sec {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.ag-sec__t { font-size: 11px; font-weight: 900; color: #1b4332; }
.ag-sec__p { font-size: 11px; line-height: 1.5; color: #3d5448; }
.ag-sh-acts { display: flex; flex-direction: column; gap: 6px; }
.ag-sh-btn { min-height: 36px; font-size: 11.5px; }
.ag-days {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 7px;
}
.ag-day {
  background: #f7faf7;
  border: 1px solid #d5e2d8;
  border-radius: 8px;
  padding: 7px 5px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  text-align: center;
}
.ag-day__t { font-size: 10px; font-weight: 900; color: #133124; }
.ag-day__v { font-size: 10.5px; font-weight: 800; color: #162920; }
.ag-day__r { font-size: 9px; color: #647c70; }
.ag-day__b {
  margin-top: 2px;
  font-size: 9px;
  font-weight: 900;
  padding: 1px 6px;
  border-radius: 4px;
  background: #edf3ec;
  color: #1b4332;
}
.ag-day__b.is-high { background: #fef2f2; color: #c93135; }
.ag-day__b.is-low { background: #e9f5ec; color: #1b4332; }
.ag-birds { display: flex; flex-wrap: wrap; gap: 6px; }
.ag-bird {
  font-size: 10.5px;
  font-weight: 800;
  padding: 4px 10px;
  border-radius: 99px;
  background: #fff;
  border: 1px solid #bfd2c5;
  color: #133124;
  cursor: pointer;
}
</style>
