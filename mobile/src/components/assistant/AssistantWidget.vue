<script setup lang="ts">
// AI 助手悬浮层(挂 AppHost 根层,主题/页面切换不卸载):
// - 按钮态:首页可拖动悬浮胶囊球,松手后按中线自动吸附至屏幕左/右边缘并记忆停靠位置
// - 小窗态:居中偏下浮窗,■ 全屏展开 → AppHost 的 assistant 全屏视图;— 收起回悬浮球
// - 整页态由 AppHost overlay 承载,本组件此时不渲染窗口
import { computed, nextTick, onMounted, onUnmounted, reactive, ref, watch } from 'vue'
import { useHost } from '../host/hostContext'
import AssistantChat from './AssistantChat.vue'
import {
  clampFabDrag,
  computeTopRatio,
  resolveFabFromSaved,
  snapFabToEdge,
  type SnapBounds,
  type SnapSide,
} from '../../utils/floatingSnap'

const STORAGE_KEY = 'qh_ai_fab_pos_v1'
const DRAG_THRESHOLD_PX = 6

const host = useHost()
const showTab = computed(() => host.page === 'monitor' && !host.assistantOpen && !host.assistantMax)
const showWin = computed(() => host.assistantOpen && !host.assistantMax)

const layerRef = ref<HTMLElement | { $el?: HTMLElement } | null>(null)
const fabRef = ref<HTMLElement | { $el?: HTMLElement } | null>(null)

const pos = reactive<{ left: number; top: number; side: SnapSide; ready: boolean }>({
  left: 316,
  top: 660,
  side: 'right',
  ready: false,
})
const isDragging = ref(false)
const isSnapping = ref(false)
let snapTimer: ReturnType<typeof setTimeout> | null = null
let suppressClickUntil = 0
let savedPref: { side: SnapSide; topRatio: number } = loadSavedPref()
let boundFabEl: HTMLElement | null = null

interface DragSession {
  kind: 'pointer' | 'mouse' | 'touch'
  id: number
  startX: number
  startY: number
  origLeft: number
  origTop: number
  moved: boolean
}
let drag: DragSession | null = null

function unwrapEl(v: HTMLElement | { $el?: HTMLElement } | null): HTMLElement | null {
  if (!v) return null
  const candidate = (v as { $el?: HTMLElement }).$el ?? v
  return candidate instanceof HTMLElement ? candidate : null
}

function loadSavedPref(): { side: SnapSide; topRatio: number } {
  try {
    const raw = uni.getStorageSync(STORAGE_KEY)
    if (raw && typeof raw === 'string') {
      const parsed = JSON.parse(raw) as { side?: string; topRatio?: number }
      const side: SnapSide = parsed.side === 'left' ? 'left' : 'right'
      const topRatio = typeof parsed.topRatio === 'number' && Number.isFinite(parsed.topRatio) ? parsed.topRatio : 1
      return { side, topRatio }
    }
  } catch { /* ignore corrupted storage */ }
  return { side: 'right', topRatio: 1 }
}

function persistPref(side: SnapSide, topRatio: number) {
  savedPref = { side, topRatio }
  try {
    uni.setStorageSync(STORAGE_KEY, JSON.stringify(savedPref))
  } catch { /* ignore storage quota error */ }
}

function readBounds(): SnapBounds {
  const layerEl = unwrapEl(layerRef.value)
  const fabEl = unwrapEl(fabRef.value)
  const rect = layerEl?.getBoundingClientRect?.()
  const fabRect = fabEl?.getBoundingClientRect?.()
  return {
    containerWidth: rect?.width && rect.width > 0 ? rect.width : Math.min(window.innerWidth || 390, 390),
    containerHeight: rect?.height && rect.height > 0 ? rect.height : (window.innerHeight || 780),
    fabWidth: fabRect?.width && fabRect.width > 0 ? fabRect.width : 62,
    fabHeight: fabRect?.height && fabRect.height > 0 ? fabRect.height : 32,
    edgeGap: 8,
    topSafe: 68,
    bottomSafe: 72,
  }
}

function syncPositionToBounds() {
  const b = readBounds()
  const resolved = resolveFabFromSaved(savedPref.side, savedPref.topRatio, b)
  pos.left = resolved.left
  pos.top = resolved.top
  pos.side = resolved.side
  pos.ready = true
}

function detachWindowListeners() {
  window.removeEventListener('pointermove', onWindowPointerMove)
  window.removeEventListener('pointerup', onWindowPointerUp)
  window.removeEventListener('pointercancel', onWindowPointerCancel)
  window.removeEventListener('mousemove', onWindowMouseMove)
  window.removeEventListener('mouseup', onWindowMouseUp)
  window.removeEventListener('touchmove', onWindowTouchMove)
  window.removeEventListener('touchend', onWindowTouchEnd)
  window.removeEventListener('touchcancel', onWindowTouchCancel)
}

