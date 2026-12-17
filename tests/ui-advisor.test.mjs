import test from 'node:test'
import assert from 'node:assert/strict'
import { groupAlarms } from '../mobile/src/utils/alarmGroups.ts'
import { adviseRepel, forecastBirdRisk } from '../mobile/src/utils/repelAdvisor.ts'
import {
  classifyClimateZone,
  evaluateOrchardStrategy,
  inferGrowthStage,
  sortedFruitsForZone,
} from '../mobile/src/utils/orchardAdvisor.ts'
import {
  clampFabDrag,
  computeTopRatio,
  resolveFabFromSaved,
  snapFabToEdge,
} from '../mobile/src/utils/floatingSnap.ts'

test('groupAlarms merges consecutive alarms of same species and task within gap window', () => {
  const alarms = [
    { id: 'A3', task_id: 'T1', species: '珠颈斑鸠', at: 1120, count: 2, confidence: 0.91 },
    { id: 'A2', task_id: 'T1', species: '树麻雀', at: 1090, count: 3, confidence: 0.88 },
    { id: 'A1', task_id: 'T1', species: '珠颈斑鸠', at: 1060, count: 4, confidence: 0.90 },
    { id: 'A0', task_id: 'T2', species: '珠颈斑鸠', at: 1050, count: 1, confidence: 0.85 },
  ]
  const groups = groupAlarms(alarms, 600)
  assert.equal(groups.length, 3)
  assert.equal(groups[0].head.id, 'A3')
  assert.equal(groups[0].items.length, 2)
  assert.equal(groups[0].peak, 4)
  assert.equal(groups[1].head.id, 'A2')
  assert.equal(groups[2].head.id, 'A0')
})

test('adviseRepel surfaces protected species gentle mode for mid/low harm species', () => {
  const alarm = { id: 'A1', species: '珠颈斑鸠', at: 2000, status: 'new' }
  const advice = adviseRepel({ alarm, alarms: [alarm], commands: [] })
  assert.ok(advice)
  assert.equal(advice.protection, '国家“三有”保护动物')
  assert.equal(advice.level, 'mid')
  assert.equal(advice.recommendGentle, true)
  assert.equal(advice.habituation, null)
})

test('adviseRepel detects short-interval habituation return and recommends mode rotation', () => {
  const alarms = [
    { id: 'A3', species: '八哥', at: 3000, status: 'new' },
    { id: 'A2', species: '八哥', at: 2700, status: 'handled' },
  ]
  const commands = [
    { id: 'C1', alarm_id: 'A2', status: 'completed', mode: 'acoustic', duration: 5, at: 2705, ended_at: 2710 },
  ]
  const advice = adviseRepel({ alarm: alarms[0], alarms, commands })
  assert.ok(advice?.habituation)
  assert.equal(advice.habituation.returnCount, 2)
  assert.equal(advice.habituation.lastMode, 'acoustic')
  assert.equal(advice.habituation.nextMode, 'infrared')
  assert.equal(advice.recommendGentle, false)
})

test('forecastBirdRisk combines hour and precipitation weather codes', () => {
  assert.equal(forecastBirdRisk(7, 0).level, 'high')
  assert.equal(forecastBirdRisk(16, 1).level, 'high')
  assert.equal(forecastBirdRisk(16, 61).level, 'low')
  assert.equal(forecastBirdRisk(22, 0).level, 'low')
  assert.equal(forecastBirdRisk(12, 2).level, 'mid')
})

