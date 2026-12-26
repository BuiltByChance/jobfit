<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, watch, nextTick } from 'vue'
import {
  ArrowLeft,
  Boxes,
  Search,
  SearchX,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  RefreshCw,
  FileSearch,
  ListFilter,
  MapPin,
  GraduationCap,
  BriefcaseBusiness,
  TextSearch,
} from 'lucide-vue-next'
import { selected, user, options } from '../state'
import { targetForIndex } from '../tracking'
import { indexChoice } from '../comparison'
import CompareAction from '../components/CompareAction.vue'
import TrackAction from '../components/TrackAction.vue'
import JobSkills from '../components/JobSkills.vue'
import ApplicationChecks from '../components/ApplicationChecks.vue'
import JobOpenings from '../components/JobOpenings.vue'
import RankComparison from '../components/RankComparison.vue'
import CatalogStatus from '../components/CatalogStatus.vue'
import {
  loadLab,
  indexPort,
  queryLab,
  localDate,
  modelNames,
  originalLink,
  type ChangeFilter,
  type LabInfo,
  type LabHit,
  type Query,
  type LabResult,
  type Model,
} from '../lab'

const props = defineProps<{
  embedded?: boolean
  initialQuery?: string
  initialCity?: string
  initialKind?: string
}>()
const emit = defineEmits<{ close: [] }>()
const labPort = indexPort(location.origin)
const defaultQuery = (): Query => ({
  query: 'Java 后端 Spring Boot',
  title: '',
  city: '',
  kind: '',
  degree: '',
  model: 'bm25f',
})
const info = ref<LabInfo>()
const form = ref<Query>({
  ...defaultQuery(),
  ...(props.initialQuery ? { query: props.initialQuery } : {}),
  city: props.initialCity || '',
  kind: props.initialKind || '',
})
const applied = ref<Query>()
const results = ref<LabResult>()
const index = ref(0)
const lead = computed(() => results.value?.hits[index.value])
const alternative = ref<LabHit>()
const active = computed(() => alternative.value ?? lead.value)
const job = computed(() => active.value?.job)
const link = computed(() => job.value && originalLink(job.value.url))
const boardTarget = computed(() => {
  const id = job.value?.boardId
  if (!id || !Number.isSafeInteger(id) || id < 2 ** 52 || !link.value || info.value?.sample) return
  if (options.value?.board && info.value?.catalog?.id === options.value.board.batch) {
    return { name: 'explore', query: { job: String(id) } }
  }
})
const busy = ref(false)
const refreshing = ref(false)
const error = ref('')
const filled = ref(false)
const detail = ref<HTMLElement>()
const list = ref<HTMLElement>()
const queryInput = ref<HTMLInputElement>()
const pages = computed(() => Math.ceil((results.value?.matches || 0) / (info.value?.pageSize || 8)))
const dirty = computed(
  () => applied.value && JSON.stringify(applied.value) !== JSON.stringify(form.value),
)
const models = computed(() =>
  (Object.keys(modelNames) as Model[]).filter((m) => info.value?.models?.includes(m) ?? m !== 'bm25'),
)
const ranges = computed(() => info.value?.catalog?.changeFilters ?? [])
const rangeNames = computed(() => ({
  added: info.value?.catalog?.action === 'rollback' ? '恢复时加入' : '本次新增',
  updated: '内容变更',
}))
let revision = 0
function count(n: number) {
  return n.toLocaleString('zh-CN')
}
function failure(e: unknown) {
  return e instanceof Error && e.name === 'Error'
    ? e.message
    : '暂时连接不上本机检索服务。请检查启动窗口，再试一次。'
}
async function connect() {
  const n = ++revision
  busy.value = true
  refreshing.value = true
  error.value = ''
  try {
    const data = await loadLab()
    if (revision !== n) return
    if (!info.value || info.value.catalog?.token !== data.catalog?.token) {
      results.value = undefined
      alternative.value = undefined
      applied.value = undefined
      if (!data.cities.includes(form.value.city)) form.value.city = ''
      if (!data.degrees.includes(form.value.degree)) form.value.degree = ''
      if (form.value.change && !data.catalog?.changeFilters?.includes(form.value.change))
        form.value.change = undefined
    }
    info.value = data
    await run()
  } catch (e) {
    if (revision === n) error.value = failure(e)
  } finally {
    if (revision === n) busy.value = false
    if (revision === n) refreshing.value = false
  }
}
async function run(page = 1, model = form.value.model, locateId = '') {
  refreshing.value = false
  const source = page === 1 || !applied.value ? form.value : applied.value
  if (!source.query.trim()) {
    error.value = '请先输入岗位关键词。'
    queryInput.value?.focus()
    return
  }
  const n = ++revision
  const params = {
    ...source,
    snapshot: info.value?.catalog?.token,
    query: source.query.trim(),
    title: source.title.trim(),
    model,
  }
  form.value = { ...params }
  error.value = ''
  filled.value = false
  busy.value = true
  try {
    const data = await queryLab(params, page)
    if (n !== revision) return
    const target = locateId ? data.hits.findIndex((hit) => hit.job.id === locateId) : 0
    if (target < 0) throw new Error('本机索引已变化，请重新搜索并选择岗位。')
    applied.value = params
    alternative.value = undefined
    results.value = data
    index.value = target
    await nextTick()
    if (locateId) {
      detail.value?.focus({ preventScroll: true })
      detail.value?.scrollIntoView?.({ block: 'start' })
    } else if (list.value && list.value.getBoundingClientRect().top < 0)
      list.value.scrollIntoView?.({ block: 'start' })
  } catch (e) {
    if (n === revision) {
      results.value = undefined
      error.value = failure(e)
    }
  } finally {
    if (n === revision) busy.value = false
  }
}
function locate(model: Model, rank: number) {
  if (busy.value || dirty.value || !info.value || !job.value) return
  run(Math.ceil(rank / info.value.pageSize), model, job.value.id)
}
function reset() {
  form.value = defaultQuery()
  run()
}
function changeRange(change?: ChangeFilter) {
  form.value.change = change
  run()
}
function fill() {
  if (!selected.value) return
  form.value.query = selected.value.skills.join(' ').slice(0, 500)
  filled.value = true
  queryInput.value?.focus()
}
async function choose(i: number) {
  if (i !== index.value) alternative.value = undefined
  index.value = i
  await nextTick()
  const el = detail.value
  if (el && (window.innerWidth < 861 || el.getBoundingClientRect().top < 0)) {
    el.focus({ preventScroll: true })
    el.scrollIntoView?.({ block: 'start' })
  }
}
async function switchOpening(hit: LabHit) {
  if (dirty.value || busy.value || !lead.value) return
  alternative.value = hit.job.id === lead.value.job.id ? undefined : hit
  await nextTick()
  const el = detail.value
  if (el) {
    el.scrollTop = 0
    if (el.getBoundingClientRect().top < 0) el.scrollIntoView?.({ block: 'start' })
  }
}
async function back() {
  const el = list.value?.querySelector<HTMLElement>('[aria-current="true"]')
  el?.focus({ preventScroll: true })
  el?.scrollIntoView?.({ block: 'center' })
}
watch(
  () => selected.value?.id,
  () => {
    if (filled.value) {
      filled.value = false
      form.value.query = applied.value?.query ?? defaultQuery().query
    }
  },
)
watch(
  () => user.value?.id,
  () => {
    revision++
    alternative.value = undefined
    form.value = defaultQuery()
    results.value = undefined
    applied.value = undefined
    filled.value = false
    if (info.value) run()
    else connect()
  },
)
onMounted(connect)
onUnmounted(() => revision++)
</script>

