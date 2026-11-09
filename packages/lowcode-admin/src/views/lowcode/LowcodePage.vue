<template>
  <div class="list-page">
    <w-advanced-query-builder
      v-if="queryFields.length"
      ref="advancedQueryRef"
      v-model="advancedQuery"
      :fields="queryFields"
      @search="handleAdvancedSearch"
      @reset="handleAdvancedReset"
    >
      <template #toolbar>
        <w-select
          v-if="savedQueries.length"
          v-model="selectedSavedQuery"
          :options="savedQueryOptions"
          placeholder="常用查询"
          style="width: 140px"
          clearable
          @change="handleSavedQueryChange"
        />
        <w-button size="small" @click="openSaveQueryDialog">保存查询</w-button>
        <w-button
          v-if="savedQueries.length"
          size="small"
          :disabled="!selectedSavedQuery"
          @click="handleSetDefaultSavedQuery(selectedSavedQuery!)"
        >设为默认</w-button>
        <w-button
          v-if="savedQueries.length"
          type="danger"
          size="small"
          :disabled="!selectedSavedQuery"
          @click="handleDeleteSavedQuery(selectedSavedQuery!)"
        >删除</w-button>
      </template>
    </w-advanced-query-builder>
    <w-alert v-if="!canAccess" type="error" title="无权限访问" description="您没有该数据模型的访问权限，请联系管理员。" :closable="false" />
    <w-crud-table
      v-else
      :data="list"
      :columns="tableColumns"
      :query="query"
      :total="total"
      :current-page="query.page"
      :page-size="query.pageSize"
      :searchable="false"
      :storage-key="`lowcode-table-${modelCode}`"
      column-draggable
      @page-change="handlePageChange"
      @sort-change="handleSortChange"
      @selection-change="handleSelectionChange"
    >
      <template #toolbar>
        <w-space>
          <w-button v-if="permission.canCreate && tableConfig.toolbar.includes('create') && hasActionPermission('create', 'toolbar')" type="primary" @click="openDialog()">+ 新增</w-button>
          <w-button v-if="permission.canDelete && tableConfig.toolbar.includes('batchDelete') && hasActionPermission('batchDelete', 'toolbar')" :disabled="!selectedRows.length" @click="handleBatchDelete">批量删除</w-button>
          <w-dropdown
            v-if="permission.canExport && tableConfig.toolbar.includes('export') && hasActionPermission('export', 'toolbar')"
            trigger-text="导出"
            :items="[
              { label: '导出全部', value: 'all' },
              { label: '导出选中', value: 'selected', disabled: !selectedRows.length }
            ]"
            @command="handleExportCommand"
          />
          <w-dropdown
            v-if="permission.canImport && tableConfig.toolbar.includes('import') && hasActionPermission('import', 'toolbar')"
            trigger-text="导入"
            :items="[
              { label: '上传 Excel', value: 'upload' },
              { label: '下载模板', value: 'template' }
            ]"
            @command="handleImportCommand"
          />
          <input v-if="permission.canImport && tableConfig.toolbar.includes('import') && hasActionPermission('import', 'toolbar')" ref="fileInput" type="file" accept=".xlsx,.xls" style="display: none" @change="handleFileChange" />
          <w-dropdown
            v-if="printTemplates.length"
            trigger-text="打印"
            :items="printTemplateItems"
            @command="handlePrintCommand"
          />
        </w-space>
      </template>
      <template v-for="col in formattedColumns" :key="col.prop" #[col.prop]="{ row }">
        {{ col.formatter(row) }}
      </template>
      <template #action="{ row }">
        <w-space>
          <w-button v-if="permission.canEdit && tableConfig.rowActions.includes('edit') && hasActionPermission('edit', 'rowAction') && canEdit(row)" size="small" @click="openDialog(row)">编辑</w-button>
          <w-button v-if="permission.canDelete && tableConfig.rowActions.includes('delete') && hasActionPermission('delete', 'rowAction') && canEdit(row)" size="small" type="danger" @click="handleDelete(row)">删除</w-button>
          <w-button v-if="tableConfig.rowActions.includes('view') && hasActionPermission('view', 'rowAction')" size="small" @click="openDialog(row)">查看</w-button>
          <w-tag v-if="row.__flow_status" :type="flowStatusType(row.__flow_status)">{{ flowStatusText(row.__flow_status) }}</w-tag>
        </w-space>
      </template>
    </w-crud-table>

    <w-dialog v-model="dialogVisible" :title="dialogTitle" :width="dialogWidth">
      <w-dynamic-form
        ref="dynamicFormRef"
        :model="formModel"
        :fields="formFields"
        :columns="2"
        :layout="formLayout"
        :validate-rules="validateRules"
        :load-options="loadFieldOptions"
        :load-ref-options="loadRefOptions"
        :upload-request="uploadFile"
        :generate-code="generateCodeForField"
        :user-info="authStore.userInfo"
        :url-params="route.query"
      />
      <template #footer>
        <w-button @click="closeDialog">取消</w-button>
        <w-button type="primary" @click="handleSave">确定</w-button>
      </template>
    </w-dialog>

    <w-dialog v-model="printPreviewVisible" title="打印预览" width="900">
      <div class="print-preview-content" v-html="previewHtml"></div>
      <template #footer>
        <w-button @click="printPreviewVisible = false">关闭</w-button>
        <w-button type="primary" @click="doPrint">打印</w-button>
      </template>
    </w-dialog>

    <w-dialog v-model="saveQueryDialogVisible" title="保存查询" width="420">
      <w-form :model="saveQueryForm">
        <w-form-item label="查询名称" required>
          <w-input v-model="saveQueryForm.name" placeholder="请输入查询名称" />
        </w-form-item>
        <w-form-item label="设为默认">
          <w-switch v-model="saveQueryForm.isDefault" />
        </w-form-item>
      </w-form>
      <template #footer>
        <w-button @click="saveQueryDialogVisible = false">取消</w-button>
        <w-button type="primary" @click="handleSaveQuery">确定</w-button>
      </template>
    </w-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onUnmounted, reactive, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import * as lowcodeApi from '@/api/lowcode'
