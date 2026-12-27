<script setup lang="ts">
import { ref } from 'vue'
import { api, ApiError, messageOf } from '../api'
import { dialog, forgetAccount, user } from '../state'
import Modal from './Modal.vue'

const owner = user.value
const current = ref('')
const replacement = ref('')
const repeat = ref('')
const busy = ref(false)
const error = ref('')
const done = ref('')

function finish(message: string) {
  current.value = replacement.value = repeat.value = ''
  done.value = message
  forgetAccount()
}

async function change() {
  if (busy.value || done.value) return
  if (!owner || user.value?.id !== owner.id) {
    finish('当前账号已变化，请重新登录后再修改。')
    return
  }
  if (Array.from(replacement.value).length < 8 || !replacement.value.trim()) {
    error.value = '请输入至少 8 个字符的新密码。'
    return
  }
  if (new TextEncoder().encode(replacement.value).length > 72) {
    error.value = '新密码过长，请控制在 72 个 UTF-8 字节内。'
    return
  }
  if (current.value === replacement.value) {
    error.value = '新密码不能与当前密码相同。'
    return
  }
  if (replacement.value !== repeat.value) {
    error.value = '两次输入的新密码不一致。'
    return
  }
  busy.value = true
  error.value = ''
  try {
    await api('/account/password', 'PUT', {
      currentPassword: current.value,
      newPassword: replacement.value,
    })
    finish('密码已修改，所有设备都需要使用新密码重新登录。')
  } catch (e) {
    current.value = ''
    if (e instanceof ApiError && [401, 403, 409].includes(e.status)) {
      finish('本次会话已失效，请重新登录后再修改。')
    } else {
      error.value = e instanceof ApiError ? messageOf(e) : '未收到修改结果，请先确认网络和登录状态。'
    }
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <Modal title="修改密码" @close="!busy && (dialog = null)">
    <div v-if="done" class="stack">
      <p role="status">{{ done }}</p>
      <button class="primary big" @click="dialog = 'login'">重新登录</button>
    </div>
    <form v-else class="stack account-form" @submit.prevent="change">
      <p class="hint">
        当前账号　{{ owner?.username }}<br />
        修改后所有设备都要重新登录。简历、收藏和投递记录会保留。
      </p>
      <input type="hidden" autocomplete="username" :value="owner?.username" />
      <label
        >当前密码<input
          type="password"
          v-model="current"
          autocomplete="current-password"
          data-autofocus
          required
          maxlength="72"
          :readonly="busy"
      /></label>
      <label
        >新密码<input
          type="password"
          v-model="replacement"
          autocomplete="new-password"
          placeholder="至少 8 个字符"
          required
          minlength="8"
          maxlength="72"
          :readonly="busy"
      /></label>
      <label
        >再次输入新密码<input
          type="password"
          v-model="repeat"
          autocomplete="new-password"
          required
          minlength="8"
          maxlength="72"
          :readonly="busy"
      /></label>
      <p v-if="error" role="alert" class="error">{{ error }}</p>
      <button class="primary big" :disabled="busy">{{ busy ? '正在修改…' : '确认修改并退出' }}</button>
    </form>
  </Modal>
</template>
