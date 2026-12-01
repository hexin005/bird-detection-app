<script setup lang="ts">
// split-flap 翻牌字:值变化时旧字 rotateX 翻出、新字翻入(120ms+120ms),落定静止。
// 用于信号站等级大字等「换牌」叙事时刻;reduced-motion 下瞬时换字。
import { onBeforeUnmount, ref, watch } from 'vue'

const props = defineProps<{ value: string }>()
const current = ref(props.value)
const previous = ref('')
const flipping = ref(false)
let timer: ReturnType<typeof setTimeout> | undefined
watch(() => props.value, (n, o) => {
  if (n === o) return
  previous.value = o
  current.value = n
  flipping.value = true
  clearTimeout(timer)
  timer = setTimeout(() => { flipping.value = false; previous.value = '' }, 300)
})
onBeforeUnmount(() => clearTimeout(timer))
</script>

<template>
  <text class="qh-flap">
    <text v-if="flipping" class="qh-flap__leaf is-out">{{ previous }}</text>
    <text class="qh-flap__leaf" :class="{ 'is-in': flipping }">{{ current }}</text>
  </text>
</template>