import * as dictApi from '@/api/dict'
import * as relationApi from '@/api/relation'
import * as printApi from '@/api/print'
import request from '@/api/request'
import { useAuthStore } from '@/stores/auth'
import { getFieldTypeMeta } from '@/utils/pluginManager'
import { extractSubtableConfigs, buildDefaultLayout } from '@/utils/subtable'
import { toastError, toastInfo, toastSuccess, toastWarning } from '@/utils/toast'
import { confirmDialog } from '@/utils/confirm'

const route = useRoute()
const authStore = useAuthStore()
const modelCode = computed(() => route.params.modelCode as string)
const dictMap = reactive<Record<string, { label: string; value: string }[]>>({})

const model = reactive<any>({})
const formConfig = reactive<any>({ fields: [] })
const tableConfig = reactive<any>({ fields: [], toolbar: ['create', 'batchDelete', 'export', 'import'], rowActions: ['edit', 'delete'] })
const permission = reactive<any>({
  dataScope: 'all',
  canCreate: true,
  canEdit: true,
  canDelete: true,
  canExport: true,
  canImport: true,
  canDesign: false
})
const list = ref<any[]>([])
const total = ref(0)
const query = reactive({ page: 1, pageSize: 10, filters: '', sortBy: '', sortOrder: '' })
const selectedRows = ref<any[]>([])
const dialogVisible = ref(false)
const dialogTitle = ref('新增')
const formModel = reactive<any>({})
const dynamicFormRef = ref<any>(null)
const fileInput = ref<HTMLInputElement | null>(null)
const printTemplates = ref<any[]>([])
const printPreviewVisible = ref(false)
const previewHtml = ref('')
const advancedQuery = reactive<any>({ logic: 'and', conditions: [] })
const advancedQueryRef = ref<any>(null)
const savedQueries = ref<any[]>([])
const selectedSavedQuery = ref<string | undefined>(undefined)
const saveQueryDialogVisible = ref(false)
const saveQueryForm = reactive({ name: '', isDefault: false })

