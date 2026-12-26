<script setup lang="ts">
import { ref } from 'vue'
import { ChevronDown } from 'lucide-vue-next'

const open = ref(false)
</script>

<template>
  <aside class="preview-note" aria-label="临时演示">
    <div class="row between wrap">
      <p>
        <strong>临时演示</strong>　请只用虚构资料。停止演示服务后，账号、简历、收藏和投递记录都会清空。
      </p>
      <button
        type="button"
        class="link"
        :aria-expanded="open"
        aria-controls="tour-instructions"
        @click="open = !open"
      >
        {{ open ? '收起演练步骤' : '查看演练步骤' }}
        <ChevronDown :size="16" :class="{ open }" />
      </button>
    </div>
    <ol v-show="open" id="tour-instructions">
      <li>打开「登录 / 注册」，点「填写练习资料」，再点「注册并登录」。已有演示账号时可以直接登录。</li>
      <li>
        收藏云帆科技的 Java 后端岗，记下 90%
        的匹配度。把它和极光智联的后端岗加入对比，再切到「自建岗位」加入实习岗。
      </li>
      <li>
        在「我的简历」点「从示例创建」，再点「载入练习简历」。核对原句，只加入 Docker，点「保存并匹配」。
      </li>
      <li>
        在「我的收藏」点「对比简历」，核对 Docker
        和两版分差。再打开岗位对比，核对实习岗每周到岗天数，决定是否记录进度。
      </li>
    </ol>
  </aside>
</template>

<style scoped>
.preview-note .link {
  color: #13574d;
  flex-shrink: 0;
  font-weight: 600;
  min-height: 26px;
}
.open {
  transform: rotate(180deg);
}
ol {
  border-top: 1px solid #c8e6de;
  margin: 8px 0 3px;
  padding: 10px 0 0 1.4em;
  line-height: 1.75;
}
li + li {
  margin-top: 5px;
}
li::marker {
  font-weight: bold;
}
</style>
