<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useOrchard } from '../store'
import { useHost } from './host/hostContext'
import { effectiveOrchardProfile, orchardState } from '../data/orchardContext'
import { resolveOrchardMeta } from '../utils/orchardAdvisor'
import type { Me } from '../types'
import { THEMES, normalizeTheme } from '../theme'
import { alertRemindEnabled, setAlertRemind } from '../utils/alertNotify'
import ChangePassword from './ChangePassword.vue'

const emit = defineEmits<{ nav: [page: 'themes' | 'analytics' | 'guide'] }>()
const store = useOrchard()
const host = useHost()
const me = ref<Me | null>(null)
const error = ref('')
const uploading = ref(false), percent = ref(0)
const renameSheet = ref(false), renameValue = ref('')
const usernameSheet = ref(false), usernameValue = ref('')
const usernameError = ref('')
const changeSheet = ref(false)
const currentTheme = computed(() => normalizeTheme(me.value?.theme || host.theme))
const isSignal = computed(() => currentTheme.value === 'signal')
const remindOn = ref(alertRemindEnabled())

const orchardSummary = computed(() => {
  const p = effectiveOrchardProfile()
  const meta = resolveOrchardMeta(p)
  const loc = orchardState.place?.name || p.location_name || '未定位'
  return `${loc} · ${meta.fruit.name} · ${meta.stageLabel}`
})

function onRemindChange(e: unknown) {
  const on = Boolean((e as { detail: { value: boolean } }).detail.value)
  setAlertRemind(on)
  remindOn.value = on
  notify(on ? '新告警提醒已开启' : '新告警提醒已关闭')
}
const themeMeta = computed(() => THEMES.find(t => t.id === currentTheme.value))
const avatarSrc = computed(() => me.value?.avatar ? store.server + me.value.avatar + '?ticket=' + encodeURIComponent(store.state?.media_ticket || '') : '')
const avatarChar = computed(() => (me.value?.display_name || me.value?.username || '禾').slice(0, 1))
const isAdmin = computed(() => me.value?.is_device_admin ?? host.s?.is_device_admin ?? false)
const curThresholdText = computed(() => (host.s?.settings.confidence ?? me.value?.confidence ?? 0.35).toFixed(2))
const notify = (m: string) => uni.showToast({ title: m, icon: 'none', duration: 3000 })

async function load() {
  error.value = ''
  try { me.value = await store.request<Me>('/me') } catch (e) { error.value = (e as Error).message }
}
onMounted(load)
defineExpose({ load })

function pickAvatar() {
  // #ifdef H5
  const input = document.createElement('input')
  input.type = 'file'; input.accept = 'image/jpeg,image/png,image/webp'
  input.style.display = 'none'
  input.onchange = () => {
    const file = input.files?.[0]
    input.remove()
    if (!file) return
    if (file.size > 2 * 1024 * 1024) { notify('头像不能超过 2 MB'); return }
    uploading.value = true; percent.value = 0
    const xhr = new XMLHttpRequest()
    xhr.open('POST', store.server + '/api/avatar')
    xhr.timeout = 30000
    xhr.setRequestHeader('Authorization', 'Bearer ' + store.token)
    xhr.setRequestHeader('Content-Type', 'application/octet-stream')
    xhr.upload.onprogress = e => { if (e.lengthComputable) percent.value = Math.round(e.loaded / e.total * 100) }
    xhr.onload = () => {
      uploading.value = false
      try {
        const result = JSON.parse(xhr.responseText)
        if (xhr.status !== 200) throw new Error(result.detail)
        notify('头像已更新')
        void load()
      } catch (err) { notify((err as Error).message || '上传失败') }
    }
    xhr.onerror = xhr.ontimeout = () => { uploading.value = false; notify('上传中断，请重试') }
    xhr.send(file)
  }
  document.body.appendChild(input)
  input.click()
  // #endif
}