const savedQueryOptions = computed(() => {
  return savedQueries.value.map((q) => ({
    label: `${q.name}${q.is_default ? ' (默认)' : ''}`,
    value: q.id
  }))
})

const printTemplateItems = computed(() => {
  return printTemplates.value.map((t: any) => ({ label: t.name, value: t.code }))
})

const formFields = computed(() => {
  const fieldPermissions = permission.fieldPermissions || {}
  // 有布局时运行渲染只看布局节点；无布局的默认栅格按 inForm 过滤
  return formConfig.fields
    .filter((f: any) => f.inForm !== false)
    .map((f: any) => {
      const fieldMeta = model.fields?.find((mf: any) => mf.field_name === f.field)
      const perm = fieldPermissions[f.field]
      return {
        prop: f.field,
        label: f.label,
        type: f.type || 'input',
        required: f.required,
        validationRule: f.validationRule,
        dependsOn: f.dependsOn,
        options: f.options,
        refModel: f.refModel || fieldMeta?.ref_model,
        refDisplayField: f.refDisplayField || fieldMeta?.ref_display_field,
        refRelation: fieldMeta?.ref_relation,
        disabled: perm && !perm.editable && perm.readable,
        hidden: perm?.hidden
      }
    })
})

const formLayout = computed(() => formConfig.layout)

const canAccess = computed(() => permission.dataScope !== 'none')

// 布局含子表时加宽弹窗，保证明细表格可用
const dialogWidth = computed(() => (extractSubtableConfigs(formConfig.layout).length ? 860 : 560))

// 已成功加载/允许提交的子表数据键集合
const subtableLoadedKeys = ref(new Set<string>())

function hasActionPermission(action: string, type: 'toolbar' | 'rowAction') {
  const required = type === 'toolbar'
    ? tableConfig.toolbarPermissions?.[action]
    : tableConfig.rowActionPermissions?.[action]
  if (!required) return true
  return authStore.hasPermission(required)
}

const tableColumns = computed(() => {
  const fieldPermissions = permission.fieldPermissions || {}
  const columns = tableConfig.fields
    .filter((f: any) => !fieldPermissions[f.field]?.hidden)
    .map((f: any) => {
      const fieldMeta = model.fields?.find((mf: any) => mf.field_name === f.field)
      const isRef = fieldMeta?.type === 'ref'
      return {
        prop: isRef ? `${f.field}_display` : f.field,
        label: f.label,
        width: f.width,
        align: f.align || 'left',
        fixed: f.fixed || undefined,
        sortable: f.sortable ? 'custom' : false
      }
    })
  return [
    { type: 'selection', width: 48 },
    ...columns,
    { prop: 'action', label: '操作', width: 140, fixed: 'right' }
  ]
})

const formattedColumns = computed(() => {
  return tableConfig.fields
    .filter((f: any) => f.format && f.inTable)
    .map((f: any) => {
      const fieldMeta = model.fields?.find((mf: any) => mf.field_name === f.field)
      const isRef = fieldMeta?.type === 'ref'
      const prop = isRef ? `${f.field}_display` : f.field
      const formatter = f.format === 'dict' && fieldMeta?.dict_code
        ? (row: any) => formatDictValue(row[prop], fieldMeta.dict_code)
        : (row: any) => formatCellValue(row[prop], f.format)
      return { prop, formatter }
    })
})

const queryFields = computed(() => {
  return tableConfig.fields
    .filter((f: any) => f.searchable)
    .map((f: any) => {
      const fieldMeta = model.fields?.find((mf: any) => mf.field_name === f.field)
      return {
        prop: f.field,
        label: f.label,
        type: mapAdvancedQueryFieldType(fieldMeta?.type || 'string')
      }
    })
})

