<script setup lang="ts">
import { ref, onMounted, onUnmounted, provide, shallowRef, watch } from 'vue'
import { useRouter } from 'vue-router'
import {
  ChevronDown,
  CircleHelp,
  LogOut,
  UserRound,
  KeyRound,
  Bookmark,
  FolderOpen,
  ClipboardList,
  Compass,
  Sparkles,
  Settings2,
  RefreshCw,
} from 'lucide-vue-next'
import { api, messageOf } from './api'
import { previewOrigin, replayOrigin } from './lab'
import {
  user,
  boardVisitKey,
  type BoardVisit,
  guidedDemo,
  persistent,
  options,
  staging,
  dialog,
  feedback,
  savedCount,
  notify,
  syncSession,
  loadOptions,
  recoverSession,
} from './state'
import AccountDialog from './components/AccountDialog.vue'
import PasswordDialog from './components/PasswordDialog.vue'
import TourGuide from './components/TourGuide.vue'
import ComparisonBar from './components/ComparisonBar.vue'
import { choices } from './comparison'
import Modal from './components/Modal.vue'
import ApplicationEditor from './components/ApplicationEditor.vue'
import { editor } from './tracking'

const router = useRouter()
const lastVisit = shallowRef<BoardVisit>()
provide(boardVisitKey, lastVisit)
watch(
  () => user.value?.id,
  () => {
    lastVisit.value = undefined
  },
  { flush: 'sync' },
)
const preview = location.origin === previewOrigin
const replay = location.origin === replayOrigin
const logoPath = import.meta.env.BASE_URL + 'jobfit.svg'
const ready = ref(false),
  menu = ref(false),
  loading = ref(false)
const failure = ref('')
const account = ref<HTMLElement>()

async function start() {
  loading.value = true
  failure.value = ''
  try {
    await Promise.all([syncSession(), loadOptions()])
    ready.value = true
  } catch (e) {
    failure.value = messageOf(e)
  } finally {
    loading.value = false
  }
}
function showAccount(view: 'profile' | 'password') {
  menu.value = false
  dialog.value = view
}
async function logout() {
  menu.value = false
  try {
    await api('/auth/logout', 'POST')
    user.value = null
    await router.replace('/')
    await syncSession()
    notify('已安全退出')
  } catch (e) {
    await recoverSession(e)
  }
}
function outside(e: MouseEvent) {
  if (!account.value?.contains(e.target as Node)) menu.value = false
}
onMounted(() => {
  start()
  document.addEventListener('click', outside)
})
onUnmounted(() => document.removeEventListener('click', outside))
</script>

