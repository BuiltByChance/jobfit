<script setup lang="ts">
import { ref, computed, watch } from 'vue'
import {
  ArrowRight,
  FileText,
  Trash2,
  Copy,
  Plus,
  Pencil,
  Check,
  MapPin,
  GraduationCap,
  BriefcaseBusiness,
} from 'lucide-vue-next'
import { useRouter } from 'vue-router'
import { api, messageOf, ApiError } from '../api'
import { user, resumes, selected, options, dialog, selectResume, notify, recoverSession } from '../state'
import { degrees, type ResumeInput, type Resume } from '../types'
import Modal from '../components/Modal.vue'
import SkillField from '../components/SkillField.vue'
import SkillSuggestions from '../components/SkillSuggestions.vue'
import ResumeFile from '../components/ResumeFile.vue'

const router = useRouter()
const list = computed(() => (options.value ? [...resumes.value, options.value.sample] : resumes.value))
const editing = ref<ResumeInput>()
const editingId = ref(0)
const removing = ref<Resume>()
const busy = ref(false)
const error = ref('')
const skillField = ref<InstanceType<typeof SkillField>>()

function open(resume?: Resume, copy = false) {
  if (!user.value) {
    dialog.value = 'login'
    return
  }
  editingId.value = copy ? 0 : resume?.id || 0
  error.value = ''
  if (resume) {
    const { title, city, expectedSalary, education, experienceMonths, targetRole, skills, projectText } =
      resume
    editing.value = {
      title: copy ? title.slice(0, 55) + ' · 副本' : title,
      city,
      expectedSalary,
      education,
      experienceMonths,
      targetRole,
      skills: [...skills],
      projectText,
    }
  } else {
    editing.value = {
      title: '',
      targetRole: '',
      city: '',
      education: '本科',
      experienceMonths: 0,
      expectedSalary: 0,
      skills: [],
      projectText: '',
    }
  }
}
function close() {
  if (busy.value) return
  editing.value = undefined
  removing.value = undefined
  error.value = ''
}
watch(
  () => user.value?.id,
  () => {
    editing.value = undefined
    removing.value = undefined
  },
)
function useResume(id: number) {
  selectResume(id)
  router.push('/')
}
async function submit() {
  if (busy.value || !editing.value || !skillField.value?.commit()) return
  busy.value = true
  error.value = ''
  const id = editingId.value
  try {
    const saved = await api<Resume>(
      id ? '/resumes/' + id : '/resumes',
      id ? 'PUT' : 'POST',
      editing.value,
    )
    resumes.value = [saved, ...resumes.value.filter((r) => r.id !== saved.id)]
    editing.value = undefined
    notify('简历已保存，已用于岗位匹配')
    useResume(saved.id)
  } catch (e) {
    error.value = messageOf(e)
    if (e instanceof ApiError && [401, 403].includes(e.status)) await recoverSession(e)
  } finally {
    busy.value = false
  }
}
async function remove() {
  if (busy.value || !removing.value) return
  busy.value = true
  try {
    const id = removing.value.id
    const active = selected.value?.id === id
    await api('/resumes/' + id, 'DELETE')
    resumes.value = resumes.value.filter((r) => r.id !== id)
    if (active) selectResume(resumes.value[0]?.id || 0)
    removing.value = undefined
    notify('简历已删除')
  } catch (e) {
    error.value = messageOf(e)
    if (e instanceof ApiError && [401, 403].includes(e.status)) await recoverSession(e)
  } finally {
    busy.value = false
  }
}
</script>
<template>
  <div class="desk">
    <div class="desk-heading row between">
      <div>
        <h1>我的简历</h1>
        <p class="hint">
          {{
            user
              ? '为不同求职方向准备简历，选择其中一份参与匹配。'
              : '可先体验示例简历。登录后即可创建自己的简历。'
          }}
        </p>
      </div>
      <button class="primary" @click="open()">
        <Plus :size="18" />{{ user ? '新建简历' : '登录后新建' }}
      </button>
    </div>
    <section v-for="r in list" :key="r.id" class="surface resume-card">
      <div class="row between">
        <div class="row resume-header">
          <span class="file-icon"><FileText :size="23" /></span>
          <div>
            <div class="row wrap">
              <h2>{{ r.title }}</h2>
              <span v-if="!r.id" class="demo-tag">示例</span
              ><span v-if="selected?.id === r.id" class="active-tag"><Check :size="13" />当前使用</span>
            </div>
            <div class="facts">
              <span><BriefcaseBusiness />{{ r.targetRole }}</span
              ><span><MapPin />{{ r.city || '城市不限' }}</span
              ><span><GraduationCap />{{ r.education }}</span>
            </div>
          </div>
        </div>
        <button
          v-if="r.id"
          class="icon-btn delete-btn"
          :aria-label="'删除简历 ' + r.title"
          @click="removing = r"
        >
          <Trash2 :size="18" />
        </button>
      </div>
      <div class="resume-body">
        <div class="row wrap tags">
          <span v-for="skill in r.skills" :key="skill">{{ skill }}</span>
          <p v-if="!r.skills.length" class="hint">尚未填写技能标签，技能项将得 0 分。</p>
        </div>
        <p v-if="r.projectText" class="description">{{ r.projectText }}</p>
      </div>
      <div class="row between resume-actions wrap">
        <span class="hint"
          >相关经验 {{ r.experienceMonths }} 个月　·　{{
            r.expectedSalary ? '期望 ' + r.expectedSalary + ' 元/月' : '薪资不限'
          }}</span
        >
        <div class="row wrap">
          <button v-if="r.id" class="plain" @click="open(r)"><Pencil :size="15" />编辑</button>
          <button class="plain" @click="open(r, true)">
            <Copy :size="15" />{{ r.id ? '复制' : '从示例创建' }}
          </button>
          <button class="outline" @click="useResume(r.id)">
            {{ selected?.id === r.id ? '查看匹配' : '用这份匹配' }}<ArrowRight :size="16" />
          </button>
        </div>
      </div>
    </section>
  </div>
  <Modal v-if="editing" wide :title="editingId ? '编辑简历' : '新建简历'" @close="close">
    <form class="stack" @submit.prevent="submit">
      <p class="hint">只需填写求职条件，无需提供真实姓名、手机或身份证号。</p>
      <ResumeFile v-model:skills="editing.skills" v-model:project="editing.projectText" />
      <div class="form-grid">
        <label
          >简历名称<input
            v-model.trim="editing.title"
            data-autofocus
            placeholder="如　后端实习简历"
            required
            maxlength="60"
        /></label>
        <label
          >目标岗位<input
            v-model.trim="editing.targetRole"
            required
            placeholder="如　Java 开发工程师"
            maxlength="50"
        /></label>
        <label
          >意向城市<input
            v-model.trim="editing.city"
            list="cities"
            placeholder="留空表示不限"
            maxlength="24"
        /></label>
        <datalist id="cities">
          <option v-for="city in options?.cities" :key="city">{{ city }}</option>
        </datalist>
        <label
          >学历<select v-model="editing.education">
            <option v-for="degree in degrees" :key="degree">{{ degree }}</option>
          </select></label
        >
        <label
          >相关经验（月）<input
            v-model.number="editing.experienceMonths"
            required
            type="number"
            min="0"
            max="600"
        /></label>
        <label
          >期望月薪（元，0 表示不限）<input
            v-model.number="editing.expectedSalary"
            required
            type="number"
            min="0"
            max="200000"
        /></label>
      </div>
      <SkillField ref="skillField" v-model="editing.skills" />
      <label
        >项目经历（选填）<textarea
          v-model.trim="editing.projectText"
          rows="4"
          placeholder="如：用 Spring Boot 实现检索接口，使用 Redis 缓存热点岗位。只填写自己做过的工作。"
          maxlength="3000"
        />
      </label>
      <SkillSuggestions v-model="editing.skills" :text="editing.projectText" />
      <p v-if="error" class="error" role="alert">{{ error }}</p>
      <div class="form-actions">
        <button type="button" class="plain" @click="close">取消</button
        ><button class="primary" :disabled="busy">保存并匹配</button>
      </div>
    </form>
  </Modal>
  <Modal v-if="removing" title="删除简历？" @close="close">
    <div class="stack">
      <p>将永久删除「{{ removing.title }}」，已收藏的岗位会保留。</p>
      <p v-if="error" role="alert" class="error">{{ error }}</p>
      <div class="form-actions">
        <button class="outline" @click="close">取消</button
        ><button class="danger" :disabled="busy" @click="remove">确认删除</button>
      </div>
    </div>
  </Modal>
</template>
