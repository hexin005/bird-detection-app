<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { state } from '../lib/data.js'
import cameraImage from '../assets/devices/camera.png'
import acousticImage from '../assets/devices/acoustic.png'
import infraredImage from '../assets/devices/infrared.png'

const props = defineProps({ acoustic: String, infrared: String })
const emit = defineEmits(['locate'])
const viewer = ref(null)
const inspected = ref(null)
function releaseInspection() {
  if (inspected.value) URL.revokeObjectURL(inspected.value.url)
  inspected.value = null
}
async function inspectImage() {
  const image = displayed.value
  if (!image || viewer.value?.open) return
  inspected.value = {
    url: URL.createObjectURL(image.blob),
    title: image.kind === 'capture' ? '历史抓拍' : '检测帧',
    source: image.kind === 'capture' ? image.alarm.species : monitor.value?.source,
    details: details.value.join(' · '),
  }
  await nextTick()
  if (viewer.value && state.connected) viewer.value.showModal()
  else releaseInspection()
}
const monitor = computed(() => state.snapshot?.monitor)
const active = computed(() => ['running', 'starting'].includes(state.monitorStatus))
const candidate = computed(() => {
  if (!state.token || !state.connected || !state.mediaTicket) return null
  const frame = monitor.value?.frame
  const alarm = !active.value && state.alarms.find(a => a.snapshot)
  if (alarm) return { path: 'captures/' + encodeURIComponent(alarm.snapshot), kind: 'capture', alarm }
  if (frame?.key) return { path: 'frame/' + encodeURIComponent(frame.key) + '.jpg', kind: 'frame', frame }
  return null
})
const displayed = ref(null)
const failed = ref(false)
let request = null
let destroyed = false
function clearImage() {
  if (displayed.value) URL.revokeObjectURL(displayed.value.url)
  displayed.value = null
}
// Retain one decoded frame while fetching the next. Slow links skip intermediate
// keys instead of building up a backlog, or aborting every frame before it loads.
async function refresh() {
  const target = candidate.value
  if (!target) {
    request?.abort()
    clearImage()
    failed.value = false
    return
  }
  if (displayed.value?.kind !== target.kind) clearImage()
  if (request || displayed.value?.path === target.path) return
  const controller = new AbortController()
  request = controller
  try {
    const url = state.server + '/api/' + target.path + '?ticket=' + encodeURIComponent(state.mediaTicket)
    const res = await fetch(url, { signal: controller.signal })
    if (!res.ok) throw new Error('media unavailable')
    const blob = await res.blob()
    if (!blob.type.startsWith('image/')) throw new Error('invalid image')
    if (!destroyed && !controller.signal.aborted && candidate.value?.kind === target.kind) {
      clearImage()
      displayed.value = { ...target, blob, url: URL.createObjectURL(blob) }
      failed.value = false
    }
  } catch {
    if (!controller.signal.aborted) failed.value = true
  } finally {
    request = null
    if (!destroyed && candidate.value && (candidate.value.path !== target.path || controller.signal.aborted)) refresh()
  }
}
watch(() => candidate.value?.path, refresh, { immediate: true })
const now = ref(Date.now() / 1000)
let offset = 0, timer
watch(() => state.snapshot?.server_time, time => {
  if (Number.isFinite(time)) offset = time - Date.now() / 1000
  now.value = Date.now() / 1000 + offset
}, { immediate: true })
onMounted(() => { timer = setInterval(() => { now.value = Date.now() / 1000 + offset }, 1000) })
watch(() => state.connected, connected => { if (!connected) viewer.value?.close() })
onBeforeUnmount(() => { destroyed = true; clearInterval(timer); request?.abort(); clearImage(); releaseInspection() })
const live = computed(() => displayed.value?.kind === 'frame' && active.value && state.connected &&
  !failed.value && now.value - displayed.value.frame.at <= 5)