watch(modelCode, () => loadModel(), { immediate: true })

async function loadModel() {
  if (!modelCode.value) return
  const [data, perm, printData] = await Promise.all([
    lowcodeApi.getModelByCode(modelCode.value),
    lowcodeApi.getModelPermission(modelCode.value),
    printApi.getPrintTemplates(modelCode.value)
  ])
  Object.assign(model, data)
  Object.assign(permission, perm)
  printTemplates.value = printData || []
  formConfig.fields = []
  tableConfig.fields = []
  if (data.forms?.length) {
    const saved = typeof data.forms[0].config === 'string'
      ? JSON.parse(data.forms[0].config)
      : data.forms[0].config
    formConfig.fields = saved.fields || []
    // 生效布局（独立配置 lowcode_form_layouts，一模型多布局单个生效）
    let activeLayout: any = null
    try {
      activeLayout = await lowcodeApi.getActiveFormLayout(data.id)
    } catch (e) {
      console.error('加载生效布局失败', e)
    }
    formConfig.layout = activeLayout?.config && Array.isArray(activeLayout.config.components) && activeLayout.config.components.length
      ? activeLayout.config
      : undefined
    // 运行时默认子表（默认开启）：无生效布局时按 hasMany 关联自动生成子表区
    if (!formConfig.layout && saved.useDefaultSubtable !== false) {
      formConfig.layout = await buildDefaultSubtableLayout()
    }
  } else {
      // 默认使用全部字段
      formConfig.fields = (data.fields || []).map((f: any) => ({
        field: f.field_name,
        label: f.display_name,
        type: mapType(f.type),
        required: f.required === 1,
        validationRule: f.validation_rule || '',
        options: f.options ? JSON.parse(f.options) : undefined,
        refModel: f.ref_model,
        refDisplayField: f.ref_display_field
      }))
      // 无表单配置时默认子表同样开启
      formConfig.layout = await buildDefaultSubtableLayout()
    }

  if (data.tables?.length) {
    const saved = typeof data.tables[0].config === 'string'
      ? JSON.parse(data.tables[0].config)
      : data.tables[0].config
    tableConfig.fields = saved.fields || []
    tableConfig.toolbar = saved.toolbar || ['create', 'batchDelete', 'export', 'import']
    tableConfig.rowActions = saved.rowActions || ['edit', 'delete', 'view']
    tableConfig.toolbarPermissions = saved.toolbarPermissions || {}
    tableConfig.rowActionPermissions = saved.rowActionPermissions || {}
  } else {
    tableConfig.fields = (data.fields || []).map((f: any) => ({
      field: f.field_name,
      label: f.display_name,
      inTable: true,
      searchable: f.type === 'string' || f.type === 'text'
    }))
  }

  await loadDicts()
  await loadSavedQueries()
  await applyDefaultSavedQuery()
  await loadData()
}

/**
 * 运行时默认子表：按当前模型的 hasMany 关联生成「字段栅格 + 子表」布局（不落库）。
 * 数据键与后端 deriveSubtableConfigsFromRelations 一致（关系编码），保存链路才能对上。
 */
async function buildDefaultSubtableLayout() {
  try {
    const relations = await relationApi.getRelations({ sourceModel: modelCode.value, status: 1 })
    const hasMany = (relations || []).filter((r: any) => r.relation_type === 'hasMany')
    if (!hasMany.length) return undefined
    const sources = await Promise.all(hasMany.map(async (rel: any) => ({
      relation: rel,
      subModel: await lowcodeApi.getModelByCode(rel.target_model)
    })))
    return buildDefaultLayout(
      formConfig.fields.map((f: any) => ({ field: f.field, label: f.label })),
      sources
    )
  } catch (e) {
    console.error('生成运行时默认子表布局失败', e)
    return undefined
  }
}

