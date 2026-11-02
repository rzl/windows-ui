<template>
  <div>
    <w-dialog :model-value="visible" title="布局配置" width="720" @update:model-value="handleVisibleChange">
      <div class="layout-list-toolbar">
        <w-space>
          <w-button type="primary" size="small" @click="openCreateDialog">+ 新建布局</w-button>
          <w-dropdown size="small" trigger-text="按关联生成布局" :items="templateItems" @command="generateFromRelations" />
        </w-space>
        <span class="layout-list-hint">生效的布局在业务页面渲染；无生效布局时按「默认子表」开关回落</span>
      </div>
      <w-table :data="list" :columns="columns" stripe border :pagination="false">
        <template #isActive="{ row }">
          <w-tag v-if="row.is_active === 1" type="success">生效中</w-tag>
          <w-tag v-else type="info">未生效</w-tag>
        </template>
        <template #action="{ row }">
          <w-space>
            <w-button size="small" @click="openDesigner(row)">编辑</w-button>
            <w-button v-if="row.is_active !== 1" size="small" type="primary" @click="activate(row)">设为生效</w-button>
            <w-button size="small" @click="copyRow(row)">复制</w-button>
            <w-button size="small" type="danger" @click="removeRow(row)">删除</w-button>
          </w-space>
        </template>
      </w-table>

      <template #footer>
        <w-button @click="handleVisibleChange(false)">关闭</w-button>
      </template>
    </w-dialog>

    <!-- 新建布局弹框：编辑名称 + 选择布局类型，确认后生成 -->
    <w-dialog v-model="createVisible" title="新建布局" width="480">
      <w-form :model="createForm">
        <w-form-item label="布局名称" required>
          <w-input v-model="createForm.name" placeholder="请输入布局名称" />
        </w-form-item>
        <w-form-item label="布局类型" required>
          <w-select v-model="createForm.template" :options="createTemplateOptions" />
        </w-form-item>
      </w-form>
      <template #footer>
        <w-button @click="createVisible = false">取消</w-button>
        <w-button type="primary" :disabled="creating" @click="confirmCreate">{{ creating ? '生成中…' : '确定' }}</w-button>
      </template>
    </w-dialog>

    <!-- 布局设计器：打开时隐藏列表弹窗，关闭后恢复 -->
    <form-layout-designer-dialog
      v-model:visible="designerVisible"
      :layout="designerLayout"
      :form-fields="formFields"
      :models="models"
      :behavior="behavior"
      @save="handleDesignerSave"
    />
  </div>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'
import * as lowcodeApi from '@/api/lowcode'
import * as relationApi from '@/api/relation'
import { buildDefaultLayout } from '@/utils/subtable'
import { confirmDialog } from '@/utils/confirm'
import { toastSuccess, toastWarning } from '@/utils/toast'
import FormLayoutDesignerDialog from '@/components/form-layout-designer/FormLayoutDesignerDialog.vue'
import type { FormLayoutFieldMeta } from '@/components/form-layout-designer/context'

defineOptions({ name: 'FormLayoutListDialog' })

const props = defineProps<{
  visible: boolean
  modelId: string
  modelCode: string
  /** 表单字段元数据，供设计器上下文与按关联生成使用 */
  formFields: FormLayoutFieldMeta[]
  /** 关联模型选项（子表配置下拉用） */
  models?: { label: string; value: string }[]
  /** 字段行为配置读写（透传给布局设计器属性面板） */
  behavior?: {
    get(field: string, key: string): any
    set(field: string, key: string, value: any): void
    options?: {
      formTypes?: { label: string; value: string }[]
      validationRules?: { label: string; value: string }[]
      codingRules?: { label: string; value: string }[]
    }
  }
}>()

const emit = defineEmits<{
  (e: 'update:visible', value: boolean): void
  (e: 'active-changed'): void
}>()

const templateItems = [
  { label: '布局1：子表 Tab 切换', value: 'tabs-sub' },
  { label: '布局2：主表子表 Tab 切换', value: 'tabs-all' },
  { label: '布局3：折叠面板', value: 'collapse' }
]

const columns = [
  { prop: 'name', label: '布局名称' },
  { prop: 'isActive', label: '状态', width: 90 },
  { prop: 'nodeCount', label: '顶层节点', width: 90 },
  { prop: 'update_time', label: '更新时间', width: 160 },
  { prop: 'action', label: '操作', width: 240 }
]

const list = ref<any[]>([])
const designerVisible = ref(false)
const designerLayout = ref<any>(undefined)
const editingId = ref<string | null>(null)

// ---------- 新建布局弹框 ----------
const createVisible = ref(false)
const creating = ref(false)
const createForm = ref({ name: '', template: 'stack' })

const createTemplateOptions = [
  { label: '单表布局（仅表单字段）', value: 'plain' },
  { label: '布局3：子表纵排', value: 'stack' },
  { label: '布局1：子表 Tab 切换', value: 'tabs-sub' },
  { label: '布局2：主表子表 Tab 切换', value: 'tabs-all' }
]

/** 布局名称默认规则：布局-yyyyMMddHHmm（可编辑） */
function defaultLayoutName() {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `布局-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}${pad(d.getHours())}${pad(d.getMinutes())}`
}

function openCreateDialog() {
  createForm.value = { name: defaultLayoutName(), template: 'stack' }
  createVisible.value = true
}