const status = computed(() => {
  if (!state.connected) return '连接中断'
  if (failed.value) return '画面加载失败'
  if (displayed.value?.kind === 'capture') return '历史抓拍'
  if (live.value) return '监测中'
  if (displayed.value) return active.value ? '画面未更新' : '最后检测帧'
  return active.value ? '等待检测帧' : '待机'
})
const details = computed(() => {
  const current = displayed.value
  if (current?.kind === 'capture') return [current.alarm.species, new Date(current.alarm.at * 1000).toLocaleTimeString('zh-CN', {hour12:false})]
  if (current?.frame) return ['第 ' + current.frame.frame_id + ' 帧', (current.frame.count ?? current.frame.detections?.length ?? 0) + ' 只鸟']
  return []
})
const devices = computed(() => [
  { id: 'acoustic', name: '声学驱鸟器', image: acousticImage, desc: props.acoustic, working: state.activeCommand && state.activeCommand.mode !== 'infrared' },
  { id: 'infrared', name: '红外驱鸟器', image: infraredImage, desc: props.infrared, working: state.activeCommand && state.activeCommand.mode !== 'acoustic' },
])
function deviceStatus(device) {
  if (!state.connected || !state.snapshot) return '未知'
  if (state.scenario === 'offline') return '离线'
  return device.working ? '执行中' : '在线'
}
function decodeFailed() { clearImage(); failed.value = true }
</script>

<template>
  <section class="device-monitor" aria-label="设备监测">
    <div class="feed-heading"><h3>监测画面</h3><button class="locate-camera" @click="emit('locate','camera')">定位摄像头</button></div>
    <figure class="feed-screen">
      <img v-if="displayed" class="feed-photo" :src="displayed.url" :alt="displayed.kind === 'capture' ? '历史检测抓拍' : '当前录像的检测帧'" @error="decodeFailed" />
      <div v-else class="feed-standby">
        <img :src="cameraImage" alt="" />
        <span>{{ !state.connected ? '等待服务连接' : failed ? '暂时无法显示图像' : active ? '正在等待画面' : '暂无检测画面' }}</span>
      </div>
      <figcaption :class="{ live }">{{ status }}</figcaption>
      <button v-if="displayed" class="expand-image" aria-label="放大当前画面" aria-haspopup="dialog" @click="inspectImage">
        <svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M3 8V3h5m4 0h5v5m0 4v5h-5m-4 0H3v-5"/></svg>
        <span>放大</span>
      </button>
    </figure>
    <div class="feed-meta">
      <span :title="monitor?.source">{{ displayed?.kind === 'capture' ? '最近抓拍' : monitor?.source ? '录像 · ' + monitor.source : '视频源待接入' }}</span>
      <button v-if="failed && candidate" @click="clearImage(); refresh()">重试</button>
      <span v-else>{{ details.join(' · ') }}</span>
    </div>
    <div class="feed-heading equipment-heading"><h3>驱离设备</h3><span>模拟设备</span></div>
    <ul class="equipment-list">
      <li v-for="device in devices" :key="device.name">
        <button class="locate-device" :aria-label="'在果园中定位' + device.name" @click="emit('locate',device.id)">
        <img :src="device.image" alt="" />
        <span><strong>{{ device.name }}</strong><small>{{ deviceStatus(device) === '未知' ? '等待状态同步' : deviceStatus(device) === '离线' ? '设备不可用' : device.desc }}</small></span>
        <span class="equipment-status" :class="{ available: ['在线','执行中'].includes(deviceStatus(device)) }">{{ deviceStatus(device) }}</span>
        <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" aria-hidden="true"><path d="m6 4 4 4-4 4"/></svg>
        </button>
      </li>
    </ul>
    <dialog ref="viewer" class="frame-viewer" aria-labelledby="inspected-frame-title" @close="releaseInspection" @click="($event.target === viewer) && viewer.close()">
      <div v-if="inspected" class="viewer-content">
        <header><div><h3 id="inspected-frame-title">{{ inspected.title }}</h3><small>{{ inspected.source }}</small></div>
          <button autofocus @click="viewer.close()">关闭</button></header>
        <img :src="inspected.url" :alt="inspected.title" />
        <footer>{{ inspected.details }}</footer>
      </div>
    </dialog>
  </section>
</template>