async function loadDicts() {
  const dictCodes = new Set<string>()
  tableConfig.fields.forEach((f: any) => {
    if (f.format === 'dict') {
      const fieldMeta = model.fields?.find((mf: any) => mf.field_name === f.field)
      if (fieldMeta?.dict_code) dictCodes.add(fieldMeta.dict_code)
    }
  })
  if (!dictCodes.size) return
  const dicts = await dictApi.getDicts()
  const targetDicts = dicts.filter((d: any) => dictCodes.has(d.code))
  for (const dict of targetDicts) {
    const detail = await dictApi.getDict(dict.id)
    dictMap[dict.code] = (detail.items || []).map((item: any) => ({ label: item.label, value: String(item.value) }))
  }
}

function canEdit(row: any) {
  return !row.__flow_status || row.__flow_status === 'rejected'
}

function flowStatusText(status: string) {
  const map: Record<string, string> = {
    running: '审批中',
    completed: '已通过',
    rejected: '已驳回'
  }
  return map[status] || status
}

function formatCellValue(value: any, format: string) {
  if (value === undefined || value === null || value === '') return ''
  switch (format) {
    case 'date':
      return String(value).slice(0, 10)
    case 'datetime':
      return String(value).replace('T', ' ').slice(0, 19)
    case 'number':
      return Number(value).toLocaleString()
    case 'money':
      return '¥' + Number(value).toFixed(2)
    case 'percent':
      return (Number(value) * 100).toFixed(2) + '%'
    case 'boolean':
      return value ? '是' : '否'
    default:
      return value
  }
}

function formatDictValue(value: any, dictCode: string) {
  if (value === undefined || value === null) return ''
  const dict = dictMap[dictCode]
  if (!dict) return value
  const item = dict.find((d: any) => String(d.value) === String(value))
  return item?.label ?? value
}

function flowStatusType(status: string) {
  const map: Record<string, string> = {
    running: 'warning',
    completed: 'success',
    rejected: 'danger'
  }
  return map[status] || 'info'
}

function mapType(type: string) {
  return getFieldTypeMeta(type)?.formType || 'input'
}

async function loadData() {
  // 列表不传 expand：ref 列显示值由后端 JOIN 生成 <field>_display，
  // 且编辑弹窗直接复用列表行数据，expand 会把外键覆盖成对象导致回显与保存异常
  const result = await lowcodeApi.getDynamicList(modelCode.value, { ...query })
  list.value = result.list
  total.value = result.total
}

async function openDialog(row?: any) {
  Object.keys(formModel).forEach((k) => delete formModel[k])
  dialogTitle.value = row ? '编辑' : '新增'
  if (row) {
    Object.assign(formModel, JSON.parse(JSON.stringify(row)))
    // 表单布局配置了子表/一对一表单时，加载主记录下的关联数据供编辑；
    // 只有加载成功的配置键才允许随保存提交，避免加载失败时以空数据覆盖已有明细
    const subConfigs = extractSubtableConfigs(formConfig.layout)
    subtableLoadedKeys.value = new Set(subConfigs.map((c) => c.field))
    for (const cfg of subConfigs) {
      const localValue = formModel[cfg.localField] ?? row.id
      const filters = { logic: 'and', conditions: [{ field: cfg.foreignField, op: 'eq', value: localValue }] }
      try {
        const result = await lowcodeApi.getDynamicList(cfg.subModelCode, { page: 1, pageSize: 500, filters: JSON.stringify(filters) })
        if (cfg.mode === 'one') {
          // 一对一：取单条记录作为对象绑定（无记录时空对象）
          formModel[cfg.field] = result.list?.[0] ? JSON.parse(JSON.stringify(result.list[0])) : {}
        } else {
          formModel[cfg.field] = (result.list || []).map((r: any) => JSON.parse(JSON.stringify(r)))
        }
      } catch (e) {
        console.error(`加载子表 ${cfg.subModelCode} 明细失败`, e)
        formModel[cfg.field] = cfg.mode === 'one' ? {} : []
        subtableLoadedKeys.value.delete(cfg.field)
      }
    }
  } else {
    // 新增场景：空数组/空对象是安全初始值，直接允许提交
    const subConfigs = extractSubtableConfigs(formConfig.layout)
    subtableLoadedKeys.value = new Set(subConfigs.map((c) => c.field))
    for (const cfg of subConfigs) {
      formModel[cfg.field] = cfg.mode === 'one' ? {} : []
    }
  }
  dialogVisible.value = true
}

