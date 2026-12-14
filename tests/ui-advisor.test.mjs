import test from 'node:test'
import assert from 'node:assert/strict'
import { groupAlarms } from '../mobile/src/utils/alarmGroups.ts'
import { adviseRepel, forecastBirdRisk } from '../mobile/src/utils/repelAdvisor.ts'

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
