<script setup lang="ts">
import { computed, ref } from 'vue'
import { BookOpenCheck, CornerDownRight, ExternalLink } from 'lucide-vue-next'
import quality from '../review/quality.json'
import Modal from './Modal.vue'

defineEmits<{ close: [] }>()
const versions = [...quality.versions].sort(
  (a, b) =>
    Number(b.number === quality.published) - Number(a.number === quality.published) ||
    b.number - a.number,
)
const chosen = ref(quality.published)
const selected = computed(() => versions.find((v) => v.number === chosen.value)!)
const example = computed(() =>
  [6, 9].includes(chosen.value)
    ? {
        title: '做过 AI 功能，能证明用 AI 编程吗？',
        job: '能够使用 AI 编程工具辅助编写代码。',
        cv: '我为文档平台开发了 AI 问答功能，接入模型生成文档摘要。',
        note:
          '第 ' +
          chosen.value +
          ' 版把开发 AI 产品当作使用编程工具的线索。这句话没有交代编程工具，应该标为“暂未找到依据”。',
      }
    : chosen.value === 8
      ? {
          title: '只有一句话，也能说明用过工具吗？',
          job: '能完成 Git 版本管理。',
          cv: '用 Git 维护版本。',
          note: '原句交代了工具和操作。第 8 版第一轮只判为“有相关线索”，第二轮才识别为“有实践描述”。这仍不足以推断熟练程度。',
        }
      : {
          title: '计划学习，能算部署经验吗？',
          job: '有 Kubernetes 集群部署经验优先。',
          cv: '下学期准备学习容器编排。',
          note:
            chosen.value === 7
              ? '第 7 版引用了这条计划。简历没有说明具体工具，应标为“暂未找到依据”。'
              : '第 10 版会核对工具及其别名。这里没有写明 Kubernetes 或 K8s，不能把学习计划当成部署经验。',
        },
)
</script>

<template>
  <Modal title="AI 对照评测" wide @close="$emit('close')">
    <section class="quality">
      <p>
        用同一组
        {{
          quality.cases
        }}
        份虚构材料各跑两轮，核对岗位要求、简历引用、判断和修改建议。查看结果不会发送你的材料。
      </p>
      <div class="versions" role="group" aria-label="选择评测版本">
        <button
          v-for="v in versions"
          :key="v.number"
          :aria-pressed="chosen === v.number"
          @click="chosen = v.number"
        >
          第 {{ v.number }} 版
        </button>
      </div>
      <section aria-live="polite" aria-atomic="true">
        <div class="summary">
          <p>
            {{ chosen === quality.published ? '发布版' : chosen >= 8 ? '实验版' : '对照版' }} ·
            两轮都通过
          </p>
          <strong
            >{{ selected.both }} <small>/ {{ quality.cases }}</small></strong
          >
        </div>
        <table :aria-label="'第 ' + chosen + ' 版的逐轮结果'">
          <thead>
            <tr>
              <th scope="col">检查项</th>
              <th scope="col">第一轮</th>
              <th scope="col">第二轮</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <th scope="row">整份通过</th>
              <td v-for="(r, i) in selected.rounds" :key="i">{{ r.complete }} / {{ quality.cases }}</td>
            </tr>
            <tr>
              <th scope="row">判断和引用都正确</th>
              <td v-for="(r, i) in selected.rounds" :key="i">
                {{ r.decisions }} / {{ quality.checks }}
              </td>
            </tr>
            <tr>
              <th scope="row">修改建议符合预期</th>
              <td v-for="(r, i) in selected.rounds" :key="i">{{ r.actions }} / {{ quality.actions }}</td>
            </tr>
            <tr>
              <th scope="row">误认作本人实践</th>
              <td v-for="(r, i) in selected.rounds" :key="i">{{ r.overclaims }} 项</td>
            </tr>
          </tbody>
        </table>
        <p v-if="selected.transfer" class="extra">
          另测 {{ quality.additional }} 份学习计划和实际操作案例，单轮通过
          {{ selected.transfer.complete }} 份。未计入上表。
        </p>
        <div class="example">
          <h3><BookOpenCheck :size="17" />{{ example.title }}</h3>
          <p><b>岗位</b>{{ example.job }}</p>
          <p><b>简历</b>{{ example.cv }}</p>
          <p><CornerDownRight :size="15" />{{ example.note }}</p>
        </div>
      </section>
      <p>
        只有
        {{ quality.actions }} 项预先标注了可接受的修改动作。样本结果不能代表你的简历，请逐条核对原句。
      </p>
      <footer>
        <span :title="selected.digest">{{ quality.model }} · {{ selected.digest.slice(0, 8) }}</span>
        <a
          href="https://github.com/BuiltByChance/jobfit/blob/main/docs/ai-quality.md"
          target="_blank"
          rel="noopener noreferrer"
          >评测方法和记录<ExternalLink :size="13"
        /></a>
      </footer>
    </section>
  </Modal>
</template>

<style scoped>
.quality {
  font-size: 13px;
  color: var(--body);
  line-height: 1.7;
  font-variant-numeric: tabular-nums;
}
.versions,
.summary,
footer,
footer a,
h3 {
  display: flex;
  align-items: center;
  gap: 6px;
}
.versions {
  margin: 16px 0 10px;
  background: var(--faint);
  padding: 4px;
  border-radius: 11px;
}
.versions button {
  flex: 1;
  border: 0;
  padding: 8px 0;
  border-radius: 8px;
  color: var(--body);
  font-size: 14px;
  background: transparent;
  font-weight: 600;
}
.versions button[aria-pressed='true'] {
  background: white;
  color: var(--primary);
  box-shadow: 0 1px 6px #304a7120;
}
.summary {
  justify-content: space-between;
  color: var(--ink);
  font-size: 15px;
  font-weight: 600;
}
strong {
  font-size: 24px;
  color: var(--primary);
}
strong small {
  font-size: 15px;
  color: var(--muted);
}
table {
  width: 100%;
  min-width: 0;
  border-collapse: collapse;
  font-size: inherit;
}
th,
td {
  padding: 6px;
  text-align: right;
  border-bottom: 1px solid var(--hairline);
}
td {
  white-space: nowrap;
}
th:first-child {
  text-align: left;
}
thead {
  color: var(--muted);
}
tbody th {
  background: transparent;
  font-weight: 500;
}
.extra {
  margin-top: 8px;
}
.example {
  background: #f3f7ff;
  border-radius: 12px;
  padding: 12px 16px;
  margin: 14px 0;
}
h3 {
  color: var(--ink);
  font-size: 14px;
  margin: 0 0 6px;
}
.example b {
  margin-right: 10px;
}
.example p:last-child {
  display: flex;
  gap: 6px;
  margin-top: 6px;
  color: #285399;
}
.example svg {
  flex: none;
}
.example p svg {
  margin-top: 4px;
}
footer {
  justify-content: space-between;
  flex-wrap: wrap;
  margin-top: 10px;
  color: var(--muted);
  font-size: 12px;
}
footer a {
  color: var(--primary);
}
@media (max-width: 460px) {
  .versions {
    gap: 2px;
    margin-top: 10px;
  }
  .versions button {
    font-size: 12px;
    white-space: nowrap;
  }
  th,
  td {
    padding: 6px 3px;
  }
  .example {
    padding: 10px 12px;
  }
}
</style>
