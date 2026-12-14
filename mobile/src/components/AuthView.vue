<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref } from 'vue'
import { useOrchard } from '../store'

const props = defineProps<{ initialMode?: 'login' | 'register' | 'forgot' }>()
const store = useOrchard()
const mode = ref<'login' | 'register' | 'forgot'>(props.initialMode || 'login')
const server = ref(store.server || 'http://192.168.1.10:8008')

/* 登录 / 注册 / 重置三套表单严格独立,互不共享字段,切换标签绝不串值 */
const loginForm = reactive({ account: '', password: '' })
const regForm = reactive({ email: '', code: '', password: '', confirm: '' })
const resetForm = reactive({ email: '', code: '', newPassword: '' })

const passwordFocused = ref(false)
const focusPassword = () => { passwordFocused.value = true }

/* 记住密码(演示级):仅作用于登录表单,绝不写入注册或重置表单 */
const remember = ref(false)
const rememberKey = (srv: string) => 'bird-remember:' + srv.replace(/^https?:\/\//, '')
const b64 = {
  enc: (v: string) => window.btoa(unescape(encodeURIComponent(v))),
  dec: (v: string) => decodeURIComponent(escape(window.atob(v))),
}
try {
  const saved = uni.getStorageSync(rememberKey(server.value)) as { account?: string; password?: string } | ''
  if (saved && saved.account && saved.password) {
    loginForm.account = saved.account
    loginForm.password = b64.dec(saved.password)
    remember.value = true
  }
} catch { /* 本地存储不可用则忽略 */ }

const demoCode = ref(''), sending = ref(false), countdown = ref(0), busy = ref(false)
let timer: ReturnType<typeof setInterval> | null = null
/* 密码小眼睛:每个密码框独立切换明文/密文 */
const eyes = reactive({ login: false, regPwd: false, regConfirm: false, resetPwd: false })
function toggleEye(key: keyof typeof eyes) { eyes[key] = !eyes[key] }

const isValidEmail = (v: string) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v.trim().toLowerCase())
const regEmailOk = computed(() => isValidEmail(regForm.email))
const resetEmailOk = computed(() => isValidEmail(resetForm.email))
const notify = (m: string) => uni.showToast({ title: m, icon: 'none', duration: 3000 })

function switchMode(next: 'login' | 'register' | 'forgot') {
  mode.value = next; passwordFocused.value = false; demoCode.value = ''; stopCountdown()
}

async function run(action: () => Promise<unknown>) {
  if (busy.value) return
  busy.value = true
  try { await action() } catch (e) { notify((e as Error).message) } finally { busy.value = false }
}

function doLogin() {
  void run(async () => {
    const account = loginForm.account.trim()
    const password = loginForm.password
    await store.login(server.value, account, password)
    if (remember.value) {
      uni.setStorageSync(rememberKey(server.value), { account, password: b64.enc(password) })
    } else {
      uni.removeStorageSync(rememberKey(server.value))
    }
    loginForm.password = ''
  })
}

function startCountdown() {
  countdown.value = 60
  stopCountdown()
  timer = setInterval(() => { countdown.value -= 1; if (countdown.value <= 0) stopCountdown() }, 1000)
}
function stopCountdown() { if (timer) { clearInterval(timer); timer = null } }
onBeforeUnmount(stopCountdown)

function sendCode(purpose: 'register' | 'reset') {
  if (sending.value || countdown.value > 0) return
  const rawEmail = purpose === 'register' ? regForm.email : resetForm.email
  if (!isValidEmail(rawEmail)) { notify('请输入正确的邮箱地址'); return }
  void run(async () => {
    sending.value = true
    try {
      const result = await store.request<{ sent: boolean; demo: boolean; demo_code?: string }>('/auth/send-code', 'POST', { email: rawEmail.trim().toLowerCase(), purpose })
      if (result.demo && result.demo_code) { demoCode.value = result.demo_code; notify('演示模式:验证码已显示在横幅') }
      else { demoCode.value = ''; notify('验证码已发送至邮箱') }
      startCountdown()
    } finally { sending.value = false }
  })
}

function doRegister() {
  if (!regEmailOk.value) { notify('请输入正确的邮箱地址'); return }
  if (!/^\d{6}$/.test(regForm.code.trim())) { notify('请输入 6 位验证码'); return }
  if (regForm.password.length < 8) { notify('密码至少 8 位'); return }
  if (regForm.password !== regForm.confirm) { notify('两次输入的密码不一致'); return }
  void run(async () => {
    const email = regForm.email.trim().toLowerCase()
    const password = regForm.password
    await store.request('/auth/register', 'POST', { email, code: regForm.code.trim(), password })
    // 注册即登录:建立会话(resume + 同步),避免拿到 token 却停在注册页
    await store.login(server.value, email, password)
    regForm.password = ''; regForm.confirm = ''; regForm.code = ''
    demoCode.value = ''; stopCountdown()
  })
}