function closeDialog() {
  dialogVisible.value = false
}

async function validateRules(items: { code: string; value: any }[]) {
  if (!items.length) return []
  return lowcodeApi.validateBatch(items)
}

async function loadFieldOptions(config: any, model: any) {
  return lowcodeApi.executeFieldOptions(config, model)
}

async function generateCodeForField(ruleCode: string) {
  return lowcodeApi.generateCode(ruleCode)
}

async function loadRefOptions(modelCode: string, displayField: string, keyword: string, relationCode?: string) {
  if (relationCode) {
    const result = await relationApi.getRelationOptions(relationCode, { page: 1, pageSize: 50, keyword })
    const fieldMeta = model.fields?.find((f: any) => f.ref_relation === relationCode)
    const display = fieldMeta?.ref_display_field || displayField || 'name'
    return result.list.map((row: any) => ({
      label: row[display] || `ID:${row.id}`,
      value: row.id
    }))
  }
  const result = await lowcodeApi.getDynamicList(modelCode, { page: 1, pageSize: 50, keyword })
  return result.list.map((row: any) => ({
    label: row[displayField] || `ID:${row.id}`,
    value: row.id
  }))
}

async function uploadFile(file: File) {
  const formData = new FormData()
  formData.append('file', file)
  const { data } = await request.post('/common/upload', formData, {
    headers: { 'Content-Type': 'multipart/form-data' }
  })
  return data
}

async function handleSave() {
  const valid = dynamicFormRef.value ? await dynamicFormRef.value.validate() : true
  if (!valid) return

  const data = JSON.parse(JSON.stringify(formModel))
  // 未成功加载的子表键不提交，后端跳过同步以保留已有明细
  for (const cfg of extractSubtableConfigs(formConfig.layout)) {
    if (!subtableLoadedKeys.value.has(cfg.field)) delete data[cfg.field]
  }
  if (data.id) {
    await lowcodeApi.updateDynamic(modelCode.value, data.id, data)
  } else {
    await lowcodeApi.createDynamic(modelCode.value, data)
  }
  closeDialog()
  await loadData()
}

async function handleDelete(row: any) {
  if (await confirmDialog('确定删除该记录吗？')) {
    await lowcodeApi.deleteDynamic(modelCode.value, row.id)
    await loadData()
  }
}

async function handleAdvancedSearch(condition: any) {
  query.page = 1
  query.filters = JSON.stringify(condition)
  await loadData()
}

async function handleAdvancedReset() {
  query.page = 1
  query.filters = ''
  selectedSavedQuery.value = undefined
  await loadData()
}

async function loadSavedQueries() {
  if (!modelCode.value) return
  try {
    const data = await lowcodeApi.getSavedQueries(modelCode.value)
    savedQueries.value = data || []
  } catch (e) {
    savedQueries.value = []
  }
}

async function applyDefaultSavedQuery() {
  const defaultQuery = savedQueries.value.find((q) => q.is_default)
  if (!defaultQuery) return
  selectedSavedQuery.value = defaultQuery.id
  applySavedQuery(defaultQuery)
}

function applySavedQuery(q: any) {
  if (!q) return
  const filters = typeof q.filters === 'string' ? JSON.parse(q.filters) : q.filters
  Object.assign(advancedQuery, filters)
  query.page = 1
  query.filters = JSON.stringify(filters)
  loadData()
}

function handleSavedQueryChange(id: any) {
  const q = savedQueries.value.find((item) => item.id === id)
  if (!q) {
    advancedQuery.logic = 'and'
    advancedQuery.conditions = []
    query.filters = ''
    loadData()
    return
  }
  applySavedQuery(q)
}

