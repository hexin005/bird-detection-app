<script setup lang="ts">
// 里程计数字:每位数字一条 0-9 竖带,translateY 落到目标位。
// 逐位「咔哒」:steps 数 = 该位变化格数,保证每一帧都停在整数 digit 上(不露半字)。
// B=200ms / C=240ms(见组件层 CSS);首屏从 0 滚到目标一次;非数字字符原样静态。
import { computed, onMounted, ref, watch } from 'vue'

const props = defineProps<{ value: number | string }>()
const chars = computed(() => String(props.value).split(''))
const settled = ref(false)
const stepsArr = ref<number[]>([])
const isDigit = (c: string) => c >= '0' && c <= '9'
const deltaOf = (n: string[], o?: string[]) => n.map((c, i) => isDigit(c) ? Math.max(1, Math.abs(Number(c) - Number(o?.[i] ?? '0'))) : 1)
onMounted(() => {
  stepsArr.value = deltaOf(chars.value)
  requestAnimationFrame(() => { settled.value = true })
})
watch(chars, (n, o) => { stepsArr.value = deltaOf(n, o) })
const offset = (c: string) => settled.value && isDigit(c) ? -Number(c) : 0
</script>

<template>
  <text class="qh-odo">
    <text v-for="(c, i) in chars" :key="i" class="qh-odo__digit" :style="{ width: isDigit(c) ? '1ch' : 'auto' }">
      <text v-if="isDigit(c)" class="qh-odo__reel" :style="{ transform: 'translateY(' + offset(c) + 'em)', transitionTimingFunction: 'steps(' + (stepsArr[i] || 1) + ', end)' }">
        <text v-for="n in 10" :key="n">{{ n - 1 }}</text>
      </text>
      <text v-else class="qh-odo__static">{{ c }}</text>
    </text>
  </text>
</template>