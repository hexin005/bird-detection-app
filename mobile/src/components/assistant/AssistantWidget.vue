<script setup lang="ts">
// AI 助手悬浮层(挂 AppHost 根层,主题/页面切换不卸载):
// - 按钮态:右下角可拖动悬浮胶囊球(不再贴右缘遮挡滚动条和卡片文字)
// - 小窗态:右下浮窗,■ 最大化 → AppHost 的 assistant 整页 overlay;— 收起回悬浮球
// - 整页态由 AppHost overlay 承载,本组件此时不渲染窗口
import { computed, reactive, ref } from 'vue'
import { useHost } from '../host/hostContext'
import AssistantChat from './AssistantChat.vue'

const host = useHost()
const showTab = computed(() => host.page === 'monitor' && !host.assistantOpen && !host.assistantMax)
const showWin = computed(() => host.assistantOpen && !host.assistantMax)

// 可拖动位置:以容器右下角为基准偏移(px),保证不越出状态栏与底部导航安全区
const layerRef = ref<HTMLElement | null>(null)
const offset = reactive({ right: 12, bottom: 72 })
let drag: { startX: number; startY: number; origR: number; origB: number; moved: boolean } | null = null

function onPointerDown(e: PointerEvent) {
  drag = { startX: e.clientX, startY: e.clientY, origR: offset.right, origB: offset.bottom, moved: false }
  ;(e.currentTarget as HTMLElement | null)?.setPointerCapture?.(e.pointerId)
}
function onPointerMove(e: PointerEvent) {
  if (!drag) return
  const dx = e.clientX - drag.startX
  const dy = e.clientY - drag.startY
  if (Math.abs(dx) > 4 || Math.abs(dy) > 4) drag.moved = true
  if (!drag.moved) return
  const hostEl = (layerRef.value as unknown as { $el?: HTMLElement })?.$el ?? layerRef.value
  const rect = hostEl?.getBoundingClientRect?.() ?? { width: 390, height: 780 }
  const maxR = Math.max(12, rect.width - 68)
  const maxB = Math.max(72, rect.height - 110)
  offset.right = Math.min(maxR, Math.max(10, Math.round(drag.origR - dx)))
  offset.bottom = Math.min(maxB, Math.max(66, Math.round(drag.origB - dy)))
}
function onPointerUp() {
  const wasClick = drag && !drag.moved
  drag = null
  if (wasClick) host.assistantOpen = true
}
</script>

<template>
  <view ref="layerRef" class="as-layer">
    <!-- 按钮态:可拖动悬浮球(默认停右下安全区,可随意拖开不挡内容) -->
    <view
      v-if="showTab"
      class="as-fab"
      :style="{ right: offset.right + 'px', bottom: offset.bottom + 'px' }"
      aria-label="打开 AI 助手（可拖动）"
      @pointerdown="onPointerDown"
      @pointermove="onPointerMove"
      @pointerup="onPointerUp"
      @pointercancel="drag = null"
    >
      <svg width="13" height="13" viewBox="0 0 20 20" fill="none"><path d="M10 2l1.8 4.9L17 8.7l-4.2 3 1 5.3L10 14.4l-3.8 2.6 1-5.3-4.2-3 5.2-1.8L10 2z" fill="currentColor"/></svg>
      <text class="as-fab__t mono">AI</text>
    </view>

    <!-- 小窗态 -->
    <view v-if="showWin" class="as-win">
      <view class="qh-window as-win__frame">
        <view class="qh-tbar as-win__bar">
          <text class="qh-tbar__t">AI 助手</text>
          <view class="as-win__btns">
            <view class="as-wbtn" aria-label="最大化" @click="host.assistantOpen = false; host.assistantMax = true">
              <svg width="10" height="10" viewBox="0 0 10 10" fill="none"><rect x="1" y="1" width="8" height="8" stroke="currentColor" stroke-width="1.5"/></svg>
            </view>
            <view class="as-wbtn" aria-label="收起" @click="host.assistantOpen = false">
              <svg width="10" height="10" viewBox="0 0 10 10" fill="none"><path d="M1 5h8" stroke="currentColor" stroke-width="1.5"/></svg>
            </view>
          </view>
        </view>
        <view class="as-win__body"><AssistantChat /></view>
      </view>
    </view>
  </view>
</template>

<style scoped>
.as-layer{position:fixed;top:0;right:0;bottom:0;left:0;width:390px;max-width:100%;margin:0 auto;pointer-events:none;z-index:15}
/* 可拖动悬浮球:小巧紧凑,停靠 dock 上方安全区,支持指针拖拽 */
.as-fab{pointer-events:auto;position:absolute;display:flex;align-items:center;gap:4px;padding:7px 10px;border:2px solid var(--ink-900);border-radius:999px;background:var(--accent);color:var(--accent-fg);box-shadow:2px 3px 0 var(--shadow-ink);cursor:grab;user-select:none;touch-action:none}
.as-fab:active{cursor:grabbing;transform:translate(1px,1px)}
.as-fab__t{font-size:11px;font-weight:900;letter-spacing:1px}
/* 小窗态:右下,dock 上方 */
.as-win{pointer-events:auto;position:absolute;right:10px;bottom:calc(var(--tabbar-height) + 10px);width:358px;max-width:calc(100% - 20px);height:62%;max-height:calc(100% - var(--statusbar-height) - var(--tabbar-height) - 20px);display:flex}
.as-win__frame{width:100%;height:100%;display:flex;flex-direction:column;padding:0}
.as-win__bar{position:relative;flex-shrink:0}
.as-win__btns{position:absolute;right:6px;top:50%;transform:translateY(-50%);display:flex;gap:6px}
.as-wbtn{pointer-events:auto;width:22px;height:18px;border:2px solid var(--ink-900);background:var(--surface-card);color:var(--ink-900);display:flex;align-items:center;justify-content:center;cursor:pointer}
.as-win__body{flex:1 1 0%;min-height:0;padding:8px 10px 10px;display:flex}
.as-win__body > :deep(.as-chat){flex:1;min-width:0}
</style>