<template>
  <header class="topbar">
    <div class="container topbar-inner">
      <RouterLink to="/" aria-label="JobFit 首页" class="logo">
        <img :src="logoPath" alt="" width="35" height="35" />JobFit
      </RouterLink>
      <nav aria-label="主导航">
        <RouterLink to="/"><Compass />岗位发现</RouterLink>
        <RouterLink v-if="!guidedDemo" to="/review"><Sparkles />AI 对照</RouterLink>
        <RouterLink to="/resumes"><FolderOpen />我的简历</RouterLink>
        <RouterLink to="/saved"
          ><Bookmark />我的收藏<span v-if="savedCount" class="count">{{ savedCount }}</span></RouterLink
        >
        <RouterLink to="/applications"><ClipboardList />投递记录</RouterLink>
        <RouterLink v-if="user?.admin" to="/admin"><Settings2 />岗位管理</RouterLink>
      </nav>
      <div class="nav-controls">
        <button class="plain help" aria-label="匹配规则" @click="dialog = 'rules'">
          <CircleHelp :size="17" /><span>匹配规则</span>
        </button>
        <span class="divider" />
        <div v-if="user" ref="account" class="account" @keydown.esc="menu = false">
          <button class="plain" :aria-expanded="menu" @click="menu = !menu">
            <span class="avatar">{{ Array.from(user.displayName)[0] }}</span><span class="nickname">{{
              user.displayName
            }}</span
            ><ChevronDown :size="16" />
          </button>
          <div v-if="menu" class="account-menu">
            <button @click="showAccount('profile')"><UserRound :size="16" />个人资料</button>
            <button @click="showAccount('password')"><KeyRound :size="16" />修改密码</button>
            <button @click="logout"><LogOut :size="16" />退出登录</button>
          </div>
        </div>
        <button v-else class="primary signin" :disabled="!ready" @click="dialog = 'login'">
          登录 / 注册
        </button>
      </div>
    </div>
  </header>
  <ComparisonBar v-if="choices.length" />
  <main class="container">
    <TourGuide v-if="guidedDemo" />
    <p v-else-if="staging" class="preview-note">
      <strong>测试环境</strong>　请使用虚构资料。<template v-if="ready">{{
        persistent
          ? '简历、收藏和投递记录会保留，服务重启后请重新登录。'
          : '服务重启后，测试账号与记录会清空。'
      }}</template>
    </p>
    <p v-else-if="replay" class="preview-note">
      <strong>检索测试</strong>　仅供虚构样本回放。测试结束后，独立演示库中的账号和记录会清空。
    </p>
    <p v-else-if="preview" class="preview-note">
      <strong>本机预览</strong>　账号、简历和投递记录保存在独立演示库，与日常使用的数据库分开。
    </p>
    <section v-if="loading" class="empty-state" aria-busy="true">
      <div class="loader" />
      正在加载岗位库…
    </section>
    <section v-else-if="failure" class="empty-state surface" role="alert">
      <h2>服务暂时不可用</h2>
      <p>{{ failure }}</p>
      <button class="outline" @click="start"><RefreshCw :size="16" />重新连接</button>
    </section>
    <RouterView v-else-if="ready" :key="$route.path" />
  </main>
  <footer class="container foot">
    <span>JobFit</span
    ><span>{{
      options?.board
        ? '示例简历仅供体验，岗位详情与在招状态请以招聘原文为准。'
        : options?.bySource?.sample?.cities.length
          ? '标注“示例”的简历与岗位均为虚构，仅用于体验匹配流程。'
          : '示例简历仅供体验匹配流程。'
    }}</span>
  </footer>
  <Modal v-if="dialog === 'rules'" title="匹配分是怎么算的？" @close="dialog = null">
    <div class="rules stack">
      <p class="hint">
        用当前简历和岗位可比较的条件计算得分，除以这些条件的满分，再换算成百分比。匹配度不能预测录用结果。
      </p>
      <div>
        <b>技能 · 60 分</b>
        <p>按岗位技能中已填写的比例计算，四舍五入。只比对技能标签，支持 JS / JavaScript 等常用别名。</p>
        <p v-if="options?.board">
          Job Radar
          岗位的技能取自职位名称、职责和任职要求，可能包含加分项。未识别到技能时暂不评分，缺失的学历、城市等条件也不计入满分。
        </p>
      </div>
      <div>
        <b>学历 · 15 分</b>
        <p>学历达到岗位要求或岗位不限学历。</p>
      </div>
      <div>
        <b>相关经验 · 10 分</b>
        <p>
          经验月数达到岗位最低要求。原文没写清所需经验月数时，跳过这一项。可实习时长和已有经验分开看。
        </p>
      </div>
      <div>
        <b>城市 · 10 分</b>
        <p>工作地点与意向城市相符，或简历未限定城市。</p>
      </div>
      <div>
        <b>薪资 · 5 分</b>
        <p>岗位月薪上限达到期望月薪，或简历未限定薪资。日薪、面议、未披露均跳过这一项。</p>
      </div>
      <p class="hint">
        填写项目经历时，可以核对并选取技能建议。只有确认加入并保存的技能标签才计分。简历没提到的技能会标为“待确认”。
      </p>
      <button class="primary" @click="dialog = null">知道了</button>
    </div>
  </Modal>
  <PasswordDialog v-else-if="dialog === 'password'" />
  <AccountDialog v-else-if="dialog" />
  <ApplicationEditor v-else-if="editor && user" :context="editor" />
  <Transition
    ><div v-if="feedback" class="toast" role="status">{{ feedback }}</div></Transition
  >
</template>
