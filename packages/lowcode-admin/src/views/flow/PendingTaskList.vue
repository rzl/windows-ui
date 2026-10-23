<template>
  <div class="list-page">
    <w-crud-table
      :data="pagedTasks"
      :columns="columns"
      :query="query"
      :total="total"
      :current-page="query.page"
      :page-size="query.pageSize"
      :searchable="false"
      storage-key="flow-pending-task-list"
      column-draggable
      @page-change="handlePageChange"
      @size-change="handleSizeChange"
    >
      <template #action="{ row }">
        <w-space>
          <w-button size="small" @click="openDetail(row)">详情</w-button>
          <w-button size="small" type="primary" @click="handleApprove(row)">通过</w-button>
          <w-button size="small" type="danger" @click="handleReject(row)">驳回</w-button>
          <w-button size="small" @click="handleTransfer(row)">转办</w-button>
          <w-button size="small" @click="handleUrge(row)">催办</w-button>
        </w-space>
      </template>
    </w-crud-table>

    <w-dialog v-model="detailVisible" title="审批详情" width="700">
      <w-tabs v-model="activeTab">
        <w-tab-pane label="业务数据" name="data">
          <w-descriptions v-if="businessData" :items="businessDataItems" :column="2" border />
          <w-empty v-else description="暂无业务数据" />
        </w-tab-pane>
        <w-tab-pane label="流程轨迹" name="trace">
          <w-timeline v-if="traceData?.tasks?.length" :items="traceItems" />
          <w-empty v-else description="暂无流程轨迹" />
        </w-tab-pane>
      </w-tabs>
      <template #footer>
        <w-button @click="closeDetail">关闭</w-button>
        <w-button type="primary" @click="handleApprove(currentTask)">通过</w-button>
        <w-button type="danger" @click="handleReject(currentTask)">驳回</w-button>
        <w-button @click="handleTransfer(currentTask)">转办</w-button>
        <w-button @click="handleUrge(currentTask)">催办</w-button>
        <w-button type="danger" @click="handleTerminate(currentTask)">强制终止</w-button>
      </template>
    </w-dialog>

    <w-dialog v-model="dialogVisible" title="审批意见" width="400">
      <w-form :model="commentForm">
        <w-form-item label="审批意见">
          <w-input v-model="commentForm.comment" type="textarea" />
        </w-form-item>
      </w-form>
      <template #footer>
        <w-button @click="closeDialog">取消</w-button>
        <w-button type="primary" @click="confirmAction">确定</w-button>
      </template>
    </w-dialog>

    <w-dialog v-model="transferDialogVisible" title="转办任务" width="420">
      <w-form :model="transferForm">
        <w-form-item label="转交给">
          <w-select v-model="transferForm.targetUserId" :options="userOptions" placeholder="选择用户" />
        </w-form-item>
      </w-form>
      <template #footer>
        <w-button @click="closeTransferDialog">取消</w-button>
        <w-button type="primary" @click="confirmTransfer">确定</w-button>
      </template>
    </w-dialog>

    <w-dialog v-model="terminateDialogVisible" title="强制终止流程" width="420">
      <w-form :model="terminateForm">
        <w-form-item label="终止原因" required>
          <w-input v-model="terminateForm.reason" type="textarea" placeholder="请填写强制终止原因" />
        </w-form-item>
      </w-form>
      <template #footer>
        <w-button @click="closeTerminateDialog">取消</w-button>
        <w-button type="danger" @click="confirmTerminate">确定终止</w-button>
      </template>
    </w-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import * as flowApi from '@/api/flow'
import * as lowcodeApi from '@/api/lowcode'
import * as monitorApi from '@/api/monitor'
import * as userApi from '@/api/user'
import { toastError, toastSuccess, toastWarning } from '@/utils/toast'
import { confirmDialog } from '@/utils/confirm'

const tasks = ref<any[]>([])
const total = ref(0)
const query = reactive({ page: 1, pageSize: 10 })
const dialogVisible = ref(false)
const detailVisible = ref(false)
const transferDialogVisible = ref(false)
const terminateDialogVisible = ref(false)
const commentForm = reactive({ comment: '' })
const currentTask = ref<any>(null)
const currentAction = ref<'approve' | 'reject'>('approve')
const transferForm = reactive({ targetUserId: undefined as string | undefined })
const terminateForm = reactive({ reason: '' })
const userOptions = ref<any[]>([])
const activeTab = ref('data')
const businessData = ref<any>(null)
const traceData = ref<any>(null)

const columns = [
  { prop: 'flow_name', label: '流程名称' },
  { prop: 'model_code', label: '业务模型' },
  { prop: 'business_key', label: '业务主键' },
  { prop: 'node_name', label: '当前节点' },
  { prop: 'delegated_from_name', label: '委托来源' },
  { prop: 'create_time', label: '创建时间' },
  { prop: 'action', label: '操作', width: 260, fixed: 'right' }
]

const businessDataItems = computed(() => {
  if (!businessData.value) return []
  return Object.entries(businessData.value)
    .filter(([key]) => !['id', 'create_by', 'update_by', 'dept_id', 'create_time', 'update_time', '__flow_status', '__flow_task_id'].includes(key))
    .map(([label, value]) => ({ label, value: value === null || value === undefined ? '' : String(value) }))
})

