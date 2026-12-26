<script setup lang="ts">
import { computed, ref, watch, onBeforeUnmount } from 'vue'
import { Plus, Search, ExternalLink, Trash2, Pencil } from 'lucide-vue-next'
import { api, messageOf, query, salary, ApiError } from '../api'
import { user, options, loadOptions, savedCount, notify, recoverSession } from '../state'
import { degrees, type JobInput, type Job, type Results, type Filters, type PayUnit } from '../types'
import Modal from '../components/Modal.vue'
import SkillField from '../components/SkillField.vue'
import Pager from '../components/Pager.vue'

const results = ref<Results>()
const term = ref('')
const source = ref<Filters['source']>('custom')
const page = ref(1),
  size = 10
const editing = ref<JobInput>()
const priced = computed(
  () => editing.value?.salaryUnit === 'DAY' || editing.value?.salaryUnit === 'MONTH',
)
const payLabel = computed(() => (editing.value?.salaryUnit === 'DAY' ? '日薪' : '月薪'))
const editingId = ref(0)
const deleting = ref<Job>()
const busy = ref(false),
  pending = ref(false)
const error = ref(''),
  failure = ref('')
const skillField = ref<InstanceType<typeof SkillField>>()
let controller: AbortController | undefined
let timer: ReturnType<typeof setTimeout>
async function load() {
  clearTimeout(timer)
  controller?.abort()
  if (!user.value?.admin) return
  const req = new AbortController()
  controller = req
  pending.value = true
  failure.value = ''
  try {
    const data = await api<Results>(
      query(
        {
          q: term.value,
          source: source.value,
          sort: 'newest',
          type: '',
          category: '',
          pay: '',
          city: '',
        },
        0,
        false,
        page.value,
        size,
      ),
      'GET',
      undefined,
      req.signal,
    )
    if (req.signal.aborted) return
    if (!data.items.length && page.value > 1) {
      page.value--
      return
    }
    results.value = data
    savedCount.value = data.savedCount
  } catch (e) {
    if (!req.signal.aborted) failure.value = messageOf(e)
  } finally {
    if (!req.signal.aborted) pending.value = false
  }
}
watch(term, () => {
  clearTimeout(timer)
  timer = setTimeout(() => {
    if (page.value === 1) load()
    else page.value = 1
  }, 300)
})
watch(source, () => {
  page.value = 1
})
watch([source, page, () => user.value?.admin], load, { immediate: true, flush: 'post' })
onBeforeUnmount(() => {
  controller?.abort()
  clearTimeout(timer)
})
function open(j?: Job) {
  error.value = ''
  editingId.value = j?.id || 0
  editing.value = j
    ? {
        title: j.title,
        company: j.company,
        category: j.category,
        city: j.city,
        education: j.education,
        jobType: j.jobType,
        industry: j.industry,
        salaryUnit: j.salaryUnit,
        salaryMin: j.salaryMin,
        salaryMax: j.salaryMax,
        experienceMonths: j.experienceMonths,
        deadline: j.deadline,
        skills: [...j.skills],
        description: j.description,
      }
    : {
        title: '',
        company: '',
        industry: '',
        city: '',
        jobType: '校招',
        category: '',
        education: '本科',
        salaryUnit: 'MONTH',
        salaryMin: null,
        salaryMax: null,
        experienceMonths: null,
        deadline: null,
        skills: [],
        description: '',
      }
}
function changeUnit(event: Event) {
  const job = editing.value
  const unit = (event.target as HTMLSelectElement).value as PayUnit
  if (!job || unit === job.salaryUnit) return
  job.salaryUnit = unit
  // Never carry an amount across units or submit hidden amounts.
  job.salaryMin = null
  job.salaryMax = null
  error.value = ''
}
function changeExperience(event: Event) {
  const input = event.target as HTMLInputElement
  if (editing.value) editing.value.experienceMonths = input.value === '' ? null : input.valueAsNumber
}
function close() {
  if (busy.value) return
  editing.value = undefined
  deleting.value = undefined
  error.value = ''
}
async function apply() {
  if (busy.value || (!deleting.value && !editing.value)) return
  if (editing.value) {
    if (!skillField.value?.commit()) return
    if (!editing.value.skills.length) {
      error.value = '请至少填写一组技能'
      return
    }
    if (priced.value) {
      const { salaryMin, salaryMax } = editing.value
      if (
        salaryMin === null ||
        salaryMax === null ||
        [salaryMin, salaryMax].some((n) => !Number.isInteger(n) || n < 1 || n > 200000)
      ) {
        error.value = '请填写薪资上下限，金额为 1 到 200000 之间的整数'
        return
      }
      if (salaryMin > salaryMax) {
        error.value = '薪资下限不能高于上限'
        return
      }
    }
  }
  busy.value = true
  error.value = ''
  const id = deleting.value?.id || editingId.value
  const action = deleting.value ? 'DELETE' : id ? 'PUT' : 'POST'
  try {
    await api('/admin/jobs' + (id ? '/' + id : ''), action, editing.value)
    editing.value = undefined
    deleting.value = undefined
    notify(action === 'DELETE' ? '岗位已删除' : action === 'POST' ? '已加入自建岗位' : '岗位已更新')
    if (action === 'POST') {
      page.value = 1
      term.value = ''
      source.value = 'custom'
    }
    await Promise.all([load(), loadOptions().catch((e) => notify(messageOf(e)))])
  } catch (e) {
    error.value = messageOf(e)
    if (e instanceof ApiError && [401, 403].includes(e.status)) {
      editing.value = undefined
      deleting.value = undefined
      await recoverSession(e)
    }
  } finally {
    busy.value = false
  }
}
</script>
<template>
  <section v-if="!user?.admin" class="empty-state surface">
    <h1>需要管理员权限</h1>
    <RouterLink to="/" class="outline">返回岗位发现</RouterLink>
  </section>
  <div v-else class="desk">
    <div class="desk-heading row between">
      <div>
        <h1>岗位管理</h1>
        <p class="hint">自建岗位可选月薪、日薪、面议或未披露。外部招聘信息通过来源文件更新。</p>
      </div>
      <button class="primary" @click="open()"><Plus :size="16" />新增岗位</button>
    </div>
    <section class="surface admin-box">
      <div class="admin-tools row between">
        <select v-model="source" aria-label="管理范围">
          <option value="custom">自建岗位</option>
          <option v-if="!options?.board && options?.bySource?.sample?.cities.length" value="sample">
            示例岗位
          </option>
          <option value="public">真实岗位</option>
        </select>
        <label class="row"
          ><Search :size="17" /><input
            v-model="term"
            type="search"
            maxlength="80"
            placeholder="搜索岗位、公司或技能"
            aria-label="搜索岗位"
        /></label>
      </div>
      <div v-if="failure" role="alert" class="empty-state">
        <p>{{ failure }}</p>
        <button class="outline" @click="load">重试</button>
      </div>
      <div v-else-if="!results?.items.length" class="empty-state">
        {{ pending ? '读取中…' : '暂时没有找到岗位' }}
      </div>
      <div v-else class="table-wrap">
        <table :aria-busy="pending">
          <thead>
            <tr>
              <th>岗位与公司</th>
              <th>城市</th>
              <th>类型</th>
              <th>薪资</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="{ job } in results.items" :key="job.id">
              <td>
                <b>{{ job.title }}</b>
                <p class="hint">{{ job.company }}</p>
              </td>
              <td>{{ job.city }}</td>
              <td>{{ job.jobType }}</td>
              <td>{{ salary(job) }}</td>
              <td>
                <div class="row">
                  <a
                    v-if="job.sourceUrl"
                    :href="job.sourceUrl"
                    class="link"
                    target="_blank"
                    rel="noopener noreferrer"
                    >原文<ExternalLink :size="14"
                  /></a>
                  <button v-else class="link" @click="open(job)"><Pencil :size="14" />编辑</button>
                  <button class="plain delete-btn" @click="deleting = job">
                    <Trash2 :size="14" />删除
                  </button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
        <Pager :page="page" :size="size" :total="results.total" @change="page = $event" />
      </div>
    </section>
  </div>
  <Modal v-if="editing && user?.admin" wide :title="editingId ? '编辑岗位' : '新增岗位'" @close="close">
    <form class="stack" @submit.prevent="apply">
      <div class="form-grid">
        <label
          >岗位名称<input v-model.trim="editing.title" data-autofocus maxlength="80" required
        /></label>
        <label>公司名称<input v-model.trim="editing.company" maxlength="60" required /></label>
        <label>行业<input v-model.trim="editing.industry" maxlength="40" required /></label>
        <label
          >岗位方向<input v-model.trim="editing.category" list="categories" maxlength="32" required
        /></label>
        <datalist id="categories">
          <option v-for="c in options?.categories" :key="c">{{ c }}</option>
        </datalist>
        <label
          >工作城市<input
            v-model.trim="editing.city"
            maxlength="24"
            required
            placeholder="多地用顿号分隔"
        /></label>
        <label
          >招聘类型<select v-model="editing.jobType">
            <option>校招</option>
            <option>实习</option>
          </select></label
        >
        <div class="job-pay">
          <label>
            计薪方式
            <select :value="editing.salaryUnit" @change="changeUnit">
              <option value="MONTH">月薪</option>
              <option value="DAY">日薪</option>
              <option value="NEGOTIABLE">面议</option>
              <option value="UNKNOWN">未披露</option>
            </select>
          </label>
          <template v-if="priced">
            <label
              >{{ payLabel }}下限（元）<input
                v-model.number="editing.salaryMin"
                type="number"
                min="1"
                max="200000"
                required
            /></label>
            <label
              >{{ payLabel }}上限（元）<input
                v-model.number="editing.salaryMax"
                type="number"
                min="1"
                max="200000"
                required
            /></label>
          </template>
          <p v-else class="hint">
            {{ editing.salaryUnit === 'NEGOTIABLE' ? '招聘方明确表示薪资面议。' : '未提供薪资信息。' }}
            保存后不保留金额。
          </p>
        </div>
        <div class="job-criteria">
          <label
            >最低学历<select v-model="editing.education">
              <option>不限</option>
              <option v-for="degree in degrees" :key="degree">{{ degree }}</option>
            </select></label
          >
          <label
            >相关经验（月）<input
              :value="editing.experienceMonths"
              @input="changeExperience"
              type="number"
              min="0"
              max="600"
              placeholder="未注明可留空"
              aria-describedby="experience-help"
          /></label>
          <label>
            投递截止日（选填）
            <input
              type="date"
              min="1000-01-01"
              max="9999-12-31"
              :value="editing.deadline"
              @input="editing.deadline = ($event.target as HTMLInputElement).value || null"
            />
          </label>
          <p id="experience-help" class="hint">
            经验要求没写明时留空，明确不限经验时填 0。实习时长可写在岗位描述里。
          </p>
        </div>
      </div>
      <SkillField ref="skillField" v-model="editing.skills" />
      <label
        >岗位描述<textarea v-model.trim="editing.description" maxlength="3000" required rows="4" />
      </label>
      <p v-if="error" role="alert" class="error">{{ error }}</p>
      <div class="form-actions">
        <button class="plain" type="button" @click="close">取消</button
        ><button class="primary" :disabled="busy">保存岗位</button>
      </div>
    </form>
  </Modal>
  <Modal v-if="deleting && user?.admin" title="删除岗位？" @close="close">
    <div class="stack">
      <p>「{{ deleting.title }}」及其所有收藏记录都会被删除，无法撤销。</p>
      <p v-if="deleting.sourceUrl" class="hint">如果来源文件仍含这条记录，下次导入时它会重新出现。</p>
      <p v-if="error" role="alert" class="error">{{ error }}</p>
      <div class="form-actions">
        <button class="outline" @click="close">取消</button
        ><button class="danger" :disabled="busy" @click="apply">确认删除</button>
      </div>
    </div>
  </Modal>
</template>
