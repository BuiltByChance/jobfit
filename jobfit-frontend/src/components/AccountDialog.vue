<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Eye, EyeOff } from 'lucide-vue-next'
import Modal from './Modal.vue'
import { api, ApiError, messageOf } from '../api'
import { user, dialog, guidedDemo, staging, persistent, syncSession, notify } from '../state'
import type { User } from '../types'

const username = ref('')
const nick = ref(user.value?.displayName ?? '')
const password = ref('')
const error = ref('')
const busy = ref(false)
const visible = ref(false)
const practiceFilled = ref(false)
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
watch(dialog, () => {
  error.value = ''
  visible.value = false
})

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
  busy.value = true
  error.value = ''
  let created = false
  try {
    if (editing.value) {
      user.value = await api<User>('/account', 'PUT', { displayName: nick.value.trim() })
      notify('昵称已更新')
    } else {
      if (registering.value) {
        if (new TextEncoder().encode(password.value).length > 72)
          throw new ApiError('密码过长，请控制在 72 字节内', 400)
        await api('/auth/register', 'POST', {
          username: username.value,
          displayName: nick.value.trim(),
          password: password.value,
        })
        created = true
      }
      await api(
        '/auth/login',
        'POST',
        new URLSearchParams({ username: username.value, password: password.value }),
      )
      await syncSession()
      notify(created ? '账号已创建，欢迎使用 JobFit' : '已登录')
    }
    dialog.value = null
  } catch (e) {
    if (e instanceof ApiError && e.status === 403) await syncSession().catch(() => {})
    if (created) dialog.value = 'login'
    error.value = created ? '账号已创建，请重新登录' : messageOf(e)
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
            @click="visible = !visible"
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
        <button type="button" class="link" @click="dialog = registering ? 'login' : 'register'">
          {{ registering ? '直接登录' : '立即注册' }}
        </button>
      </p>
    </form>
  </Modal>
</template>