const traceItems = computed(() => {
  if (!traceData.value?.tasks?.length) return []
  return traceData.value.tasks.map((t: any) => ({
    time: t.updateTime || t.createTime || '',
    title: t.nodeName,
    content: formatTraceDesc(t),
    color: t.status === 'pending' ? '#e6a23c' : t.status === 'approved' ? '#67c23a' : t.status === 'rejected' ? '#f56c6c' : '#909399'
  }))
})

function formatTraceDesc(task: any) {
  const parts: string[] = []
  if (task.status === 'pending') {
    parts.push('待审批')
  } else if (task.status === 'approved') {
    parts.push(`审批通过${task.operatorName ? ` - ${task.operatorName}` : ''}`)
  } else if (task.status === 'rejected') {
    parts.push(`已驳回${task.operatorName ? ` - ${task.operatorName}` : ''}`)
  } else if (task.status === 'cc') {
    parts.push('抄送')
  } else if (task.status === 'terminated') {
    parts.push('已终止')
  } else if (task.status === 'cancelled') {
    parts.push('已取消（会签已由他人完成或流程已流转）')
  }
  if (task.transferredFrom) parts.push(`由用户 #${task.transferredFrom} 转办`)
  if (task.delegatedFrom) parts.push(`受用户 #${task.delegatedFrom} 委托代处理`)
  if (task.urgeCount) parts.push(`催办 ${task.urgeCount} 次`)
  if (task.comment) parts.push(`意见：${task.comment}`)
  return parts.join(' · ')
}

onMounted(async () => {
  await loadData()
  await loadUsers()
})

async function loadData() {
  // 后端接口暂不支持分页，一次性返回全量数据，这里在前端做分页切片
  tasks.value = await flowApi.getPendingTasks()
  total.value = tasks.value.length
}

// 前端分页切片，纯前端分页无需重新请求
const pagedTasks = computed(() =>
  tasks.value.slice((query.page - 1) * query.pageSize, query.page * query.pageSize)
)

function handlePageChange(page: number) {
  query.page = page
}

function handleSizeChange(size: number) {
  query.pageSize = size
  query.page = 1
}

async function loadUsers() {
  const result = await userApi.getUsers({ page: 1, pageSize: 1000, status: 1 })
  userOptions.value = result.list.map((u: any) => ({ label: u.username, value: u.id }))
}

async function openDetail(row: any) {
  currentTask.value = row
  activeTab.value = 'data'
  businessData.value = null
  traceData.value = null
  detailVisible.value = true

  try {
    const [detail, trace] = await Promise.all([
      lowcodeApi.getDynamicDetail(row.model_code, row.business_key),
      flowApi.getFlowTrace(row.business_key)
    ])
    businessData.value = detail
    traceData.value = trace
  } catch (error: any) {
    toastError(error.message || '加载详情失败')
  }
}

function closeDetail() {
  detailVisible.value = false
}

function handleApprove(row: any) {
  currentTask.value = row
  currentAction.value = 'approve'
  commentForm.comment = ''
  dialogVisible.value = true
}

function handleReject(row: any) {
  currentTask.value = row
  currentAction.value = 'reject'
  commentForm.comment = ''
  dialogVisible.value = true
}

function closeDialog() {
  dialogVisible.value = false
}

function handleTransfer(row: any) {
  currentTask.value = row
  transferForm.targetUserId = undefined
  transferDialogVisible.value = true
}

function closeTransferDialog() {
  transferDialogVisible.value = false
}

async function confirmTransfer() {
  if (!currentTask.value || !transferForm.targetUserId) {
    toastWarning('请选择转办目标用户')
    return
  }
  await flowApi.transferTask(currentTask.value.id, transferForm.targetUserId)
  closeTransferDialog()
  closeDetail()
  await loadData()
}

async function handleUrge(row: any) {
  if (!(await confirmDialog('确定催办该任务吗？'))) return
  await flowApi.urgeTask(row.id)
  toastSuccess('催办成功')
}

function handleTerminate(row: any) {
  currentTask.value = row
  terminateForm.reason = ''
  terminateDialogVisible.value = true
}

function closeTerminateDialog() {
  terminateDialogVisible.value = false
}

async function confirmTerminate() {
  if (!currentTask.value || !terminateForm.reason.trim()) {
    toastWarning('请填写终止原因')
    return
  }
  await flowApi.terminateInstance(currentTask.value.instance_id, terminateForm.reason)
  closeTerminateDialog()
  closeDetail()
  await loadData()
  toastSuccess('流程已强制终止')
}

async function confirmAction() {
  if (!currentTask.value) return
  try {
    if (currentAction.value === 'approve') {
      await flowApi.approveTask(currentTask.value.id, commentForm.comment)
    } else {
      await flowApi.rejectTask(currentTask.value.id, commentForm.comment)
    }
    // 将对应的待办消息标为已读
    try {
      await monitorApi.markMessageReadByBusinessKey('flow', String(currentTask.value.id))
    } catch (e) {
      // 不影响主流程
    }
    closeDialog()
    closeDetail()
    await loadData()
  } catch (error: any) {
    toastError(error.message || '操作失败')
  }
}
</script>

<style scoped>
.list-page { padding: 8px; }
</style>
