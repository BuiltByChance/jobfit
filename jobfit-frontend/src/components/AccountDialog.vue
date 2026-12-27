<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Eye, EyeOff } from 'lucide-vue-next'
import Modal from './Modal.vue'
import { api, ApiError, messageOf, prepareSignIn } from '../api'
import { user, dialog, guidedDemo, staging, persistent, syncSession, notify } from '../state'
import type { User } from '../types'

const username = ref('')
const nick = ref(user.value?.displayName ?? '')
const password = ref('')
const error = ref('')
const busy = ref(false)
const visible = ref(false)
const practiceFilled = ref(false)
let hideTimer: ReturnType<typeof setTimeout>
function hidePassword() {
  visible.value = false
  clearTimeout(hideTimer)
}
function togglePassword() {
  if (visible.value) return hidePassword()
  visible.value = true
  hideTimer = setTimeout(hidePassword, 10000)
}
onMounted(() => {
  window.addEventListener('blur', hidePassword)
  document.addEventListener('visibilitychange', hidePassword)
})
onBeforeUnmount(() => {
  hidePassword()
  window.removeEventListener('blur', hidePassword)
  document.removeEventListener('visibilitychange', hidePassword)
})
const canFillPractice = computed(
  () =>
    guidedDemo.value &&
    !user.value &&
    !editing.value &&
    !username.value &&
    !nick.value &&
    !password.value &&
    !busy.value,
)
const registering = computed(() => dialog.value === 'register')
const editing = computed(() => dialog.value === 'profile')
const title = computed(() =>
  editing.value ? '个人资料' : registering.value ? '创建账号' : '登录 JobFit',
)
watch(
  dialog,
  () => {
    error.value = ''
    hidePassword()
    password.value = ''
  },
  { flush: 'sync' },
)

function fillPractice() {
  if (!canFillPractice.value) return
  dialog.value = 'register'
  username.value = 'tour_' + crypto.randomUUID().slice(0, 8)
  nick.value = '小夏'
  password.value = crypto.randomUUID()
  visible.value = false
  error.value = ''
  practiceFilled.value = true
}

async function submit() {
  if (busy.value) return
  hidePassword()
  busy.value = true
  error.value = ''
  let created = false
  try {
    if (editing.value) {
      user.value = await api<User>('/account', 'PUT', { displayName: nick.value.trim() })
      notify('昵称已更新')
    } else {
      if (new TextEncoder().encode(password.value).length > 72)
        throw new ApiError('密码过长，请控制在 72 字节内', 400)
      const create = registering.value
      const credentials = { username: username.value, password: password.value }
      const displayName = nick.value.trim()
      await prepareSignIn()
      if (create) {
        await api('/auth/register', 'POST', {
          ...credentials,
          displayName,
        })
        created = true
      }
      await api('/auth/login', 'POST', new URLSearchParams(credentials))
      password.value = ''
      await syncSession()
      notify(created ? '账号已创建，欢迎使用 JobFit' : '已登录')
    }
    dialog.value = null
  } catch (e) {
    if (e instanceof ApiError && e.status === 403 && editing.value) await syncSession().catch(() => {})
    if (created) dialog.value = 'login'
    error.value = created
      ? '账号已创建，请重新登录'
      : e instanceof ApiError && e.status === 403 && !editing.value
        ? '登录会话已改变，请再试一次。若仍然失败，请检查浏览器是否允许本站使用 Cookie。'
        : messageOf(e)
  } finally {
    busy.value = false
  }
}
</script>
<template>
  <Modal :title="title" @close="!busy && (dialog = null)">
    <form class="stack account-form" @submit.prevent="submit" @input="practiceFilled = false">
      <p v-if="!editing && staging && persistent" class="hint">
        测试账号与课程站分开。请使用虚构资料和独立密码，重新登录后可以找回记录。
      </p>
      <p v-else-if="!editing && (guidedDemo || staging)" class="hint">
        请使用虚构账号和临时密码。停止演示服务后，账号和记录都会清空。
      </p>
      <p v-else-if="!editing" class="hint">登录后可以保存自己的简历，收藏感兴趣的岗位。</p>
      <div v-else class="hint">当前账号　{{ user?.username }}</div>
      <button v-if="canFillPractice" type="button" class="outline" @click="fillPractice">
        填写练习资料
      </button>
      <p v-if="practiceFilled && registering && !busy && !error" class="hint" role="status">
        已生成虚构账号和随机密码。点击「注册并登录」才会创建账号。
      </p>
      <label v-if="!editing"
        >账号<input
          v-model.trim="username"
          :readonly="busy"
          data-autofocus
          required
          minlength="3"
          maxlength="32"
          pattern="[A-Za-z0-9_]{3,32}"
          autocomplete="username"
          placeholder="3–32 位字母、数字或下划线"
      /></label>
      <label v-if="editing || registering"
        >昵称<input
          v-model="nick"
          :readonly="busy"
          required
          maxlength="40"
          placeholder="希望怎样称呼你"
          autocomplete="nickname"
      /></label>
      <label v-if="!editing"
        >密码
        <span class="pass-input"
          ><input
            v-model="password"
            :readonly="busy"
            required
            minlength="8"
            maxlength="72"
            :type="visible ? 'text' : 'password'"
            :autocomplete="registering ? 'new-password' : 'current-password'"
            placeholder="至少 8 个字符"
          />
          <button
            class="icon-btn"
            type="button"
            :aria-label="visible ? '隐藏密码' : '显示密码'"
            :disabled="busy"
            @click="togglePassword"
          >
            <EyeOff v-if="visible" :size="18" /><Eye v-else :size="18" />
          </button>
        </span>
      </label>
      <p v-if="error" role="alert" class="error">{{ error }}</p>
      <button class="primary big" :disabled="busy">
        {{ busy ? '请稍候…' : editing ? '保存修改' : registering ? '注册并登录' : '登录' }}
      </button>
      <p v-if="!editing" class="hint center">
        {{ registering ? '已有账号？' : '还没有账号？' }}
        <button
          type="button"
          class="link"
          :disabled="busy"
          @click="dialog = registering ? 'login' : 'register'"
        >
          {{ registering ? '直接登录' : '立即注册' }}
        </button>
      </p>
    </form>
  </Modal>
</template>
