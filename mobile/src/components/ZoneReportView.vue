<script setup lang="ts">
import { computed, ref } from 'vue'
import type { ZoneReport } from '../types'
const props = defineProps<{report:ZoneReport}>()
defineEmits<{seek:[time:number]}>()
const limit = ref(12)
const reviewOnly = ref(false)
const labels = { priority:'优先提醒', review:'待复核', record:'仅记录' }
const ordered = computed(() => [...props.report.events].sort((a,b) => a.time_s-b.time_s))
const priorities = computed(() => ordered.value.filter(e => e.level === 'priority').length)
const reviews = computed(() => ordered.value.filter(e => e.level === 'review'))
const visible = computed(() => reviewOnly.value ? reviews.value : ordered.value)
</script>
<template>
  <view class="zone-report">
    <strong>挂果区告警对照</strong>
    <text>同一录像 · 原规则 {{ report.baseline.length }} 次 / 仅看区域停留 {{ report.area_alerts.length }} 次 / 加入鸟种判断 {{ priorities }} 次</text>
    <button v-if="reviews.length" class="zone-row" @click="reviewOnly = !reviewOnly; limit = 12">
      {{ reviewOnly ? '显示全部鸟情' : '只看待复核 · ' + reviews.length + ' 条' }}
    </button>
    <button v-for="e in visible.slice(0,limit)" :key="e.id" class="zone-row" @click="$emit('seek',e.time_s)">
      <b>{{ e.time_s.toFixed(1) }} 秒 · {{ e.species }} · {{ labels[e.level] }}</b>
      <span>{{ e.reason }} · 查看录像 ›</span>
    </button>
    <text v-if="!ordered.length">这段录像没有检出鸟情。</text>
    <button v-if="visible.length>limit" @click="limit+=12">加载更多鸟情</button>
  </view>
</template>
<style scoped>
.zone-report{display:grid;gap:8px;padding:12px 0;font-size:13px;line-height:1.5}
.zone-row{display:grid;gap:2px;text-align:left;width:100%;margin:0;padding:8px;color:inherit;background:transparent;border:1px solid var(--line,currentColor);font:inherit;line-height:1.5}
</style>
