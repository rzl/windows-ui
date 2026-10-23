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
      storage-key="system-role-list"
      column-draggable
      @page-change="handlePageChange"
      @size-change="handleSizeChange"
    >
      <template #toolbar>
        <w-button v-if="auth.hasPermission('role:create')" type="primary" @click="openDialog()">+ 新增</w-button>
      </template>
      <template #status="{ row }">
        <w-tag :type="row.status === 1 ? 'success' : 'danger'">{{ row.status === 1 ? '启用' : '禁用' }}</w-tag>
      </template>
      <template #action="{ row }">
        <w-space>
          <w-button v-if="auth.hasPermission('role:edit')" size="small" @click="openDialog(row)">编辑</w-button>
          <w-button v-if="auth.hasPermission('role:delete')" size="small" type="danger" @click="handleDelete(row)">删除</w-button>
        </w-space>
      </template>
    </w-crud-table>

    <w-dialog v-model="dialogVisible" title="角色" width="560">
      <w-form :model="formModel">
        <w-form-item label="角色名称">
          <w-input v-model="formModel.name" />
        </w-form-item>
        <w-form-item label="角色编码">
          <w-input v-model="formModel.code" :disabled="!!formModel.id" />
        </w-form-item>
        <w-form-item label="描述">
          <w-input v-model="formModel.description" type="textarea" />
        </w-form-item>
        <w-form-item label="状态">
          <w-switch v-model="formModel.status" active-text="启用" inactive-text="禁用" />
        </w-form-item>
        <w-form-item label="权限">
          <w-tabs v-model="permissionTab" :tabs="[{ label: '菜单权限' }, { label: '应用授权' }, { label: '数据权限' }]">
            <template #default="{ active }">
              <div v-if="active === 0" class="permission-tree">
                <div v-for="menu in menuTree" :key="menu.id" class="permission-group">
                  <w-checkbox
                    v-model="selectedPermissions"
                    :label="menu.permission"
                    :disabled="!menu.permission"
                  >
                    {{ menu.title }}
                  </w-checkbox>
                  <div v-if="menu.children?.length" class="permission-children">
                    <w-checkbox
                      v-for="child in menu.children"
                      :key="child.id"
                      v-model="selectedPermissions"
                      :label="child.permission"
                      :disabled="!child.permission"
                    >
                      {{ child.title }}
                    </w-checkbox>
                  </div>
                </div>
              </div>
              <div v-if="active === 1" class="app-auth-tree">
                <div v-if="!appList.length" class="empty-tip">暂无可用应用</div>
                <div v-else class="app-list">
                  <w-checkbox
                    v-for="app in appList"
                    :key="app.id"
                    v-model="selectedApps"
                    :label="app.id"
                  >
                    {{ app.name }}
                  </w-checkbox>
                </div>
              </div>
              <div v-if="active === 2" class="data-permission-tree">
                <div v-if="!dataPermissionList.length" class="empty-tip">暂无数据权限规则</div>
                <div v-else class="data-permission-list">
                  <w-checkbox
                    v-for="rule in dataPermissionList"
                    :key="rule.id"
                    v-model="selectedDataPermissions"
                    :label="rule.id"
                  >
                    {{ rule.name }}（{{ rule.model_code }} / {{ rule.scope }}）
                  </w-checkbox>
                </div>
              </div>
            </template>
          </w-tabs>
        </w-form-item>
      </w-form>
      <template #footer>
        <w-button @click="closeDialog">取消</w-button>
        <w-button type="primary" @click="handleSave">确定</w-button>
      </template>
    </w-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { useAuthStore } from '@/stores/auth'
import * as roleApi from '@/api/role'
import * as menuApi from '@/api/menu'
import * as appApi from '@/api/app'
import * as dataPermissionApi from '@/api/dataPermission'
import { confirmDialog } from '@/utils/confirm'

