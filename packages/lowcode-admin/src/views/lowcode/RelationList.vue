<template>
  <div class="list-page">
    <w-crud-table
      :data="pagedList"
      :columns="columns"
      :query="query"
      :total="total"
      :current-page="query.page"
      :page-size="query.pageSize"
      :searchable="false"
      storage-key="lowcode-relation-list"
      column-draggable
      @page-change="handlePageChange"
      @size-change="handleSizeChange"
    >
      <template #toolbar>
        <w-button type="primary" @click="openEditor()">+ 新增关系</w-button>
      </template>
      <template #relation_type="{ row }">
        <w-tag :type="relationTypeType(row.relation_type)">{{ relationTypeText(row.relation_type) }}</w-tag>
      </template>
      <template #status="{ row }">
        <w-tag :type="row.status === 1 ? 'success' : 'danger'">{{ row.status === 1 ? '启用' : '禁用' }}</w-tag>
      </template>
      <template #action="{ row }">
        <w-space>
          <w-button size="small" @click="openEditor(row)">编辑</w-button>
          <w-button size="small" type="danger" @click="handleDelete(row)">删除</w-button>
        </w-space>
      </template>
    </w-crud-table>

    <relation-editor v-model="editorVisible" :data="currentRow" @saved="loadData" />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import * as relationApi from '@/api/relation'
import RelationEditor from './RelationEditor.vue'
import { confirmDialog } from '@/utils/confirm'

const relations = ref<any[]>([])
const total = ref(0)
const query = reactive({ page: 1, pageSize: 10 })
const editorVisible = ref(false)
const currentRow = ref<any>(null)

// 后端接口暂不支持分页，一次性返回全量数据，这里在前端做分页切片
const pagedList = computed(() =>
  relations.value.slice((query.page - 1) * query.pageSize, query.page * query.pageSize)
)

const columns = [
  { prop: 'code', label: '编码' },
  { prop: 'name', label: '名称' },
  { prop: 'source_model', label: '源模型' },
  { prop: 'target_model', label: '目标模型' },
  { prop: 'relation_type', label: '关系类型', width: 110 },
  { prop: 'source_field', label: '源字段', width: 110 },
  { prop: 'target_field', label: '目标字段', width: 110 },
  { prop: 'status', label: '状态', width: 90 },
  { prop: 'action', label: '操作', width: 180, fixed: 'right' }
]

const relationTypeMap: Record<string, { text: string; type: string }> = {
  belongsTo: { text: '多对一', type: 'primary' },
  hasMany: { text: '一对多', type: 'success' },
  manyToMany: { text: '多对多', type: 'warning' }
}

function relationTypeText(type?: string) {
  return relationTypeMap[type || 'belongsTo']?.text || type
}

function relationTypeType(type?: string) {
  return relationTypeMap[type || 'belongsTo']?.type || 'info'
}

onMounted(() => loadData())

async function loadData() {
  relations.value = await relationApi.getRelations()
  total.value = relations.value.length
}

// 纯前端分页，翻页无需重新请求
function handlePageChange(page: number) {
  query.page = page
}

function handleSizeChange(size: number) {
  query.pageSize = size
  query.page = 1
}

function openEditor(row?: any) {
  currentRow.value = row || null
  editorVisible.value = true
}

async function handleDelete(row: any) {
  if (await confirmDialog(`确定删除关系 ${row.name} 吗？`)) {
    await relationApi.deleteRelation(row.id)
    await loadData()
  }
}
</script>

<style scoped>
.list-page { padding: 8px; }
</style>