function openSaveQueryDialog() {
  saveQueryForm.name = ''
  saveQueryForm.isDefault = false
  saveQueryDialogVisible.value = true
}

async function handleSaveQuery() {
  if (!saveQueryForm.name.trim()) {
    toastWarning('请输入查询名称')
    return
  }
  const existing = savedQueries.value.find((q) => q.name === saveQueryForm.name.trim())
  const payload: lowcodeApi.SavedQuery = {
    name: saveQueryForm.name.trim(),
    filters: advancedQuery,
    isDefault: saveQueryForm.isDefault
  }
  try {
    if (existing) {
      if (!(await confirmDialog('已存在同名查询，是否覆盖？'))) return
      await lowcodeApi.updateSavedQuery(modelCode.value, existing.id, payload)
    } else {
      await lowcodeApi.createSavedQuery(modelCode.value, payload)
    }
    saveQueryDialogVisible.value = false
    await loadSavedQueries()
    toastSuccess('保存成功')
  } catch (err: any) {
    toastError(err.message || '保存失败')
  }
}

async function handleDeleteSavedQuery(id: string) {
  if (!(await confirmDialog('确定删除该常用查询吗？'))) return
  try {
    await lowcodeApi.deleteSavedQuery(modelCode.value, id)
    if (selectedSavedQuery.value === id) selectedSavedQuery.value = undefined
    await loadSavedQueries()
  } catch (err: any) {
    toastError(err.message || '删除失败')
  }
}

async function handleSetDefaultSavedQuery(id: string) {
  try {
    await lowcodeApi.setDefaultSavedQuery(modelCode.value, id)
    await loadSavedQueries()
  } catch (err: any) {
    toastError(err.message || '设置失败')
  }
}

function mapAdvancedQueryFieldType(type: string): string {
  switch (type) {
    case 'string':
    case 'text':
      return 'string'
    case 'number':
    case 'int':
    case 'float':
      return 'number'
    case 'date':
    case 'datetime':
      return 'date'
    case 'select':
    case 'radio':
    case 'checkbox':
    case 'ref':
      return 'select'
    default:
      return 'string'
  }
}

async function handlePageChange(page: number) {
  query.page = page
  await loadData()
}

function handleSortChange({ prop, order }: { prop: string; order: 'ascending' | 'descending' | null }) {
  query.sortBy = order ? prop : ''
  query.sortOrder = order || ''
  query.page = 1
  loadData()
}

function handleSelectionChange(rows: any[]) {
  selectedRows.value = rows
}

async function handleBatchDelete() {
  if (!selectedRows.value.length) return
  if (await confirmDialog(`确定删除选中的 ${selectedRows.value.length} 条记录吗？`)) {
    await lowcodeApi.deleteDynamicBatch(modelCode.value, selectedRows.value.map((r) => r.id))
    selectedRows.value = []
    await loadData()
  }
}

function handleExportCommand(command: string) {
  if (command === 'all') {
    exportAllExcel()
  } else if (command === 'selected') {
    exportSelectedExcel()
  }
}

async function exportAllExcel() {
  try {
    const columns = getExportColumns()
    // 数据量较大时使用异步导出
    if (total.value > 1000) {
      await startAsyncExport({ columns })
      return
    }
    const blob = await lowcodeApi.exportDynamicExcel(modelCode.value, { columns })
    downloadBlob(blob, `${modelCode.value}.xlsx`)
  } catch (err: any) {
    toastError(err.message || '导出失败')
  }
}

async function exportSelectedExcel() {
  if (!selectedRows.value.length) return
  try {
    const columns = getExportColumns()
    const ids = selectedRows.value.map((r) => r.id)
    const blob = await lowcodeApi.exportDynamicExcel(modelCode.value, { ids, columns })
    downloadBlob(blob, `${modelCode.value}_selected.xlsx`)
  } catch (err: any) {
    toastError(err.message || '导出失败')
  }
}

