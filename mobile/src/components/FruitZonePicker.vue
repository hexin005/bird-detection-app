<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useOrchard } from '../store'
import { useWorkspace, type FruitZone } from './host/useWorkspace'

const store = useOrchard()
const ws = useWorkspace(store)
const source = computed(() => ws.selected.value?.id || 'demo')
const first = ref<[number, number] | null>(null)
const open = ref(false), ready = ref(false), message = ref('')
const preview = computed(() => store.media('video-preview/' + source.value))
watch(source, () => { open.value = false; first.value = null; ready.value = false; message.value = '' })
watch(() => ws.zoneOpenRequested.value, req => {
  if (req && !ws.running.value && !ws.uploading.value) {
    ws.zoneOpenRequested.value = false
    edit()
  }
}, { immediate: true })
onBeforeUnmount(() => { ws.editingZone.value = false })
function edit() {
  open.value = true
  ready.value = false
  message.value = ''
  first.value = null
  ws.editingZone.value = true
}
function finish(zone: FruitZone | null) {
  ws.zone.value = zone
  ws.editingZone.value = false
  open.value = false
}
function mark(event: MouseEvent) {
  if (!ready.value) return
  const bounds = (event.currentTarget as HTMLElement).getBoundingClientRect()
  const x = Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width))
  const y = Math.max(0, Math.min(1, (event.clientY - bounds.top) / bounds.height))
  if (!first.value) { first.value = [x, y]; return }
  const [a, b] = first.value
  if (Math.abs(x-a) < .02 || Math.abs(y-b) < .02) {
    message.value = '两个角太近，请再点一次对角。'
    return
  }
  finish([Math.min(x,a), Math.min(y,b), Math.max(x,a), Math.max(y,b)].map(v => Number(v.toFixed(5))) as FruitZone)
}
</script>
<template>
  <!-- #ifdef H5 -->
  <view v-if="!ws.running.value && !ws.uploading.value" class="zone-picker">
    <button v-if="!open" class="zone-action" @click="edit">{{ ws.zone.value ? '已圈选挂果区 · 查看或调整' : '圈选挂果区' }}</button>
    <template v-else>
      <text>在视频首帧上依次点矩形的两个对角。</text>
      <div class="zone-image" @click="mark">
        <img :src="preview" alt="当前视频首帧" @load="ready = true" @error="message = '首帧加载失败，请取消后重试。'" />
        <i v-if="first" :style="{left:first[0]*100+'%',top:first[1]*100+'%'}"/>
        <span v-else-if="ws.zone.value" :style="{left:ws.zone.value[0]*100+'%',top:ws.zone.value[1]*100+'%',width:(ws.zone.value[2]-ws.zone.value[0])*100+'%',height:(ws.zone.value[3]-ws.zone.value[1])*100+'%'}"/>
      </div>
      <text aria-live="polite">{{ message || (first ? '请点另一角' : '请点第一个角') }}</text>
      <button class="zone-action" @click="finish(ws.zone.value)">取消调整</button>
      <button v-if="ws.zone.value" class="zone-action" @click="finish(null)">改用全画面告警</button>
    </template>
    <text v-if="ws.zone.value && !open">重点鸟种在区内停留满 3 秒时提醒，其他持续停留进入复核。</text>
  </view>
  <!-- #endif -->
</template>
<style scoped>
.zone-picker{display:grid;gap:8px;padding:10px 0;font-size:13px;color:var(--ink-800,currentColor)}
.zone-action{justify-self:start;margin:0;padding:5px 12px;line-height:1.7;font:inherit;color:inherit;border:1px solid currentColor;border-radius:4px;background:transparent;cursor:pointer}
.zone-image{position:relative;cursor:crosshair;line-height:0;touch-action:manipulation}
.zone-image img{display:block;width:100%;height:auto}
.zone-image i,.zone-image span{position:absolute;pointer-events:none;border:2px solid #ffcf50;box-shadow:0 0 0 1px #302500}
.zone-image i{width:9px;height:9px;transform:translate(-50%,-50%);background:#ffcf50;border-radius:50%}
</style>