function previewAvatar() {
  if (avatarSrc.value) uni.previewImage({ urls: [avatarSrc.value], current: avatarSrc.value })
  else pickAvatar()
}
function openUsername() {
  usernameValue.value = me.value?.username || ''
  usernameError.value = ''
  usernameSheet.value = true
}
async function saveUsername() {
  const name = usernameValue.value.trim()
  if (!/^[A-Za-z0-9_\u4e00-\u9fff]{2,20}$/.test(name)) {
    usernameError.value = '用户名须为 2–20 个汉字、字母、数字或下划线'
    return
  }
  try {
    await store.mutate('/me/username', 'PUT', { username: name })
    usernameSheet.value = false
    notify('用户名已更新，可用于登录')
    await load()
  } catch (e) { usernameError.value = (e as Error).message }
}

function openRename() {
  renameValue.value = me.value?.display_name || ''
  renameSheet.value = true
}
async function saveRename() {
  const name = renameValue.value.trim()
  if (!name) { notify('昵称不能为空'); return }
  try {
    await store.mutate('/me', 'PUT', { display_name: name })
    renameSheet.value = false
    notify('昵称已更新')
    void load()
  } catch (e) { notify((e as Error).message) }
}

async function logout() {
  try { await store.logout() } catch { /* 本地会话照常清除 */ }
}

function onPasswordChanged() {
  changeSheet.value = false
}
</script>