function beginDrag(kind: DragSession['kind'], id: number, clientX: number, clientY: number) {
  if (drag) return
  if (snapTimer) {
    clearTimeout(snapTimer)
    snapTimer = null
  }
  isSnapping.value = false
  if (!pos.ready) syncPositionToBounds()
  drag = {
    kind,
    id,
    startX: clientX,
    startY: clientY,
    origLeft: pos.left,
    origTop: pos.top,
    moved: false,
  }
  if (kind === 'pointer') {
    window.addEventListener('pointermove', onWindowPointerMove, { passive: false })
    window.addEventListener('pointerup', onWindowPointerUp)
    window.addEventListener('pointercancel', onWindowPointerCancel)
  } else if (kind === 'mouse') {
    window.addEventListener('mousemove', onWindowMouseMove)
    window.addEventListener('mouseup', onWindowMouseUp)
  } else {
    window.addEventListener('touchmove', onWindowTouchMove, { passive: false })
    window.addEventListener('touchend', onWindowTouchEnd)
    window.addEventListener('touchcancel', onWindowTouchCancel)
  }
}

function updateDrag(clientX: number, clientY: number, preventDefault?: () => void) {
  if (!drag) return
  const dx = clientX - drag.startX
  const dy = clientY - drag.startY
  if (!drag.moved && Math.hypot(dx, dy) >= DRAG_THRESHOLD_PX) {
    drag.moved = true
    isDragging.value = true
  }
  if (!drag.moved) return
  preventDefault?.()
  const clamped = clampFabDrag(drag.origLeft + dx, drag.origTop + dy, readBounds())
  pos.left = clamped.left
  pos.top = clamped.top
}

function finishDrag(allowOpenOnTap: boolean) {
  const session = drag
  drag = null
  isDragging.value = false
  detachWindowListeners()
  if (!session) return
  // 抑制随后由浏览器派发的冗余 click 事件
  suppressClickUntil = Date.now() + 400
  if (!session.moved) {
    if (allowOpenOnTap) host.assistantOpen = true
    return
  }
  // 松手后自动吸附到更近的屏幕左/右边缘
  const bounds = readBounds()
  const snapped = snapFabToEdge(pos.left, pos.top, bounds)
  isSnapping.value = true
  pos.left = snapped.left
  pos.top = snapped.top
  pos.side = snapped.side
  persistPref(snapped.side, computeTopRatio(snapped.top, bounds))
  snapTimer = setTimeout(() => {
    isSnapping.value = false
    snapTimer = null
  }, 300)
}

function onNativePointerDown(e: PointerEvent) {
  if (e.button && e.button !== 0) return
  beginDrag('pointer', e.pointerId, e.clientX, e.clientY)
  ;(e.currentTarget as HTMLElement | null)?.setPointerCapture?.(e.pointerId)
}
function onWindowPointerMove(e: PointerEvent) {
  if (!drag || drag.kind !== 'pointer' || e.pointerId !== drag.id) return
  updateDrag(e.clientX, e.clientY, () => e.preventDefault())
}
function onWindowPointerUp(e: PointerEvent) {
  if (!drag || drag.kind !== 'pointer' || e.pointerId !== drag.id) return
  finishDrag(true)
}
function onWindowPointerCancel(e: PointerEvent) {
  if (!drag || drag.kind !== 'pointer' || e.pointerId !== drag.id) return
  finishDrag(false)
}

function onNativeMouseDown(e: MouseEvent) {
  if (e.button !== 0 || drag) return
  beginDrag('mouse', 0, e.clientX, e.clientY)
}
function onWindowMouseMove(e: MouseEvent) {
  if (!drag || drag.kind !== 'mouse') return
  updateDrag(e.clientX, e.clientY, () => e.preventDefault())
}
function onWindowMouseUp() {
  if (!drag || drag.kind !== 'mouse') return
  finishDrag(true)
}

function onNativeTouchStart(e: TouchEvent) {
  if (drag || !e.changedTouches.length) return
  const t = e.changedTouches[0]
  beginDrag('touch', t.identifier, t.clientX, t.clientY)
}
function onWindowTouchMove(e: TouchEvent) {
  if (!drag || drag.kind !== 'touch') return
  const t = Array.from(e.changedTouches).find(item => item.identifier === drag!.id)
  if (!t) return
  updateDrag(t.clientX, t.clientY, () => e.preventDefault())
}
function onWindowTouchEnd(e: TouchEvent) {
  if (!drag || drag.kind !== 'touch') return
  if (!Array.from(e.changedTouches).some(item => item.identifier === drag!.id)) return
  finishDrag(true)
}
function onWindowTouchCancel(e: TouchEvent) {
  if (!drag || drag.kind !== 'touch') return
  if (!Array.from(e.changedTouches).some(item => item.identifier === drag!.id)) return
  finishDrag(false)
}

