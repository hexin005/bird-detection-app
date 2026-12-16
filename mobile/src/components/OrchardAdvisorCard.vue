<script setup lang="ts">
// 因地制宜 · 今日护果与农事协同卡：
// 融合定位气候带 × 主栽果树 × 当前物候期 × 实时与未来3日气象，提供可执行的巡逻/阈值/挂果区联动。
import { computed, ref } from 'vue'
import { useHost } from './host/hostContext'
import { computeCurrentStrategy, orchardState } from '../data/orchardContext'
import type { OrchardQuickAction } from '../utils/orchardAdvisor'

const host = useHost()
const expanded = ref(false)
const busy = ref(false)

const strategy = computed(() => computeCurrentStrategy({
  currentThreshold: host.s?.settings.confidence ?? host.preferences.confidence,
  patrolEnabled: !!host.patrol?.enabled,
}))

const placeLabel = computed(() => orchardState.place?.name || orchardState.profile.location_name || '未定位')

async function runAction(act: OrchardQuickAction) {
  if (busy.value) return
  if (act.kind === 'roi') {
    host.openFruitZoneSetup()
    return
  }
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
</script>

<template>
  <view class="ag-card" :class="['is-' + strategy.guardLevel, { 'is-signal': host.theme === 'signal' }]">
    <view class="ag-bar">
      <text class="ag-bar__tag">因地制宜 · 护果农事</text>
      <text class="ag-bar__meta mono">{{ placeLabel }} · {{ strategy.fruit.name }}·{{ strategy.stageLabel }}</text>
      <button class="ag-bar__cfg" @click="host.openOrchardProfile()">配置 ✎</button>
    </view>

    <view class="ag-bd">
      <view class="ag-head">
        <text class="ag-pill" :class="'is-' + strategy.guardLevel">{{ strategy.guardLabel }}</text>
        <text class="ag-headline">{{ strategy.headline }}</text>
      </view>

      <view v-if="strategy.humidity != null || strategy.windKmh != null || strategy.rainProb24h != null" class="ag-tele mono">
        <text v-if="strategy.humidity != null">湿度 {{ strategy.humidity }}%</text>
        <text v-if="strategy.windKmh != null">风速 {{ strategy.windKmh }}km/h</text>
        <text v-if="strategy.rainProb24h != null">24h降水 {{ strategy.rainProb24h }}%</text>
        <text>{{ strategy.zoneLabel }}</text>
      </view>

      <view class="ag-block">
        <text class="ag-lbl">🛡 防鸟策略</text>
        <text class="ag-txt">{{ strategy.birdStrategy }}</text>
      </view>

      <view class="ag-block">
        <text class="ag-lbl">🌱 农事协同</text>
        <text v-for="(tip, i) in strategy.farmingTips" :key="i" class="ag-tip">· {{ tip }}</text>
      </view>

      <view v-if="strategy.quickActions.length" class="ag-acts">
        <button
          v-for="act in strategy.quickActions"
          :key="act.label"
          class="ag-act"
          :disabled="busy || host.store.busy"
          @click="runAction(act)"
        >✦ {{ act.label }}</button>
      </view>

      <view class="ag-more-row">
        <text class="ag-more" @click="expanded = !expanded">
          {{ expanded ? '收起 3 日气象与重点防鸟 ▴' : '展开 3 日预报与本果重点防鸟 ▾' }}
        </text>
      </view>

      <template v-if="expanded">
        <view v-if="strategy.next3Days.length" class="ag-days">
          <view v-for="d in strategy.next3Days" :key="d.date" class="ag-day">
            <text class="ag-day__t">{{ d.dayLabel }} · {{ d.weatherLabel }}</text>
            <text class="ag-day__v mono">{{ d.tempRange }}</text>
            <text class="ag-day__r mono">降水 {{ d.rainProb }}%</text>
            <text class="ag-day__b" :class="'is-' + d.level">{{ d.birdTag }}</text>
          </view>
        </view>
        <view class="ag-birds">
          <text class="ag-birds__lbl">{{ strategy.fruit.name }}重点防鸟（点查图鉴）：</text>
          <view class="ag-birds__list">
            <text
              v-for="sp in strategy.keyBirds"
              :key="sp"
              class="ag-bird"
              @click="host.viewSpeciesGuide(sp)"
            >{{ sp }} ›</text>
          </view>
        </view>
      </template>

      <text class="ag-foot">{{ strategy.basisLine }} · 农事参考，结合大棚与田间实际调整</text>
    </view>
  </view>
</template>

<style scoped>
.ag-card {
  border: 2px solid #163327;
  background: var(--surface-card);
  box-shadow: 3px 3px 0 var(--shadow-ink);
  color: var(--ink-900);
}
.ag-bar {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 5px 8px;
  background: #1b4332;
  color: #f2f7f4;
  border-bottom: 2px solid #163327;
}
.ag-bar__tag {
  font-size: 9.5px;
  font-weight: 900;
  letter-spacing: 1px;
  color: #c8e858;
  flex-shrink: 0;
}
.ag-bar__meta {
  flex: 1;
  min-width: 0;
  font-size: 9px;
  color: #d6e8de;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ag-bar__cfg {
  flex-shrink: 0;
  padding: 2px 7px;
  border: 1.5px solid #c8e858;
  background: rgba(200, 232, 88, 0.14);
  color: #c8e858;
  font-size: 9.5px;
  font-weight: 900;
  cursor: pointer;
}
.ag-bd {
  padding: 9px 10px;
  display: flex;
  flex-direction: column;
  gap: 7px;
}
.ag-head {
  display: flex;
  align-items: flex-start;
  gap: 7px;
}
.ag-pill {
  flex-shrink: 0;
  font-size: 9.5px;
  font-weight: 900;
  padding: 2px 6px;
  border: 1.5px solid #163327;
  background: #eef5ec;
  color: #163327;
}
.ag-pill.is-critical { background: #c93135; color: #fff; border-color: #7f1d1d; }
.ag-pill.is-high { background: #fef3c7; color: #92400e; border-color: #92400e; }
.ag-pill.is-eco_rest { background: #e8f5e9; color: #1b4332; border-color: #1b4332; }
.ag-headline {
  flex: 1;
  font-size: 11.5px;
  font-weight: 900;
  line-height: 1.4;
  color: #163327;
}
.ag-tele {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}
.ag-tele text {
  font-size: 9px;
  font-weight: 800;
  padding: 2px 6px;
  border: 1px solid #c6d5cb;
  background: var(--surface-sunken);
  color: var(--ink-700);
}
.ag-block {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.ag-lbl {
  font-size: 10px;
  font-weight: 900;
  color: #1b4332;
}
.ag-txt, .ag-tip {
  font-size: 10.5px;
  line-height: 1.5;
  color: var(--ink-700);
}
.ag-acts {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 2px;
}
.ag-act {
  flex: 1;
  min-width: 140px;
  min-height: 30px;
  padding: 4px 9px;
  border: 1.5px solid #163327;
  background: #1b4332;
  color: #c8e858;
  font-size: 10px;
  font-weight: 900;
  text-align: center;
  cursor: pointer;
}
.ag-act:disabled { opacity: 0.5; cursor: default; }
.ag-more-row {
  display: flex;
  justify-content: flex-end;
}
.ag-more {
  font-size: 9.5px;
  font-weight: 800;
  color: #265943;
  text-decoration: underline;
  cursor: pointer;
}
.ag-days {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 6px;
}
.ag-day {
  border: 1.5px solid #163327;
  background: var(--surface-sunken);
  padding: 6px 5px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  text-align: center;
}
.ag-day__t { font-size: 9.5px; font-weight: 900; color: #163327; }
.ag-day__v { font-size: 10px; font-weight: 800; color: var(--ink-800); }
.ag-day__r { font-size: 8.5px; color: var(--ink-500); }
.ag-day__b {
  font-size: 8.5px;
  font-weight: 900;
  padding: 1px 5px;
  border: 1px solid #163327;
  background: var(--surface-card);
  color: #163327;
}
.ag-day__b.is-high { background: #fef2f2; color: #b91c1c; border-color: #b91c1c; }
.ag-day__b.is-low { background: #e8f5e9; color: #1b4332; border-color: #1b4332; }
.ag-birds {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding-top: 2px;
}
.ag-birds__lbl { font-size: 9.5px; font-weight: 800; color: var(--ink-600); }
.ag-birds__list { display: flex; flex-wrap: wrap; gap: 5px; }
.ag-bird {
  font-size: 9.5px;
  font-weight: 800;
  padding: 2px 7px;
  border: 1px solid #163327;
  background: var(--surface-card);
  color: #163327;
  cursor: pointer;
}
.ag-foot {
  font-size: 8.5px;
  color: var(--ink-400);
  line-height: 1.45;
  border-top: 1px dashed #c6d5cb;
  padding-top: 5px;
}
</style>