<template>
  <!-- ==================== 青禾现代生态风布局 ==================== -->
  <template v-if="isSignal">
    <!-- 卡片 1：账号名片 + 本园档案直达 -->
    <view class="me-card me-card--feat">
      <view class="me-top">
        <view class="me-av" @click="previewAvatar">
          <image v-if="avatarSrc" :src="avatarSrc" mode="aspectFill" />
          <text v-else class="me-av__ch">{{ avatarChar }}</text>
        </view>
        <view class="me-info">
          <view class="me-name-row">
            <text class="me-name">{{ me?.display_name || me?.username || '…' }}</text>
            <text class="me-role">{{ isAdmin ? '设备管理员' : '普通账号' }}</text>
          </view>
          <text class="me-sub mono">@{{ me?.username || 'orchard' }} · {{ me?.email || '未绑定邮箱' }}</text>
        </view>
        <text class="me-avbtn" @click="pickAvatar">{{ uploading ? `${percent}%` : '换头像 ›' }}</text>
      </view>
      <view v-if="uploading" class="me-prog">
        <view class="bar"><view :style="{ width: percent + '%' }" /></view>
      </view>
      <text v-if="error" class="me-err">{{ error }}</text>
      <view class="me-orch" @click="host.openOrchardProfile()">
        <text class="me-orch__t">🌱 本园档案：<text class="b">{{ orchardSummary }}</text></text>
        <text class="me-orch__go">配置 ›</text>
      </view>
    </view>

    <!-- 2×2 核心工具宫格 -->
    <view class="me-grid">
      <view class="me-tile" @click="emit('nav', 'analytics')">
        <text class="me-tile__ico">📊</text>
        <text class="me-tile__t">数据分析</text>
        <text class="me-tile__s">趋势 · 驱离对照 · 阈值</text>
      </view>
      <view class="me-tile" @click="emit('nav', 'guide')">
        <text class="me-tile__ico">🐦</text>
        <text class="me-tile__t">鸟类知识库</text>
        <text class="me-tile__s">13 种果园鸟类档案</text>
      </view>
      <view class="me-tile" @click="emit('nav', 'themes')">
        <text class="me-tile__ico">🎨</text>
        <text class="me-tile__t">界面风格</text>
        <text class="me-tile__s">{{ themeMeta?.label || '青禾生态仪器' }}</text>
      </view>
      <view class="me-tile" @click="host.settings()">
        <text class="me-tile__ico">⚙</text>
        <text class="me-tile__t">检测与阈值</text>
        <text class="me-tile__s mono">当前置信度 {{ curThresholdText }}</text>
      </view>
    </view>

    <!-- 偏好与账号安全白卡 -->
    <view class="me-card">
      <view class="me-row">
        <view class="me-row__l">
          <text class="me-row__t">新告警声音与横幅提醒</text>
          <text class="me-row__s">提示音 + 桌面通知 + 标题闪烁</text>
        </view>
        <switch :checked="remindOn" color="#1b4332" @change="onRemindChange" />
      </view>
      <view class="me-row clickable" @click="openRename">
        <text class="me-row__t">修改显示昵称</text>
        <text class="me-row__v">{{ me?.display_name || '未设置' }} ›</text>
      </view>
      <view class="me-row clickable" @click="openUsername">
        <text class="me-row__t">修改登录用户名</text>
        <text class="me-row__v mono">{{ me?.username || '—' }} ›</text>
      </view>
      <view class="me-row clickable" @click="changeSheet = true">
        <text class="me-row__t">修改登录密码</text>
        <text class="me-row__v">安全验证 ›</text>
      </view>
      <view class="me-row danger clickable" @click="logout">
        <text class="me-row__danger">退出当前登录</text>
      </view>
    </view>

    <text class="me-foot">青禾果园守护 · 数据来自本机果园服务</text>
  </template>

  <!-- ==================== 1-bit 经典主题保留原布局 ==================== -->
  <template v-else>
    <view class="qh-header">
      <view class="qh-header__brand">
        <text class="qh-page-title">我的</text>
        <text class="qh-page-subtitle">账号 · 主题 · 观测报表</text>
      </view>
    </view>

    <view class="qh-window">
      <view class="qh-tbar"><view class="qh-tbar__box">×</view><text class="qh-tbar__t">果园守护人</text></view>
      <view class="qh-window__bd">
        <view class="qh-me-card">
          <view class="qh-me-avatar" @click="previewAvatar">
            <image v-if="avatarSrc" :src="avatarSrc" mode="aspectFill" />
            <text v-else style="font-size:10px;color:var(--ink-400)">无头像</text>
            <view class="qh-me-cam">
              <svg width="12" height="12" viewBox="0 0 16 16" fill="none"><circle cx="7" cy="7" r="4" stroke="currentColor" stroke-width="1.6"/><path d="m10 10 4 4" stroke="currentColor" stroke-width="1.6"/></svg>
            </view>
          </view>
          <view style="flex:1;min-width:0">
            <view class="qh-me-name">
              <text>{{ me?.display_name || me?.username || '…' }}</text>
              <text v-if="me?.username" class="qh-mvp">{{ me.username }}</text>
            </view>
            <text class="qh-me-mail">{{ me?.email || '未绑定邮箱' }}</text>
            <text class="qh-page-subtitle" style="font-size:10px;display:block;margin-top:2px">点头像可放大查看 · 昵称仅在本应用内显示</text>
          </view>
        </view>
        <view class="qh-me-actions">
          <button class="qh-btn qh-btn--secondary" style="flex:1" :disabled="uploading" @click="pickAvatar">
            <svg width="13" height="13" viewBox="0 0 16 16"><rect x="1" y="2" width="14" height="12" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M3 12l4-5 3 3 2-2 3 4z" fill="currentColor"/><circle cx="11" cy="6" r="1.5" fill="currentColor"/></svg>本地图片
          </button>
          <button class="qh-btn qh-btn--secondary" style="flex:1" @click="openUsername">设置用户名</button>
          <button class="qh-btn qh-btn--secondary" style="flex:1" @click="openRename">
            <svg width="13" height="13" viewBox="0 0 16 16"><path d="M2 12l1-3 7-7 2 2-7 7-3 1z" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M9 3l2 2" stroke="currentColor" stroke-width="1.6"/></svg>改名
          </button>
        </view>
        <view v-if="uploading" class="qh-upload" style="margin-top:8px">
          <view class="qh-upload__top"><text class="qh-upload__label">{{ percent === 100 ? '处理中…' : '正在上传头像' }}</text><text class="qh-upload__pct">{{ percent }}%</text></view>
          <view class="qh-progress"><view class="qh-progress__bar" :style="{ width: percent + '%' }" /></view>
        </view>
        <text v-if="error" class="qh-note" style="display:block;text-align:left;margin-top:6px">{{ error }}</text>
      </view>
    </view>

    <view class="qh-window" style="cursor:pointer" @click="emit('nav', 'themes')">
      <view class="qh-tbar"><text class="qh-tbar__t">主题 · THEME</text></view>
      <view class="qh-window__bd">
        <view class="qh-me-row">
          <view style="flex:1;min-width:0">
            <view class="qh-alarmcard__title">{{ themeMeta?.label || '果园守护 1.0' }} <text class="qh-mvp">使用中</text></view>
            <text class="qh-page-subtitle" style="font-size:10px;display:block;margin-top:3px">共 2 套风格，大图预览一键切换，数据不受影响</text>
          </view>
          <text class="qh-chevron">›</text>
        </view>
      </view>
    </view>

    <view class="qh-window" style="cursor:pointer" @click="emit('nav', 'guide')">
      <view class="qh-tbar"><text class="qh-tbar__t">鸟类知识库</text></view>
      <view class="qh-window__bd">
        <view class="qh-me-row">
          <view style="flex:1;min-width:0">
            <view class="qh-alarmcard__title">鸟类知识库</view>
            <text class="qh-page-subtitle" style="font-size:10px;display:block;margin-top:3px">13 种园内鸟种 · 科普档案 + 本园记录 · 可搜索</text>
          </view>
          <text class="qh-chevron">›</text>
        </view>
      </view>
    </view>

    <view class="qh-window" style="cursor:pointer" @click="emit('nav', 'analytics')">
      <view class="qh-tbar"><text class="qh-tbar__t">数据分析</text></view>
      <view class="qh-window__bd">
        <view class="qh-me-row">
          <view style="flex:1;min-width:0">
            <view class="qh-alarmcard__title">果园数据分析</view>
            <text class="qh-page-subtitle" style="font-size:10px;display:block;margin-top:3px">趋势 · 鸟种 · 时段 · 处理构成 · 驱离执行</text>
          </view>
          <svg class="qh-spark" width="72" height="26" viewBox="0 0 72 26"><polyline points="2,20 13,14 24,17 35,8 46,12 57,4 70,10" fill="none" stroke="currentColor" stroke-width="2"/><rect x="0" y="24" width="72" height="2" fill="currentColor"/></svg>
          <text class="qh-chevron">›</text>
        </view>
      </view>
    </view>

    <view class="qh-window">
      <view class="qh-tbar"><text class="qh-tbar__t">提醒 · ALERTS</text></view>
      <view class="qh-window__bd">
        <view class="qh-me-row">
          <view style="flex:1;min-width:0">
            <view class="qh-alarmcard__title">新告警提醒</view>
            <text class="qh-page-subtitle" style="font-size:10px;display:block;margin-top:3px">提示音 + 桌面通知 + 标题闪烁 · 桌面通知需浏览器授权</text>
          </view>
          <switch :checked="remindOn" color="#111111" @change="onRemindChange" />
        </view>
      </view>
    </view>

    <view class="qh-window">
      <view class="qh-tbar"><text class="qh-tbar__t">账号安全</text></view>
      <view class="qh-window__bd">
        <view class="qh-me-row" style="cursor:pointer" @click="changeSheet = true">
          <view style="flex:1">
            <view class="qh-alarmcard__title">修改密码</view>
            <text class="qh-page-subtitle" style="font-size:10px;display:block;margin-top:2px">修改后需用新密码重新登录</text>
          </view>
          <text class="qh-chevron">›</text>
        </view>
      </view>
    </view>

    <button class="qh-btn qh-btn--primary" @click="logout">退出登录</button>
    <text class="qh-svcinfo">System 1.0 · 青禾果园守护 · 数据来自果园服务</text>
  </template>

  <!-- 用户名抽屉 -->
  <view v-if="usernameSheet" class="qh-mask qh-mask--bottom is-open" @click.self="usernameSheet = false">
    <view class="qh-sheet">
      <view class="qh-sheet__grab"/>
      <view class="qh-sheet__titlerow"><text class="qh-sheet__title">设置登录用户名</text><button class="qh-iconbtn--sm" aria-label="关闭用户名设置" @click="usernameSheet = false">×</button></view>
      <text class="qh-page-subtitle">2–20 个汉字、字母、数字或下划线；邮箱仍可登录和找回密码</text>
      <view class="qh-input"><input v-model="usernameValue" type="text" placeholder="输入新的用户名" maxlength="20" @input="usernameError = ''" /></view>
      <text v-if="usernameError" class="qh-note" style="color:var(--danger-fg)">{{ usernameError }}</text>
      <button class="qh-btn qh-btn--primary" @click="saveUsername">保存用户名</button>
    </view>
  </view>

  <!-- 改名抽屉 -->
  <view v-if="renameSheet" class="qh-mask qh-mask--bottom is-open" @click.self="renameSheet = false">
    <view class="qh-sheet">
      <view class="qh-sheet__grab"/>
      <view class="qh-sheet__titlerow">
        <text class="qh-sheet__title">修改昵称</text>
        <view class="qh-iconbtn--sm" @click="renameSheet = false"><svg width="12" height="12" viewBox="0 0 12 12" fill="none"><path d="M2 2l8 8M10 2l-8 8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg></view>
      </view>
      <view class="qh-input"><input v-model="renameValue" type="text" placeholder="输入新的昵称" maxlength="32" /></view>
      <button class="qh-btn qh-btn--primary" @click="saveRename">保存</button>
    </view>
  </view>

  <!-- 修改密码抽屉 -->
  <ChangePassword v-if="changeSheet" @done="onPasswordChanged" @close="changeSheet = false" />