<template>
  <div class="lab">
    <div class="lab-top">
      <button v-if="embedded" class="plain" @click="emit('close')">
        <ArrowLeft :size="16" />返回站内岗位
      </button>
      <RouterLink v-else to="/" class="plain"><ArrowLeft :size="16" />岗位发现</RouterLink>
      <span> / </span> 本机检索
    </div>
    <section v-if="!info" class="surface empty-state" :aria-busy="busy">
      <template v-if="busy"
        ><div class="loader" />
        正在连接本机索引…</template
      >
      <template v-else>
        <div class="empty-icon"><Boxes /></div>
        <h1>启动本机岗位检索</h1>
        <p v-if="labPort === 8765">
          在项目文件夹中双击 <code>Start-JobSearch.cmd</code>，看到“已载入”后重新连接。
        </p>
        <p v-else-if="labPort === 18765">
          请检查 <code>Start-JobFitLab.cmd</code> 的启动窗口，等待独立预览加载完成后重新连接。
        </p>
        <p v-else-if="labPort === 18766">
          请在前端目录重新运行 <code>pnpm test:lab</code> 启动测试索引。
        </p>
        <p v-else>
          在 jobfit-retrieval 目录运行
          <code>python -m jobfit_ir serve --port 8766</code> 启动独立示例索引，看到“已载入”后重新连接。
        </p>
        <p class="hint">
          需要 Python 3.11 或更新版本。没有本地快照时会使用虚构岗位。原有的岗位发现可以照常使用。
        </p>
        <p class="error" role="alert">{{ error }}</p>
        <button class="primary" @click="connect"><RefreshCw :size="16" />重新连接</button>
      </template>
    </section>
    <template v-else>
      <section class="surface lab-search">
        <div class="lab-intro row wrap between">
          <div>
            <h1>校招与实习检索</h1>
            <p>
              共 {{ count(info.total) }} 条{{ info.sample ? '虚构示例' : '岗位快照' }}，其中
              {{ count(info.interns) }} 条实习<span v-if="info.latest">
                · 最近观察 {{ info.latest }}</span
              >
            </p>
          </div>
          <span v-if="!info.catalog" class="lab-local"
            ><Boxes :size="15" />{{ info.sample ? '示例数据' : '本机索引'
            }}{{ labPort === 8766 ? ' · 8766' : '' }}</span
          >
        </div>
        <CatalogStatus
          v-if="info.catalog"
          :key="user?.id"
          :batch="info.catalog"
          :refreshing="refreshing"
          :disabled="busy"
          @refresh="connect"
        />
        <form role="search" @submit.prevent="run()">
          <div class="lab-query">
            <Search :size="20" />
            <input
              ref="queryInput"
              v-model="form.query"
              type="search"
              aria-label="检索关键词"
              maxlength="500"
              autocomplete="off"
              placeholder="岗位、技术词或公司，如 Vue 前端 TypeScript"
              @input="filled = false"
            />
            <button type="submit" class="primary" :disabled="busy">
              {{ busy ? '检索中' : '搜索' }}
            </button>
          </div>
          <div class="lab-filters">
            <label
              ><MapPin /><select v-model="form.city" aria-label="工作城市">
                <option value="">全部城市</option>
                <option v-for="c in info.cities" :key="c">{{ c }}</option>
              </select></label
            >
            <label
              ><BriefcaseBusiness /><select v-model="form.kind" aria-label="招聘类型">
                <option value="">全部类型</option>
                <option>实习</option>
                <option>校招</option>
              </select></label
            >
            <label
              ><GraduationCap /><select v-model="form.degree" aria-label="最低学历（精确筛选）">
                <option value="">全部学历</option>
                <option v-for="d in info.degrees" :key="d" :value="d">最低{{ d }}</option>
              </select></label
            >
            <label
              ><ListFilter /><input
                v-model="form.title"
                aria-label="职位名必含词"
                maxlength="80"
                placeholder="职位名必含词"
            /></label>
            <button type="button" class="plain" :disabled="busy" @click="reset">重置</button>
          </div>
          <div class="row wrap">
            <div v-if="ranges.length" class="lab-range" role="group" aria-label="检索范围">
              <button type="button" :disabled="busy" :aria-pressed="!form.change" @click="changeRange()">
                全部岗位
              </button>
              <button
                v-for="range in ranges"
                :key="range"
                type="button"
                :disabled="busy"
                :aria-pressed="form.change === range"
                @click="changeRange(range)"
              >
                {{ rangeNames[range] }}
              </button>
            </div>
            <button
              v-if="selected?.skills.length"
              type="button"
              class="link"
              :disabled="busy"
              @click="fill"
            >
              <FileSearch :size="15" />填入{{ selected.id === 0 ? '示例' : '当前' }}简历技能
            </button>
            <span v-if="filled" class="hint">已填入技能标签，可编辑后搜索。不会发送简历正文。</span>
            <span v-else-if="dirty" class="hint">条件已改动，点击搜索更新结果。</span>
            <span v-else-if="info.openings" class="hint"
              >同公司、同正文的岗位合并显示，可在详情中切换。</span
            >
            <span v-else class="hint">检索在本机完成。相同公司的重复正文只展示一条。</span>
          </div>
        </form>
      </section>
      <section v-if="error" class="surface lab-error row between wrap" role="alert">
        <span>{{ error }}</span>
        <button class="outline" @click="connect">重新连接</button>
      </section>
      <div v-if="results" ref="list" class="lab-output" :aria-busy="busy">
        <div class="lab-results row wrap between">
          <h2>
            <template v-if="applied?.change">{{ rangeNames[applied.change] }} · </template>
            {{ count(results.matches) }} 条结果
            <span
              v-if="
                info.openings && results.matched_records && results.matched_records > results.matches
              "
            >
              · 合并前 {{ count(results.matched_records) }} 条
            </span>
            <span> / {{ count(results.candidates) }} 条候选</span>
          </h2>
          <div class="lab-models" role="group" aria-label="排序算法">
            <button
              v-for="m in models"
              :key="m"
              :disabled="busy"
              :aria-pressed="results.model === m"
              @click="run(1, m)"
            >
              {{ modelNames[m] }}
            </button>
          </div>
        </div>
        <p v-if="results.unknown.length" class="hint lab-unknown">
          索引未收录 {{ results.unknown.join('、') }}
        </p>
        <section v-if="!results.hits.length" class="empty-state surface">
          <div class="empty-icon"><SearchX /></div>
          <h2>没有符合条件的岗位</h2>
          <template v-if="applied?.change">
            <p>可在全部岗位中搜索，保留关键词、城市和其他筛选条件。</p>
            <button class="outline" :disabled="busy" @click="changeRange()">取消批次限制</button>
          </template>
          <template v-else>
            <p>试试简化关键词、去掉职位名限制或放宽城市。</p>
            <button class="outline" :disabled="busy" @click="reset">恢复默认搜索</button>
          </template>
        </section>
        <div v-else class="lab-grid">
          <div class="lab-list">
            <button
              v-for="(hit, i) in results.hits"
              :key="hit.job.id"
              class="surface lab-card"
              :aria-current="index === i"
              @click="choose(i)"
            >
              <b>{{ (results.page - 1) * info.pageSize + i + 1 }}</b>
              <span>
                <strong>{{ hit.job.title }}</strong>
                <span class="lab-meta"
                  >{{ hit.job.company }} · {{ hit.job.kind }} ·
                  {{ hit.job.cities.join(' / ') || '城市未注明' }}</span
                >
                <small
                  ><span v-if="info.openings && hit.group_size && hit.group_size > 1" class="lab-count"
                    >同组 {{ hit.group_size }} 条</span
                  >{{
                    hit.evidence
                      .map((t) => t.token)
                      .slice(0, 5)
                      .join(' · ')
                  }}</small
                >
              </span>
            </button>
            <div v-if="pages > 1" class="lab-pages row between">
              <button
                class="outline"
                aria-label="上一页"
                :disabled="results.page <= 1 || busy || dirty"
                @click="run(results.page - 1)"
              >
                <ChevronLeft :size="18" />
              </button>
              <span>{{ results.page }} / {{ pages }}</span>
              <button
                class="outline"
                aria-label="下一页"
                :disabled="results.page >= pages || busy || dirty"
                @click="run(results.page + 1)"
              >
                <ChevronRight :size="18" />
              </button>
            </div>
          </div>
          <article
            v-if="lead && active && job"
            :key="results.model + ':' + lead.job.id"
            ref="detail"
            class="surface lab-detail"
            tabindex="-1"
            aria-label="检索岗位详情"
          >
            <button class="link lab-back" @click="back"><ArrowLeft :size="15" />回到列表</button>
            <div class="row wrap between">
              <span class="lab-company">{{ job.company }}</span>
              <a v-if="link" :href="link" class="link" target="_blank" rel="noopener noreferrer"
                >查看招聘原文<ExternalLink :size="15"
              /></a>
            </div>
            <h2>{{ job.title }}</h2>
            <p class="lab-brief" aria-live="polite">
              {{ job.kind }} · {{ job.cities.join(' / ') || '城市未注明' }} ·
              {{ job.degree ? '最低' + job.degree : '学历未注明'
              }}<span v-if="job.family"> · {{ job.family }}</span>
            </p>
            <p v-if="info.sample" class="hint">虚构示例，仅供检索演示。</p>
            <p v-else class="hint">
              最后观察 {{ localDate(job.seen) || '未知' }} ·
              {{ job.deadline ? '截止 ' + job.deadline : '截止日未注明' }}。请以招聘原文为准。
            </p>
            <JobOpenings
              v-if="info.openings && applied && lead.group_size && lead.group_size > 1"
              :lead="lead"
              :params="applied"
              :active-id="job.id"
              :page-size="info.pageSize"
              :disabled="!!dirty || busy"
              @select="switchOpening"
            />
            <div class="row wrap lab-actions">
              <RouterLink v-if="boardTarget" class="link" :to="boardTarget">查看匹配与收藏</RouterLink>
              <span
                v-else-if="
                  options?.board &&
                  info.catalog &&
                  !info.sample &&
                  options.board.batch !== info.catalog.id
                "
                class="hint"
              >
                批次已变更，重启主站后可使用这批岗位匹配。
              </span>
              <CompareAction :entry="indexChoice(job, info.sample)" />
              <TrackAction v-if="link && !info.sample" class="lab-track" :target="targetForIndex(job)" />
            </div>
            <ApplicationChecks :job="job" />
            <details class="lab-evidence">
              <summary>
                <span class="row"
                  ><TextSearch :size="18" />{{ modelNames[results.model] }} 得分
                  {{ active.score.toFixed(4) }}</span
                >
                <span class="lab-expand">计算明细</span>
              </summary>
              <div class="lab-table">
                <table>
                  <thead>
                    <tr>
                      <th>检索词</th>
                      <th>命中字段与次数</th>
                      <th>DF</th>
                      <th>IDF</th>
                      <th>词频调整后</th>
                      <th>贡献</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="t in active.evidence" :key="t.token">
                      <th scope="row">{{ t.token }}</th>
                      <td>
                        {{
                          Object.entries(t.fields)
                            .map(([f, n]) => f + ' × ' + n)
                            .join('、')
                        }}
                      </td>
                      <td data-label="DF">{{ t.document_frequency }}</td>
                      <td data-label="IDF">{{ t.idf.toFixed(3) }}</td>
                      <td data-label="调整词频">{{ t.adjusted_tf.toFixed(3) }}</td>
                      <td data-label="贡献">{{ t.contribution.toFixed(4) }}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <p class="hint">
                DF 表示含有该词的岗位数，IDF
                反映它的稀有程度。每个词的贡献相加得到总分。分数只用于同一算法下排序，与简历匹配率分开计算。
              </p>
            </details>
            <div class="row wrap lab-tags">
              <span v-for="t in active.evidence" :key="t.token">{{ t.token }}</span>
            </div>
            <RankComparison
              v-if="info.comparison && applied"
              :params="applied"
              :job-id="job.id"
              :disabled="!!dirty || busy"
              @locate="locate"
            />
            <JobSkills :job="job" />
            <section v-if="job.requirements">
              <h3>任职要求</h3>
              <p>{{ job.requirements }}</p>
            </section>
            <section v-if="job.duties">
              <h3>岗位职责</h3>
              <p>{{ job.duties }}</p>
            </section>
            <p v-if="job.text_seen" class="hint">
              正文记录于 {{ localDate(job.text_seen) }} · 来源为 Job Radar 本地快照
            </p>
            <button class="link lab-back" @click="back"><ArrowLeft :size="15" />回到列表</button>
          </article>
        </div>
      </div>
    </template>
  </div>
</template>
<style src="../styles/lab.css"></style>