function doReset() {
  if (!resetEmailOk.value) { notify('请输入正确的邮箱地址'); return }
  if (!/^\d{6}$/.test(resetForm.code.trim())) { notify('请输入 6 位验证码'); return }
  if (resetForm.newPassword.length < 8) { notify('新密码至少 8 位'); return }
  void run(async () => {
    await store.mutate('/auth/reset', 'POST', { email: resetForm.email.trim().toLowerCase(), code: resetForm.code.trim(), password: resetForm.newPassword })
    notify('密码已重置，请用新密码登录')
    resetForm.newPassword = ''; resetForm.code = ''
    switchMode('login')
  })
}
</script>

<template>
  <view class="qh-brand">
    <view class="qh-brand__mark">
      <svg width="30" height="34" viewBox="0 0 30 34" fill="none"><path d="M15 32V14" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M15 20C15 12 9 7 2 6c1 8 5.5 13 13 14z" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M15 16c0-7 5.5-11.5 13-12.5-1 8-5.5 12.5-13 12.5z" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>
    </view>
    <text class="qh-brand__title">{{ mode === 'login' ? '登录果园' : mode === 'register' ? '加入果园' : '找回密码' }}</text>
  </view>

  <view class="qh-auth-tabs" v-if="mode !== 'forgot'">
    <text :class="{ on: mode === 'login' }" @click="switchMode('login')">登 录</text>
    <text :class="{ on: mode === 'register' }" @click="switchMode('register')">注 册</text>
  </view>

  <!-- 演示验证码:持续横幅,避免 toast 转瞬即逝 -->
  <view v-if="demoCode" class="qh-auth-banner">演示验证码:{{ demoCode }} · 10 分钟内有效</view>

  <view v-if="mode === 'login'" key="auth-login" class="qh-card">
    <text class="qh-auth-lbl">邮箱 / 用户名</text>
    <view class="qh-input"><input key="login-account" v-model="loginForm.account" type="text" placeholder="邮箱或用户名" confirm-type="next" @confirm="focusPassword" @keyup.enter="focusPassword" @focus="passwordFocused = false" /></view>
    <text class="qh-auth-lbl">密码</text>
    <view class="qh-input"><input key="login-pwd" v-model="loginForm.password" :focus="passwordFocused" :type="eyes.login ? 'text' : 'password'" placeholder="请输入密码" confirm-type="done" @confirm="doLogin" @keyup.enter="doLogin" /><button class="qh-eye" @click="toggleEye('login')"><svg width="16" height="16" viewBox="0 0 18 18" fill="none"><template v-if="eyes.login"><path d="M1.5 9C3.5 5 6 3.4 9 3.4S14.5 5 16.5 9C14.5 13 12 14.6 9 14.6S3.5 13 1.5 9z" stroke="currentColor" stroke-width="1.5"/><circle cx="9" cy="9" r="2.6" fill="currentColor"/></template><template v-else><path d="M1.5 9C3.5 5 6 3.4 9 3.4S14.5 5 16.5 9C14.5 13 12 14.6 9 14.6S3.5 13 1.5 9z" stroke="currentColor" stroke-width="1.5"/><circle cx="9" cy="9" r="2.6" stroke="currentColor" stroke-width="1.5"/><path d="M3 15.5L15.5 2.6" stroke="currentColor" stroke-width="1.5"/></template></svg></button></view>
    <view style="display:flex;justify-content:space-between;align-items:center;margin-top:8px">
      <view class="qh-remember" @click="remember = !remember">
        <view class="qh-remember-box" :class="{ on: remember }"><text v-if="remember">✓</text></view>
        <text class="qh-remember-t">记住密码</text>
      </view>
      <text class="qh-auth-link" @click="switchMode('forgot')">忘记密码?</text>
    </view>
    <button class="qh-btn qh-btn--primary" style="margin-top:10px" :disabled="busy || !loginForm.account || !loginForm.password" @click="doLogin">{{ busy ? '正在连接…' : '登录并进入果园' }}</button>
  </view>

  <view v-else-if="mode === 'register'" key="auth-register" class="qh-card">
    <text class="qh-auth-lbl">邮箱(作为登录账号)</text>
    <view class="qh-input"><input key="reg-email" v-model="regForm.email" type="text" placeholder="you@example.com" /></view>
    <text class="qh-auth-lbl">验证码</text>
    <view class="qh-auth-code">
      <input key="reg-code" v-model="regForm.code" type="text" placeholder="6 位数字" maxlength="6" />
      <text class="send" :class="{ off: countdown > 0 || sending || !regEmailOk }" @click="sendCode('register')">{{ countdown > 0 ? countdown + 's' : '获取验证码' }}</text>
    </view>
    <text class="qh-auth-lbl">设置密码</text>
    <view class="qh-input"><input key="reg-pwd" v-model="regForm.password" :type="eyes.regPwd ? 'text' : 'password'" placeholder="至少 8 位" /><button class="qh-eye" @click="toggleEye('regPwd')"><svg width="16" height="16" viewBox="0 0 18 18" fill="none"><template v-if="eyes.regPwd"><path d="M1.5 9C3.5 5 6 3.4 9 3.4S14.5 5 16.5 9C14.5 13 12 14.6 9 14.6S3.5 13 1.5 9z" stroke="currentColor" stroke-width="1.5"/><circle cx="9" cy="9" r="2.6" fill="currentColor"/></template><template v-else><path d="M1.5 9C3.5 5 6 3.4 9 3.4S14.5 5 16.5 9C14.5 13 12 14.6 9 14.6S3.5 13 1.5 9z" stroke="currentColor" stroke-width="1.5"/><circle cx="9" cy="9" r="2.6" stroke="currentColor" stroke-width="1.5"/><path d="M3 15.5L15.5 2.6" stroke="currentColor" stroke-width="1.5"/></template></svg></button></view>
    <text class="qh-auth-lbl">确认密码</text>
    <view class="qh-input"><input key="reg-confirm" v-model="regForm.confirm" :type="eyes.regConfirm ? 'text' : 'password'" placeholder="再次输入密码" /><button class="qh-eye" @click="toggleEye('regConfirm')"><svg width="16" height="16" viewBox="0 0 18 18" fill="none"><template v-if="eyes.regConfirm"><path d="M1.5 9C3.5 5 6 3.4 9 3.4S14.5 5 16.5 9C14.5 13 12 14.6 9 14.6S3.5 13 1.5 9z" stroke="currentColor" stroke-width="1.5"/><circle cx="9" cy="9" r="2.6" fill="currentColor"/></template><template v-else><path d="M1.5 9C3.5 5 6 3.4 9 3.4S14.5 5 16.5 9C14.5 13 12 14.6 9 14.6S3.5 13 1.5 9z" stroke="currentColor" stroke-width="1.5"/><circle cx="9" cy="9" r="2.6" stroke="currentColor" stroke-width="1.5"/><path d="M3 15.5L15.5 2.6" stroke="currentColor" stroke-width="1.5"/></template></svg></button></view>
    <button class="qh-btn qh-btn--primary" style="margin-top:14px" :disabled="busy" @click="doRegister">注册并登录</button>
  </view>

  <view v-else key="auth-forgot" class="qh-card">
    <text class="qh-auth-lbl">注册邮箱</text>
    <view class="qh-input"><input key="reset-email" v-model="resetForm.email" type="text" placeholder="you@example.com" /></view>
    <text class="qh-auth-lbl">邮箱验证码</text>
    <view class="qh-auth-code">
      <input key="reset-code" v-model="resetForm.code" type="text" placeholder="6 位数字" maxlength="6" />
      <text class="send" :class="{ off: countdown > 0 || sending || !resetEmailOk }" @click="sendCode('reset')">{{ countdown > 0 ? countdown + 's' : '发送验证码' }}</text>
    </view>
    <text class="qh-auth-lbl">新密码</text>
    <view class="qh-input"><input key="reset-pwd" v-model="resetForm.newPassword" :type="eyes.resetPwd ? 'text' : 'password'" placeholder="至少 8 位" /><button class="qh-eye" @click="toggleEye('resetPwd')"><svg width="16" height="16" viewBox="0 0 18 18" fill="none"><template v-if="eyes.resetPwd"><path d="M1.5 9C3.5 5 6 3.4 9 3.4S14.5 5 16.5 9C14.5 13 12 14.6 9 14.6S3.5 13 1.5 9z" stroke="currentColor" stroke-width="1.5"/><circle cx="9" cy="9" r="2.6" fill="currentColor"/></template><template v-else><path d="M1.5 9C3.5 5 6 3.4 9 3.4S14.5 5 16.5 9C14.5 13 12 14.6 9 14.6S3.5 13 1.5 9z" stroke="currentColor" stroke-width="1.5"/><circle cx="9" cy="9" r="2.6" stroke="currentColor" stroke-width="1.5"/><path d="M3 15.5L15.5 2.6" stroke="currentColor" stroke-width="1.5"/></template></svg></button></view>
    <button class="qh-btn qh-btn--primary" style="margin-top:14px" :disabled="busy" @click="doReset">重置密码</button>
    <view style="text-align:center;margin-top:12px"><text class="qh-auth-link" @click="switchMode('login')">返回登录</text></view>
  </view>

  <view class="qh-card" v-if="mode === 'login'">
    <view style="display:flex;justify-content:space-between;align-items:center">
      <text class="qh-formlabel">服务地址(局域网)</text>
      <text class="qh-svcinfo" style="margin:0">{{ server.replace(/^https?:\/\//, '') }}</text>
    </view>
    <view class="qh-input" style="margin-top:8px;min-height:38px"><input v-model="server" type="text" placeholder="http://192.168.1.10:8008" /></view>
  </view>

  <text class="qh-auth-foot" style="display:block">没有账号?切换到「注册」,邮箱 + 验证码即可加入 · 密码 PBKDF2 加盐存储</text>
</template>
<style scoped>
.qh-remember{display:flex;align-items:center;gap:7px;cursor:pointer}
.qh-remember-box{width:16px;height:16px;border:2px solid var(--ink-900);background:var(--surface-card);display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:900;color:var(--ink-900)}
.qh-remember-box.on{background:var(--ink-900);color:var(--surface-card)}
.qh-remember-t{font-size:var(--text-xs);font-weight:700;color:var(--ink-700)}
</style>