function onFabClick() {
  if (Date.now() < suppressClickUntil) return
  host.assistantOpen = true
}

function unbindFabDom() {
  if (!boundFabEl) return
  boundFabEl.removeEventListener('pointerdown', onNativePointerDown)
  boundFabEl.removeEventListener('mousedown', onNativeMouseDown)
  boundFabEl.removeEventListener('touchstart', onNativeTouchStart)
  boundFabEl = null
}

function bindFabDom() {
  const el = unwrapEl(fabRef.value)
  if (el === boundFabEl) return
  unbindFabDom()
  if (!el) return
  boundFabEl = el
  el.addEventListener('pointerdown', onNativePointerDown)
  el.addEventListener('mousedown', onNativeMouseDown)
  el.addEventListener('touchstart', onNativeTouchStart, { passive: true })
}

function onResize() {
  if (isDragging.value) return
  isSnapping.value = false
  syncPositionToBounds()
}

watch(fabRef, () => {
  void nextTick(() => {
    bindFabDom()
    if (showTab.value) syncPositionToBounds()
  })
})

watch(showTab, visible => {
  if (visible) {
    void nextTick(() => {
      bindFabDom()
      syncPositionToBounds()
    })
  } else {
    unbindFabDom()
  }
})

onMounted(() => {
  void nextTick(() => {
    bindFabDom()
    syncPositionToBounds()
  })
  window.addEventListener('resize', onResize)
})

onUnmounted(() => {
  unbindFabDom()
  detachWindowListeners()
  window.removeEventListener('resize', onResize)
  if (snapTimer) clearTimeout(snapTimer)
})
</script>

<template>
  <view ref="layerRef" class="as-layer">
    <!-- 按钮态:可拖动悬浮球(松手自动吸附左右边缘,轻点打开小窗) -->
    <view
      v-if="showTab"
      ref="fabRef"
      class="as-fab"
      :class="{
        'is-dragging': isDragging,
        'is-snapping': isSnapping,
        'is-left': pos.side === 'left',
        'is-right': pos.side === 'right',
      }"
      :data-snap-side="pos.side"
      :style="pos.ready ? { left: pos.left + 'px', top: pos.top + 'px' } : { right: '8px', bottom: '72px' }"
      role="button"
      aria-label="打开 AI 助手（可拖动并自动吸边）"
      @click="onFabClick"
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
            <view class="as-wbtn" role="button" aria-label="全屏展开" title="全屏展开" @click="host.assistantOpen = false; host.assistantMax = true">
              <svg width="10" height="10" viewBox="0 0 10 10" fill="none"><rect x="1" y="1" width="8" height="8" stroke="currentColor" stroke-width="1.5"/></svg>
            </view>
            <view class="as-wbtn" role="button" aria-label="收起小窗" title="收起小窗" @click="host.assistantOpen = false">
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
.as-layer{position:absolute;top:0;right:0;bottom:0;left:0;pointer-events:none;z-index:15}
/* 可拖动悬浮球:停靠左右边缘,拖拽跟随无延迟,松手弹性吸边 */
.as-fab{pointer-events:auto;position:absolute;display:flex;align-items:center;gap:4px;padding:7px 11px;border:2px solid var(--ink-900);border-radius:999px;background:var(--accent);color:var(--accent-fg);box-shadow:2px 3px 0 var(--shadow-ink);cursor:grab;user-select:none;-webkit-user-select:none;touch-action:none;will-change:left,top,transform}
.as-fab.is-dragging{cursor:grabbing;transform:scale(1.07);box-shadow:0 8px 20px rgba(19,49,36,.28);transition:transform 120ms ease}
.as-fab.is-snapping{transition:left 280ms cubic-bezier(.22,1.25,.36,1), top 200ms ease-out, transform 160ms ease}
.as-fab__t{font-size:11px;font-weight:900;letter-spacing:1px}
/* 小窗态:水平居中偏下,dock 上方 */
.as-win{pointer-events:auto;position:absolute;left:0;right:0;margin:0 auto;bottom:calc(var(--tabbar-height) + 18px);width:358px;max-width:calc(100% - 20px);height:62%;max-height:calc(100% - 110px);display:flex}
.as-win__frame{width:100%;height:100%;display:flex;flex-direction:column;padding:0}
.as-win__bar{position:relative;flex-shrink:0}
.as-win__btns{position:absolute;right:8px;top:50%;transform:translateY(-50%);display:flex;gap:6px}
.as-wbtn{pointer-events:auto;width:24px;height:20px;border:2px solid var(--ink-900);background:var(--surface-card);color:var(--ink-900);display:flex;align-items:center;justify-content:center;cursor:pointer}
.as-win__body{flex:1 1 0%;min-height:0;padding:8px 10px 10px;display:flex}
.as-win__body > :deep(.as-chat){flex:1;min-width:0}
</style>