/** 确认后按所选类型生成布局骨架并创建（首个布局自动生效），随后打开设计器微调 */
async function confirmCreate() {
  const name = createForm.value.name.trim()
  if (!name) {
    toastWarning('请输入布局名称')
    return
  }
  creating.value = true
  try {
    // 单表布局不含子表；其余模板按 hasMany 关联生成子表区（无关联时自然退化为纯字段栅格）
    const sources: any[] = []
    if (createForm.value.template !== 'plain') {
      try {
        const relations = (await relationApi.getRelations({ sourceModel: props.modelCode, status: 1 })) || []
        for (const rel of relations.filter((r: any) => r.relation_type === 'hasMany')) {
          sources.push({ relation: rel, subModel: await lowcodeApi.getModelByCode(rel.target_model) })
        }
      } catch (e) {
        console.error('加载关联失败', e)
      }
    }
    const layout = buildDefaultLayout(
      props.formFields.map((f) => ({ field: f.field, label: f.label })),
      sources,
      createForm.value.template as any
    )
    const created = await lowcodeApi.createFormLayout({ modelId: props.modelId, name, config: layout })
    createVisible.value = false
    toastSuccess(created?.is_active === 1 ? '布局已创建并设为生效' : '布局已创建')
    await refresh()
    emit('active-changed')
    // 打开设计器微调生成的骨架
    openDesigner(created)
  } finally {
    creating.value = false
  }
}

watch(() => props.visible, (v) => {
  if (v) refresh()
})

async function refresh() {
  try {
    const rows = (await lowcodeApi.getFormLayouts(props.modelId)) || []
    list.value = rows.map((r: any) => ({
      ...r,
      nodeCount: r.config?.components?.length || 0
    }))
  } catch (e) {
    console.error('加载布局列表失败', e)
    list.value = []
  }
}

function handleVisibleChange(value: boolean) {
  emit('update:visible', value)
}

function openDesigner(row: any | null) {
  editingId.value = row ? row.id : null
  designerLayout.value = row ? row.config : undefined
  listVisible.value = false
  designerVisible.value = true
}

const listVisible = ref(props.visible)
watch(() => props.visible, (v) => { listVisible.value = v })
watch(listVisible, (v) => { if (!v && !designerVisible.value) emit('update:visible', false) })

async function handleDesignerSave(layout: any) {
  designerVisible.value = false
  if (!layout) {
    toastWarning('布局为空，未保存')
  } else if (editingId.value) {
    await lowcodeApi.updateFormLayout(editingId.value, { config: layout })
    toastSuccess('布局已保存')
  } else {
    const created = await lowcodeApi.createFormLayout({ modelId: props.modelId, config: layout })
    toastSuccess(created?.is_active === 1 ? '布局已创建并设为生效' : '布局已创建')
  }
  await refresh()
  emit('active-changed')
  listVisible.value = true
}

async function activate(row: any) {
  await lowcodeApi.activateFormLayout(row.id)
  toastSuccess(`已将「${row.name}」设为生效`)
  await refresh()
  emit('active-changed')
}

async function copyRow(row: any) {
  await lowcodeApi.copyFormLayout(row.id)
  toastSuccess('已复制为未生效副本')
  await refresh()
}

async function removeRow(row: any) {
  if (!(await confirmDialog(`确定删除布局「${row.name}」吗？`))) return
  await lowcodeApi.deleteFormLayout(row.id)
  toastSuccess('已删除')
  await refresh()
  if (row.is_active === 1) emit('active-changed')
}

/** 按关联生成布局：生成未生效的新布局，二次确认是否设为生效 */
async function generateFromRelations(template: string) {
  const children = []
  try {
    const relations = (await relationApi.getRelations({ sourceModel: props.modelCode, status: 1 })) || []
    children.push(...relations.filter((r: any) => r.relation_type === 'hasMany'))
  } catch (e) {
    console.error('加载关联失败', e)
  }
  if (!children.length) {
    toastWarning('当前模型没有一对多（hasMany）关联，请先在「关联关系」中创建')
    return
  }
  if (!props.formFields.length) {
    toastWarning('当前模型没有表单字段，请先在字段列表中勾选「表单显示」')
    return
  }
  const sources = []
  for (const rel of children) {
    const subModel = await lowcodeApi.getModelByCode(rel.target_model)
    sources.push({ relation: rel, subModel })
  }
  const layout = buildDefaultLayout(
    props.formFields.map((f) => ({ field: f.field, label: f.label })),
    sources,
    (template as any) || 'stack'
  )
  const created = await lowcodeApi.createFormLayout({
    modelId: props.modelId,
    config: layout,
    isActive: false
  })
  await refresh()
  const goActive = await confirmDialog(`布局「${created?.name || ''}」已创建，是否设为生效？`)
  if (goActive) {
    await lowcodeApi.activateFormLayout(created.id)
    toastSuccess(`已将「${created?.name || ''}」设为生效`)
  } else {
    toastSuccess('布局已保存为未生效草稿')
  }
  await refresh()
  emit('active-changed')
}
</script>

<style scoped>
.layout-list-toolbar { display: flex; align-items: center; justify-content: space-between; margin-bottom: 12px; }
.layout-list-hint { font-size: 12px; color: var(--w-text-color-secondary); }
</style>
