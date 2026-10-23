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
      storage-key="lowcode-custom-api-list"
      column-draggable
      @page-change="handlePageChange"
      @size-change="handleSizeChange"
    >
      <template #toolbar>
        <w-button type="primary" @click="router.push('/lowcode/custom-api/edit')">+ 新增接口</w-button>
      </template>
      <template #method="{ row }">
        <w-tag :type="methodType(row.method)">{{ row.method || 'ALL' }}</w-tag>
      </template>
      <template #is_public="{ row }">
        <w-tag :type="row.is_public === 1 ? 'warning' : 'info'">{{ row.is_public === 1 ? '公开' : '登录' }}</w-tag>
      </template>
      <template #status="{ row }">
        <w-tag :type="row.status === 1 ? 'success' : 'danger'">{{ row.status === 1 ? '启用' : '禁用' }}</w-tag>
      </template>
      <template #action="{ row }">
        <w-space>
          <w-button size="small" @click="router.push(`/lowcode/custom-api/edit/${row.id}`)">编辑</w-button>
          <w-button size="small" @click="handleTest(row)">测试</w-button>
          <w-button size="small" @click="openVersionDrawer(row)">版本</w-button>
          <w-button size="small" type="danger" @click="handleDelete(row)">删除</w-button>
        </w-space>
      </template>
    </w-crud-table>

    <w-drawer v-model="versionVisible" title="接口版本管理" size="680">
      <custom-api-version-panel :api-id="versionApiId" @rollback="loadData" />
    </w-drawer>

    <w-dialog v-model="testVisible" title="测试结果" width="620">
      <w-alert v-if="testResult?.code === 200 || testResult?.success" type="success" title="执行成功" />
      <w-alert v-else type="error" :title="testResult?.message || '执行失败'" />
      <pre v-if="testResult" class="test-sample">{{ JSON.stringify(testResult, null, 2) }}</pre>
      <template #footer>
        <w-button @click="testVisible = false">关闭</w-button>
      </template>
    </w-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import * as customApiApi from '@/api/customApi'
import CustomApiVersionPanel from './CustomApiVersionPanel.vue'
import { confirmDialog } from '@/utils/confirm'

const router = useRouter()
const apis = ref<any[]>([])
const total = ref(0)
const query = reactive({ page: 1, pageSize: 10 })
// 后端接口暂不支持分页，返回全量数据，这里在前端做分页切片
const pagedList = computed(() =>
  apis.value.slice((query.page - 1) * query.pageSize, query.page * query.pageSize)
)
const testVisible = ref(false)
const testResult = ref<any>(null)
const versionVisible = ref(false)
const versionApiId = ref<string>('')

const columns = [
  { prop: 'code', label: '编码' },
  { prop: 'name', label: '名称' },
  { prop: 'method', label: '方法', width: 90 },
  { prop: 'path', label: '路径' },
  { prop: 'is_public', label: '访问', width: 90 },
  { prop: 'status', label: '状态', width: 90 },
  { prop: 'action', label: '操作', width: 220, fixed: 'right' }
]

const methodTypeMap: Record<string, string> = {
  GET: 'primary',
  POST: 'success',
  PUT: 'warning',
  DELETE: 'danger',
  ALL: 'info'
}

function methodType(method?: string) {
  return methodTypeMap[(method || 'ALL').toUpperCase()] || 'info'
}

onMounted(() => loadData())

async function loadData() {
  apis.value = await customApiApi.getCustomApis()
  total.value = apis.value.length
}

function handlePageChange(page: number) {
  query.page = page
}

function handleSizeChange(size: number) {
  query.pageSize = size
  query.page = 1
}

async function handleTest(row: any) {
  try {
    testResult.value = await customApiApi.testCustomApi(row.id, {
      query: {},
      body: {},
      params: {}
    })
  } catch (error: any) {
    testResult.value = { code: 500, message: error.message || '测试失败' }
  }
  testVisible.value = true
}

async function handleDelete(row: any) {
  if (await confirmDialog(`确定删除接口 ${row.name} 吗？`)) {
    await customApiApi.deleteCustomApi(row.id)
    await loadData()
  }
}

function openVersionDrawer(row: any) {
  versionApiId.value = row.id
  versionVisible.value = true
}
</script>

<style scoped>
.list-page { padding: 8px; }
.test-sample { margin-top: 12px; padding: 8px; background: #f5f5f5; border: 1px solid #ddd; max-height: 400px; overflow: auto; font-size: 12px; }
</style>