</template>

<style scoped>
.me-card {
  background: #ffffff;
  border: 1.5px solid #c9d8ce;
  border-radius: 12px;
  box-shadow: 0 2px 8px rgba(19, 49, 36, 0.05);
  overflow: hidden;
}
.me-card--feat { border: 2px solid #1b4332; }
.me-top { padding: 14px 12px; display: flex; align-items: center; gap: 12px; }
.me-av {
  width: 50px; height: 50px; border-radius: 13px;
  background: #1b4332; color: #c8e858;
  display: flex; align-items: center; justify-content: center;
  overflow: hidden; flex-shrink: 0; cursor: pointer;
}
.me-av image { width: 100%; height: 100%; }
.me-av__ch { font-size: 20px; font-weight: 900; }
.me-info { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
.me-name-row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.me-name { font-size: 15px; font-weight: 900; color: #133124; }
.me-role { font-size: 9.5px; font-weight: 900; padding: 2px 6px; border-radius: 4px; background: #e9f5ec; color: #1b4332; border: 1px solid #b5d6c0; }
.me-sub { font-size: 10px; color: #7c9287; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.me-avbtn { flex-shrink: 0; font-size: 11px; font-weight: 800; color: #265943; cursor: pointer; }
.me-prog { padding: 0 12px 10px; }
.me-prog .bar { height: 5px; border-radius: 99px; background: #e2ece5; overflow: hidden; }
.me-prog .bar > view { height: 100%; background: #1b4332; }
.me-err { display: block; padding: 0 12px 8px; font-size: 10.5px; color: #c93135; }
.me-orch {
  padding: 9px 12px;
  border-top: 1px solid #e6eee8;
  background: #f8fbf8;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  cursor: pointer;
}
.me-orch__t { font-size: 11px; color: #4a6357; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.me-orch__t .b { font-weight: 900; color: #133124; }
.me-orch__go { flex-shrink: 0; font-size: 11px; font-weight: 800; color: #265943; }

.me-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 9px; }
.me-tile {
  background: #ffffff;
  border: 1.5px solid #c9d8ce;
  border-radius: 12px;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  box-shadow: 0 2px 8px rgba(19, 49, 36, 0.04);
  cursor: pointer;
}
.me-tile__ico {
  width: 32px; height: 32px; border-radius: 8px;
  background: #e9f5ec;
  display: flex; align-items: center; justify-content: center;
  font-size: 15px; margin-bottom: 2px;
}
.me-tile__t { font-size: 12.5px; font-weight: 900; color: #133124; }
.me-tile__s { font-size: 10px; color: #6f877b; }

.me-row {
  padding: 11px 12px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  border-bottom: 1px solid #eaf1ec;
}
.me-row:last-child { border-bottom: none; }
.me-row.clickable { cursor: pointer; }
.me-row__l { display: flex; flex-direction: column; gap: 2px; }
.me-row__t { font-size: 12.5px; font-weight: 800; color: #162920; }
.me-row__s { font-size: 10px; color: #7c9287; }
.me-row__v { font-size: 11px; font-weight: 700; color: #6f877b; }
.me-row.danger { justify-content: center; }
.me-row__danger { font-size: 12.5px; font-weight: 900; color: #c93135; }
.me-foot { display: block; text-align: center; font-size: 9.5px; color: #7c9287; padding: 2px 0 8px; }
</style>