test('orchardAdvisor adapts strategy across dormant, harvest+rain, and windy weather', () => {
  assert.equal(classifyClimateZone(32.06, '南京市'), 'yangtze')
  assert.equal(classifyClimateZone(23.13, '广州市'), 'south')
  assert.equal(inferGrowthStage('grape', 'yangtze', 12), 'dormant')
  assert.equal(inferGrowthStage('citrus', 'yangtze', 12), 'harvest')
  assert.equal(sortedFruitsForZone('south')[0].recommended, true)

  // 1) 休眠期：生态休防 + 若自动巡逻开着给出关闭巡逻快捷按钮
  const dormant = evaluateOrchardStrategy({
    profile: { fruit: 'grape', stage_mode: 'manual', stage: 'dormant', location_name: '南京市', latitude: 32.06, longitude: 118.79 },
    weather: { temperature: 1, code: 2, humidity: 65, windSpeed: 10 },
    hour: 9,
    month: 12,
    patrolEnabled: true,
  })
  assert.equal(dormant.guardLevel, 'eco_rest')
  assert.ok(dormant.quickActions.some(a => a.kind === 'patrol' && a.patrolPatch.enabled === 0))
  assert.ok(dormant.farmingTips.some(t => t.includes('防冻')))

  // 2) 成熟采收期 + 晴暖晨昏 + 明日有雨 + 大风：高危戒备 + 抢收防灰霉 + 抗风阈值建议 + 晨昏双模巡逻
  const harvestWindy = evaluateOrchardStrategy({
    profile: { fruit: 'grape', stage_mode: 'manual', stage: 'harvest', location_name: '南京市', latitude: 32.06, longitude: 118.79 },
    weather: {
      temperature: 28,
      code: 0,
      humidity: 70,
      windSpeed: 34,
      daily: [
        { date: '2026-08-10', code: 0, tempMax: 31, tempMin: 22, rainProb: 15, rainSum: 0 },
        { date: '2026-08-11', code: 61, tempMax: 27, tempMin: 21, rainProb: 80, rainSum: 14 },
        { date: '2026-08-12', code: 2, tempMax: 29, tempMin: 21, rainProb: 20, rainSum: 0 },
      ],
    },
    hour: 7,
    month: 8,
    currentThreshold: 0.35,
    patrolEnabled: false,
  })
  assert.equal(harvestWindy.guardLevel, 'critical')
  assert.ok(harvestWindy.farmingTips.some(t => t.includes('灰霉') || t.includes('抢收')))
  assert.ok(harvestWindy.quickActions.some(a => a.kind === 'threshold' && a.threshold === 0.45))
  assert.ok(harvestWindy.quickActions.some(a => a.kind === 'patrol' && a.patrolPatch.enabled === 1))
  assert.equal(harvestWindy.next3Days.length, 3)

  // 3) 驱离顾问结合休眠期自动推荐温和/忽略，结合成熟期高危鸟种给出果损提示
  const alarm = { id: 'A9', species: '白喉红臀鹎', at: 5000, status: 'new' }
  const dormantRepel = adviseRepel({
    alarm,
    alarms: [alarm],
    orchard: { fruitName: '葡萄', stage: 'dormant', stageLabel: '休眠/采后期', isKeyBird: true },
  })
  assert.equal(dormantRepel?.recommendGentle, true)
  assert.ok(dormantRepel?.orchardNote?.includes('无挂果'))

  const harvestRepel = adviseRepel({
    alarm,
    alarms: [alarm],
    orchard: { fruitName: '葡萄', stage: 'harvest', stageLabel: '成熟采收期', isKeyBird: true },
  })
  assert.equal(harvestRepel?.recommendGentle, false)
  assert.ok(harvestRepel?.orchardNote?.includes('次生霉变'))
})

test('floatingSnap clamps drag inside safe bounds, snaps to nearer edge, and restores on resize', () => {
  const bounds = { containerWidth: 412, containerHeight: 915, fabWidth: 62, fabHeight: 32, edgeGap: 8, topSafe: 68, bottomSafe: 72 }

  // 1) 拖拽约束：不越出顶部天气/状态栏和底部导航安全区
  assert.deepEqual(clampFabDrag(-50, 10, bounds), { left: 4, top: 68 })
  assert.deepEqual(clampFabDrag(500, 999, bounds), { left: 346, top: 811 })

  // 2) 松手自动吸边：偏左吸附左边缘，偏右吸附右边缘
  const leftSnap = snapFabToEdge(120, 300, bounds)
  assert.equal(leftSnap.side, 'left')
  assert.equal(leftSnap.left, 8)
  assert.equal(leftSnap.top, 300)

  const rightSnap = snapFabToEdge(210, 420, bounds)
  assert.equal(rightSnap.side, 'right')
  assert.equal(rightSnap.left, 412 - 62 - 8)
  assert.equal(rightSnap.top, 420)

  // 3) 尺寸变化后按保存的侧边与相对高度比例恢复位置
  const ratio = computeTopRatio(300, bounds)
  const resized = { ...bounds, containerWidth: 390, containerHeight: 800 }
  const restored = resolveFabFromSaved('left', ratio, resized)
  assert.equal(restored.side, 'left')
  assert.equal(restored.left, 8)
  assert.ok(restored.top >= 68 && restored.top <= 800 - 32 - 72)
})