// 导出任务轮询定时器，组件卸载时清理避免后台继续轮询
let exportPollTimer: ReturnType<typeof setTimeout> | null = null
onUnmounted(() => {
  if (exportPollTimer) {
    clearTimeout(exportPollTimer)
    exportPollTimer = null
  }
})

async function startAsyncExport(options: { ids?: (string | number)[]; columns?: any[] }) {
  const result = await lowcodeApi.createExportTask(modelCode.value, options)
  const taskId = result.id
  toastInfo('导出任务已创建，请稍候...')

  const poll = async () => {
    exportPollTimer = null
    const task = await lowcodeApi.getExportTask(modelCode.value, taskId)
    if (task.status === 'success') {
      const blob = await lowcodeApi.downloadExportFile(modelCode.value, taskId)
      downloadBlob(blob, `${modelCode.value}_${Date.now()}.xlsx`)
      toastSuccess('导出完成，文件已下载')
    } else if (task.status === 'error') {
      toastError(task.message || '导出失败')
    } else {
      exportPollTimer = setTimeout(poll, 1000)
    }
  }

  exportPollTimer = setTimeout(poll, 1000)
}

function getExportColumns() {
  return tableConfig.fields
    .filter((f: any) => f.inTable)
    .map((f: any) => {
      const fieldMeta = model.fields?.find((mf: any) => mf.field_name === f.field)
      return {
        field: f.field,
        label: f.label,
        type: fieldMeta?.type,
        format: f.format,
        dictCode: fieldMeta?.dict_code,
        refModel: fieldMeta?.ref_model,
        refDisplayField: fieldMeta?.ref_display_field
      }
    })
}

function downloadBlob(blob: Blob, filename: string) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = filename
  link.click()
  URL.revokeObjectURL(link.href)
}

function handleImportCommand(command: string) {
  if (command === 'upload') {
    fileInput.value?.click()
  } else if (command === 'template') {
    downloadImportTemplate()
  }
}

async function downloadImportTemplate() {
  try {
    const blob = await lowcodeApi.getImportTemplate(modelCode.value)
    downloadBlob(blob, `${modelCode.value}_template.xlsx`)
  } catch (err: any) {
    toastError(err.message || '下载模板失败')
  }
}

async function handlePrintCommand(command: string) {
  const ids = selectedRows.value.length ? selectedRows.value.map((r) => r.id) : undefined
  const res = await printApi.previewPrintTemplate(command, { recordIds: ids })
  const pages = res.pages || []
  previewHtml.value = pages.map((p: any) => `<div style="margin:0 auto 16px;box-shadow:0 0 8px rgba(0,0,0,0.1)">${p.html}</div>`).join('')
  printPreviewVisible.value = true
}

function doPrint() {
  const printWindow = window.open('', '_blank')
  if (!printWindow) return
  printWindow.document.write(`
    <html>
      <head><title>打印</title></head>
      <body style="margin:0;padding:20px;background:#f5f5f5">${previewHtml.value}</body>
    </html>
  `)
  printWindow.document.close()
  printWindow.focus()
  setTimeout(() => printWindow.print(), 300)
}

async function handleFileChange(e: Event) {
  const target = e.target as HTMLInputElement
  const file = target.files?.[0]
  if (!file) return
  try {
    const result = await lowcodeApi.importDynamicExcel(modelCode.value, file)
    const msg = `导入完成：成功 ${result.success} 条，失败 ${result.failure} 条`
    if (result.failures?.length) {
      const details = result.failures.map((f: any) => `第 ${f.row} 行：${f.reason}`).join('；')
      toastError(`${msg}，失败详情：${details}`)
    } else {
      toastInfo(msg)
    }
    target.value = ''
    selectedRows.value = []
    await loadData()
  } catch (err: any) {
    toastError(err.message || '导入失败')
  }
}
</script>

<style scoped>
.list-page { padding: 8px; }
.print-preview-content { max-height: 600px; overflow: auto; }

@media (max-width: 768px) {
  .list-page { padding: 6px; }
}
</style>