const auth = useAuthStore()
const list = ref<any[]>([])
const total = ref(0)
const query = reactive({ page: 1, pageSize: 10 })
const menuTree = ref<any[]>([])
const appList = ref<any[]>([])
const dataPermissionList = ref<any[]>([])
const dialogVisible = ref(false)
const formModel = reactive<any>({})
const selectedPermissions = ref<string[]>([])
const selectedApps = ref<string[]>([])
const selectedDataPermissions = ref<string[]>([])
const permissionTab = ref(0)

const columns = [
  { prop: 'name', label: '角色名称' },
  { prop: 'code', label: '角色编码' },
  { prop: 'description', label: '描述' },
  { prop: 'status', label: '状态' },
  { prop: 'action', label: '操作', width: 140, fixed: 'right' }
]

onMounted(() => {
  loadData()
  loadMenus()
  loadApps()
  loadDataPermissions()
})

async function loadData() {
  list.value = await roleApi.getRoles()
  // 接口返回全量角色数据，后端暂不支持分页，这里在前端做分页切片
  total.value = list.value.length
}

// 前端客户端分页：仅对全量列表做切片，无需重新请求
const pagedList = computed(() =>
  list.value.slice((query.page - 1) * query.pageSize, query.page * query.pageSize)
)

function handlePageChange(page: number) {
  query.page = page
}

function handleSizeChange(size: number) {
  query.pageSize = size
  query.page = 1
}

async function loadMenus() {
  menuTree.value = await menuApi.getMenuTree()
}

async function loadApps() {
  appList.value = await appApi.getApps()
}

async function loadDataPermissions() {
  const res = await dataPermissionApi.getDataPermissions({ page: 1, pageSize: 1000 })
  dataPermissionList.value = res.list
}

function openDialog(row?: any) {
  Object.keys(formModel).forEach((k) => delete formModel[k])
  selectedPermissions.value = []
  selectedApps.value = []
  selectedDataPermissions.value = []
  permissionTab.value = 0
  if (row) {
    Object.assign(formModel, JSON.parse(JSON.stringify(row)))
    formModel.status = row.status === 1
    selectedPermissions.value = row.permissions || []
    selectedApps.value = row.appIds || []
    selectedDataPermissions.value = row.dataPermissionIds || []
  } else {
    formModel.status = true
  }
  dialogVisible.value = true
}

function closeDialog() {
  dialogVisible.value = false
}

async function handleSave() {
  const data = JSON.parse(JSON.stringify(formModel))
  data.status = data.status ? 1 : 0
  data.permissions = selectedPermissions.value.filter(Boolean)
  data.appIds = selectedApps.value
  data.dataPermissionIds = selectedDataPermissions.value
  if (data.id) {
    await roleApi.updateRole(data.id, data)
  } else {
    await roleApi.createRole(data)
  }
  closeDialog()
  await loadData()
}

async function handleDelete(row: any) {
  if (await confirmDialog(`确定删除角色 ${row.name} 吗？`)) {
    await roleApi.deleteRole(row.id)
    await loadData()
  }
}
</script>

<style scoped>
.list-page { padding: 8px; }
.permission-tree { max-height: 300px; overflow-y: auto; border: 1px solid #d4d0c8; padding: 8px; }
.permission-group { margin-bottom: 8px; }
.permission-children { padding-left: 20px; display: flex; flex-wrap: wrap; gap: 8px; margin-top: 4px; }
.app-auth-tree { max-height: 300px; overflow-y: auto; border: 1px solid #d4d0c8; padding: 8px; }
.app-list { display: flex; flex-wrap: wrap; gap: 12px; }
.data-permission-tree { max-height: 300px; overflow-y: auto; border: 1px solid #d4d0c8; padding: 8px; }
.data-permission-list { display: flex; flex-wrap: wrap; gap: 12px; }
.empty-tip { color: #999; padding: 16px 0; text-align: center; }
</style>