<style scoped>
.device-monitor { padding: 0 14px 12px; color: #ecf1eb; }
.feed-heading, .feed-meta { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; }
.feed-heading h3 { font-size: 14px; margin: 0; font-weight: 650; }
.feed-heading > span, .feed-meta { font-size: 11px; color: #b2c9bf; }
.feed-screen { position: relative; margin: 9px 0 7px; aspect-ratio: 16/9; overflow: hidden; background: #101d1a; border: 1px solid #455c52; border-radius: 5px; }
.feed-photo { width: 100%; height: 100%; object-fit: contain; display: block; }
.feed-screen figcaption { position:absolute; left:7px; top:7px; display:flex; align-items:center; gap:5px; padding:2px 7px; background:rgba(12,25,21,.88); color:#edf2ee; font-size:11px; border-radius:3px; }
.feed-screen figcaption::before, .equipment-status::before { content:''; width:6px; height:6px; background:#9aaba6; border-radius:50%; }
.feed-screen figcaption.live::before, .equipment-status.available::before { background:#a6dba2; }
.feed-standby { height:100%; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:2px; background:radial-gradient(ellipse at 55% 48%,#36483d,#17261f 75%); color:#c1d3c5; font-size:12px; }
.feed-standby img { height:52%; object-fit:contain; }
.feed-meta > span:first-child { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; min-width:0; }
.feed-meta > :last-child { flex-shrink:0; }
.feed-meta button { color:#d5eaa9; border:0; background:none; cursor:pointer; }
.equipment-heading { border-top:1px solid #41594d; margin:14px 0 3px; padding-top:12px; }
.equipment-list { list-style:none; margin:0; padding:0; }
.locate-device { width:100%; display:flex; gap:9px; align-items:center; padding:8px 0; border:0; color:inherit; font:inherit; text-align:left; background:none; cursor:pointer; }
.locate-device:hover { background:rgba(178,211,171,.08); }
.locate-device svg { color:#abc3b7; }
.locate-camera { border:0; padding:5px 0 5px 8px; color:#c0d9bf; font-size:12px; background:transparent; cursor:pointer; }
.expand-image { position:absolute; inset:0; display:flex; justify-content:flex-end; align-items:flex-end; padding:8px; border:0; background:transparent; cursor:zoom-in; color:white; }
.expand-image span,.expand-image svg { box-sizing:content-box; height:16px; background:#13251fe8; padding:4px; line-height:16px; font-size:11px; }
.expand-image svg { border-radius:3px 0 0 3px; }
.expand-image span { padding-left:0; border-radius:0 3px 3px 0; }
.device-monitor button:focus-visible { outline:2px solid #d5ed91; outline-offset:-2px; }
.frame-viewer { width:min(900px,calc(100vw - 32px)); max-height:90dvh; box-sizing:border-box; margin:auto; padding:0; border:1px solid #50695c; border-radius:10px; background:#15231c; color:#f1f4e9; }
.frame-viewer::backdrop { background:rgba(7,16,12,.83); }
.viewer-content header,.viewer-content footer { display:flex; align-items:center; justify-content:space-between; gap:12px; padding:12px 16px; }
.viewer-content h3 { margin:0; font-size:17px; }
.viewer-content small,.viewer-content footer { color:#bbcec2; font-size:12px; overflow-wrap:anywhere; }
.viewer-content button { background:#304337; color:inherit; border:1px solid #556f5f; border-radius:5px; padding:7px 14px; cursor:pointer; }
.viewer-content img { display:block; width:100%; max-height:65dvh; object-fit:contain; background:#0b130e; }
.equipment-list li + li { border-top:1px solid rgba(160,195,176,.16); }
.equipment-list img { width:46px; height:38px; object-fit:contain; border-radius:4px; background:#2b3c32; }
.equipment-list strong,.equipment-list small { display:block; }
.equipment-list strong { font-size:13px; font-weight:600; }
.equipment-list small { font-size:11px; color:#b2c9bf; margin-top:2px; }
.equipment-status { display:flex; align-items:center; gap:5px; margin-left:auto; font-size:11px; white-space:nowrap; }
</style>
