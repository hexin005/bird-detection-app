// 告警合并(纯函数,无 Vue 依赖,供 node --test 直接验证):
// 同一检测任务、同一鸟种、相邻告警间隔不超过 gapSec 的待处理告警合成一个「鸟群事件」,
// 降低重复卡片带来的告警疲劳。只影响展示分组,不改动后端告警状态。
export type GroupableAlarm = { id: string; task_id: string; species: string; at: number; count: number; confidence: number }

export type AlarmGroup<T extends GroupableAlarm> = {
  key: string
  /** 最新一报(驱离指令关联它) */
  head: T
  /** 组内全部告警,新 → 旧 */
  items: T[]
  /** 组内单报最多只数 */
  peak: number
  /** 最早一报时间 */
  since: number
}

export function groupAlarms<T extends GroupableAlarm>(list: readonly T[], gapSec = 600): AlarmGroup<T>[] {
  const sorted = [...list].sort((a, b) => b.at - a.at)
  const groups: AlarmGroup<T>[] = []
  for (const alarm of sorted) {
    const group = groups.find(g =>
      g.head.species === alarm.species &&
      g.head.task_id === alarm.task_id &&
      g.since - alarm.at <= gapSec)
    if (group) {
      group.items.push(alarm)
      group.since = alarm.at
      group.peak = Math.max(group.peak, alarm.count)
    } else {
      groups.push({ key: alarm.id, head: alarm, items: [alarm], peak: alarm.count, since: alarm.at })
    }
  }
  return groups
}
