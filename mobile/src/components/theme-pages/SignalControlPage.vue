<script setup lang="ts">
// 青禾现代生态风 · 生态驱离控制（功能 100% 保持不变）：
// 双设备状态 + 驱离方式 + 时长 + 主按钮收整为 1 张干爽主控卡；下方复用 ControlStrategy。
import { useHost } from '../host/hostContext'
import type { RepelMode } from '../host/hostContext'
import ControlStrategy from '../host/ControlStrategy.vue'

const host = useHost()
const modes = [
  { id: 'acoustic', n: '声波温和', en: 'ACOUSTIC' },
  { id: 'infrared', n: '红外脉冲', en: 'INFRARED' },
  { id: 'both', n: '声光双模', en: 'DUAL-MODE' },
] as const
const durs = [
  { v: 3, label: '快速惊离' },
  { v: 5, label: '标准推荐' },
  { v: 8, label: '集群加强' },
] as const
</script>

<template>
  <view class="rc-head">
    <view>
      <text class="rc-ttl">生态驱离控制</text>
      <text class="rc-sub">非接触声光驱离 · 人工确认或按策略触发</text>
    </view>
    <text class="rc-pill" :class="{ off: host.offline }">{{ host.offline ? '模拟离线' : '在线待命' }}</text>
  </view>

  <!-- 合并主控卡：双设备在线条 + 模式 + 时长 + 启动按钮 -->
  <view class="rc-card">
    <view class="rc-devs">
      <view class="rc-dev">
        <view><text class="nm">声学驱鸟器 01</text><text class="en mono">ACOUSTIC · 东区</text></view>
        <text class="lamp" :class="{ off: host.offline }">● {{ host.offline ? '离线' : '在线' }}</text>
      </view>
      <view class="rc-dev">
        <view><text class="nm">红外驱鸟器 02</text><text class="en mono">INFRARED · 东区</text></view>
        <text class="lamp" :class="{ off: host.offline }">● {{ host.offline ? '离线' : '在线' }}</text>
      </view>
    </view>

    <view class="rc-bd">
      <view class="rc-lbl"><text class="b">驱离方式</text><text class="s">红外与声学可双模联动</text></view>
      <view class="rc-seg3">
        <view v-for="m in modes" :key="m.id" class="rc-opt" :class="{ on: host.mode === m.id }" @click="host.mode = (m.id as RepelMode)">
          <text class="n">{{ m.n }}</text>
          <text class="en mono">{{ m.en }}</text>
        </view>
      </view>

      <view class="rc-lbl"><text class="b">单次时长</text><text class="s">定时结束自动停止</text></view>
      <view class="rc-seg3">
        <view v-for="d in durs" :key="d.v" class="rc-opt rc-dur" :class="{ on: host.duration === d.v }" @click="host.duration = d.v">
          <text class="v mono">{{ d.v }} 秒</text>
          <text class="l">{{ d.label }}</text>
        </view>
      </view>

      <button
        class="rc-cta"
        :class="{ run: !!host.store.active }"
        :disabled="host.store.busy || host.offline || !!host.store.active"
        @click="host.modal = 'mConfirm'"
      >
        <text class="t">▲ 启动生态声光驱离</text>
        <text class="s mono">{{ host.offline ? '设备离线 · 无法下发' : host.store.active ? '声光驱离执行中 · 剩余 ' + Math.max(0, host.remaining) + 's' : '关联 ' + (host.selectedAlarm || '手动操作') + ' · 人工确认后执行' }}</text>
      </button>
    </view>
  </view>

  <view class="rc-sec"><text class="b">自动哨兵与定时巡逻</text><text class="s">条件满足时自动执行</text></view>
  <view class="rc-strat"><ControlStrategy :show-params="false" /></view>
</template>

<style scoped>
.rc-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; padding: 2px 2px 4px; }
.rc-head > view { display: flex; flex-direction: column; gap: 2px; }
.rc-ttl { font-size: 16px; font-weight: 900; color: #133124; }
.rc-sub { font-size: 10.5px; color: #6f877b; }
.rc-pill { font-size: 10px; font-weight: 900; padding: 3px 9px; border-radius: 99px; background: #e9f5ec; color: #1b4332; border: 1px solid #b7d7c2; }
.rc-pill.off { background: #fef2f2; color: #c93135; border-color: #f3b5b7; }

.rc-card {
  background: #ffffff;
  border: 2px solid #1b4332;
  border-radius: 12px;
  box-shadow: 0 4px 12px rgba(19, 49, 36, 0.07);
  overflow: hidden;
}
.rc-devs { display: grid; grid-template-columns: 1fr 1fr; border-bottom: 1px solid #e6eee8; background: #f8fbf8; }
.rc-dev { padding: 10px 11px; display: flex; align-items: center; justify-content: space-between; gap: 4px; border-right: 1px solid #e6eee8; }
.rc-dev:last-child { border-right: none; }
.rc-dev > view { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
.rc-dev .nm { font-size: 11.5px; font-weight: 900; color: #133124; }
.rc-dev .en { font-size: 8.5px; color: #7c9287; }
.rc-dev .lamp { font-size: 9.5px; font-weight: 900; color: #15803d; background: #dcfce7; padding: 2px 6px; border-radius: 99px; flex-shrink: 0; }
.rc-dev .lamp.off { color: #c93135; background: #fee2e2; }

.rc-bd { padding: 12px; display: flex; flex-direction: column; gap: 10px; }
.rc-lbl { display: flex; justify-content: space-between; align-items: center; }
.rc-lbl .b { font-size: 11.5px; font-weight: 900; color: #355043; }
.rc-lbl .s { font-size: 10px; color: #7c9287; }

.rc-seg3 { display: grid; grid-template-columns: repeat(3, 1fr); gap: 7px; }
.rc-opt {
  padding: 9px 6px;
  border-radius: 9px;
  border: 1.5px solid #c9d8ce;
  background: #f8fbf8;
  text-align: center;
  display: flex;
  flex-direction: column;
  gap: 2px;
  cursor: pointer;
}
.rc-opt .n { font-size: 11.5px; font-weight: 900; color: #133124; }
.rc-opt .en { font-size: 8.5px; color: #7c9287; }
.rc-opt.on { background: #1b4332; border-color: #1b4332; }
.rc-opt.on .n { color: #c8e858; }
.rc-opt.on .en { color: #b7d2c4; }

.rc-dur .v { font-size: 14px; font-weight: 900; color: #133124; }
.rc-dur .l { font-size: 9.5px; color: #6f877b; }
.rc-dur.on { background: #edf8c9; border-color: #1b4332; }
.rc-dur.on .v, .rc-dur.on .l { color: #133124; }

.rc-cta {
  width: 100%;
  min-height: 46px;
  padding: 6px 10px;
  border: none;
  border-radius: 10px;
  background: #1b4332;
  color: #c8e858;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  line-height: 1.25;
  cursor: pointer;
}
.rc-cta:disabled { opacity: 0.45; cursor: default; }
.rc-cta .t { font-size: 13px; font-weight: 900; letter-spacing: 0.8px; color: #c8e858; }
.rc-cta .s { font-size: 9.5px; color: #b7d2c4; }

.rc-sec { display: flex; justify-content: space-between; align-items: center; padding: 6px 2px 0; }
.rc-sec .b { font-size: 12px; font-weight: 900; color: #133124; }
.rc-sec .s { font-size: 10px; color: #7c9287; }
/* ControlStrategy 内部带 14px 外边距，此处收齐与主控卡同宽 */
.rc-strat :deep(.cs-card) { margin: 0 0 10px; }
</style>
