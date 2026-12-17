// AI 悬浮球拖拽边界约束与松手自动吸附左右边缘的纯函数计算。
export type SnapSide = 'left' | 'right'

export interface SnapBounds {
  containerWidth: number
  containerHeight: number
  fabWidth: number
  fabHeight: number
  edgeGap?: number
  topSafe?: number
  bottomSafe?: number
}

export interface FabPosition {
  left: number
  top: number
  side: SnapSide
}

const DEFAULT_EDGE_GAP = 8
const DEFAULT_TOP_SAFE = 68
const DEFAULT_BOTTOM_SAFE = 68

function clamp(v: number, min: number, max: number): number {
  if (max < min) return min
  return Math.min(max, Math.max(min, v))
}

function verticalLimits(b: SnapBounds): { minTop: number; maxTop: number } {
  const topSafe = b.topSafe ?? DEFAULT_TOP_SAFE
  const bottomSafe = b.bottomSafe ?? DEFAULT_BOTTOM_SAFE
  const maxTop = Math.max(topSafe, b.containerHeight - b.fabHeight - bottomSafe)
  return { minTop: topSafe, maxTop }
}

/** 拖拽过程中：允许在安全区内自由移动，不越出顶栏、底栏与左右视口 */
export function clampFabDrag(left: number, top: number, b: SnapBounds): { left: number; top: number } {
  const edgeGap = b.edgeGap ?? DEFAULT_EDGE_GAP
  const minLeft = Math.max(4, Math.floor(edgeGap / 2))
  const maxLeft = Math.max(minLeft, b.containerWidth - b.fabWidth - minLeft)
  const { minTop, maxTop } = verticalLimits(b)
  return {
    left: Math.round(clamp(left, minLeft, maxLeft)),
    top: Math.round(clamp(top, minTop, maxTop)),
  }
}

/** 松手吸附：按悬浮球中心点与屏幕水平中线的距离，自动贴靠左侧或右侧边缘 */
export function snapFabToEdge(left: number, top: number, b: SnapBounds): FabPosition {
  const edgeGap = b.edgeGap ?? DEFAULT_EDGE_GAP
  const { minTop, maxTop } = verticalLimits(b)
  const centerX = left + b.fabWidth / 2
  const side: SnapSide = centerX < b.containerWidth / 2 ? 'left' : 'right'
  const snappedLeft = side === 'left'
    ? edgeGap
    : Math.max(edgeGap, b.containerWidth - b.fabWidth - edgeGap)
  return {
    left: Math.round(snappedLeft),
    top: Math.round(clamp(top, minTop, maxTop)),
    side,
  }
}

/** 将竖直坐标转成 0..1 比例，以便屏幕尺寸变化后仍按相对高度停靠 */
export function computeTopRatio(top: number, b: SnapBounds): number {
  const { minTop, maxTop } = verticalLimits(b)
  if (maxTop <= minTop) return 1
  return Number(clamp((top - minTop) / (maxTop - minTop), 0, 1).toFixed(4))
}

/** 根据已保存的左右侧与相对高度比例恢复像素位置（首次默认停靠右下安全区） */
export function resolveFabFromSaved(side: SnapSide, topRatio: number, b: SnapBounds): FabPosition {
  const edgeGap = b.edgeGap ?? DEFAULT_EDGE_GAP
  const { minTop, maxTop } = verticalLimits(b)
  const ratio = clamp(Number.isFinite(topRatio) ? topRatio : 1, 0, 1)
  const top = Math.round(minTop + (maxTop - minTop) * ratio)
  const left = side === 'left'
    ? edgeGap
    : Math.max(edgeGap, b.containerWidth - b.fabWidth - edgeGap)
  return { left: Math.round(left), top, side }
}
