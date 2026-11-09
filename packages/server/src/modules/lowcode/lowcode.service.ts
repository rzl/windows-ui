import { db } from '../../db'
import type { AuthRequest } from '../../middleware/auth'
import { AppError } from '../../utils/response'
import { tenantWhere, setTenantId, getTenantId, SUPER_ADMIN_ROLE_ID, GLOBAL_TENANT_ID } from '../../utils/tenant'
import { newId } from '../../utils/id'
import * as XLSX from 'xlsx'
import * as fs from 'fs'
import * as path from 'path'
import * as dashboardService from '../dashboard/dashboard.service'
import * as flowService from '../flow/flow.service'
import * as externalDatasourceService from '../external-datasource/external-datasource.service'
import * as auditService from '../audit/audit.service'
import { applyDataPermissionWhere, assertRowPermission as assertDataPermissionRow } from './data-permission.service'
import { assertFieldWritable, filterHiddenFields, getFieldPermissionMap } from './field-permission.service'
import * as formLayoutService from './form-layout.service'
import { logger } from '../../utils/logger'
import * as pluginService from '../plugin/plugin.service'
import * as relationService from './relation.service'
import { rebuildTableWithoutColumns, rebuildTableWithColumnTypes, createSystemColumnIndexes, getTableColumns } from '../../utils/rebuildTable'
import { getCachedMetadata, setCachedMetadata, invalidateMetadataCache } from '../../utils/metadata-cache'
import * as queryService from './query.service'

const RESERVED_FIELDS = ['id', 'create_time', 'update_time']

function safeTableName(name: string) {
  return name.replace(/[^a-z0-9_]/gi, '_').toLowerCase()
}

function safeFieldName(name: string) {
  return name.replace(/[^a-z0-9_]/gi, '_').toLowerCase()
}

async function getPluginFieldMap(req: AuthRequest): Promise<Record<string, any>> {
  try {
    const plugins = await pluginService.getActivePlugins(req)
    const map: Record<string, any> = {}
    for (const plugin of plugins) {
      const contributions = typeof plugin.contributions === 'string'
        ? JSON.parse(plugin.contributions || '{}')
        : plugin.contributions || {}
      for (const ft of contributions.fieldTypes || []) {
        if (ft.type) map[ft.type] = ft
      }
    }
    return map
  } catch {
    return {}
  }
}

function buildColumn(table: any, columnName: string, dbType: string, length?: number) {
  switch (dbType) {
    case 'string':
      table.string(columnName, length || 255)
      break
    case 'text':
      table.text(columnName)
      break
    case 'integer':
      table.integer(columnName)
      break
    case 'tinyint':
    case 'boolean':
      table.tinyint(columnName)
      break
    case 'datetime':
      table.datetime(columnName)
      break
    case 'decimal':
      table.decimal(columnName, 18, 4)
      break
    case 'json':
      table.json(columnName)
      break
    default:
      table.string(columnName, 255)
  }
}

// ---------- 数据模型 ----------

export async function getModels(req: AuthRequest) {
  const user = req.user
  const isAdmin = user?.roleId === SUPER_ADMIN_ROLE_ID || user?.permissions?.includes('*')
  const builder = db('lowcode_models')
    .where(tenantWhere(req))
    .orderBy('id', 'desc')
  if (!isAdmin) {
    builder.whereNot('data_permission', 'none')
  }
  return builder
}

export async function getModelById(req: AuthRequest, id: string) {
  const model = await db('lowcode_models')
    .where({ id })
    .where(tenantWhere(req))
    .first()
  if (!model) throw new AppError('模型不存在', 404)
  let fields = await db('lowcode_fields')
    .where({ model_id: id })
    .where(tenantWhere(req))
    .orderBy('sort', 'asc')
  fields = await fillDictOptions(req, fields)
  const forms = await db('lowcode_forms')
    .where({ model_id: id })
    .where(tenantWhere(req))
  const tables = await db('lowcode_tables')
    .where({ model_id: id })
    .where(tenantWhere(req))
  return { ...model, fields, forms, tables }
}

export async function getModelByCode(req: AuthRequest, code: string) {
  // 元数据高频读取（单次列表请求会多次调用），走进程内缓存，设计时变更自动失效
  const tenantId = getTenantId(req) ?? 'all'
  const cacheKey = `model-code:${tenantId}:${code}`
  const cached = getCachedMetadata(cacheKey)
  if (cached) {
    // 返回深拷贝，避免调用方修改缓存对象
    return JSON.parse(JSON.stringify(cached))
  }

  const model = await db('lowcode_models')
    .where({ code })
    .where(tenantWhere(req))
    .first()
  if (!model) throw new AppError('模型不存在', 404)
  let fields = await db('lowcode_fields')
    .where({ model_id: model.id })
    .where(tenantWhere(req))
    .orderBy('sort', 'asc')
  fields = await fillDictOptions(req, fields)
  const forms = await db('lowcode_forms')
    .where({ model_id: model.id })
    .where(tenantWhere(req))
  const tables = await db('lowcode_tables')
    .where({ model_id: model.id })
    .where(tenantWhere(req))
  const result = { ...model, fields, forms, tables }
  setCachedMetadata(cacheKey, result)
  return JSON.parse(JSON.stringify(result))
}

async function fillDictOptions(req: AuthRequest, fields: any[]) {
  const dictCodes = fields
    .filter((f) => f.dict_code && ['select', 'radio'].includes(f.type))
    .map((f) => f.dict_code)

  if (!dictCodes.length) return fields

  const dicts = await db('dicts')
    .whereIn('code', [...new Set(dictCodes)])
    .where(tenantWhere(req))
    .where('status', 1)

  if (!dicts.length) return fields

  const dictIds = dicts.map((d) => d.id)
  const items = await db('dict_items')
    .whereIn('dict_id', dictIds)
    .where(tenantWhere(req))
    .where('status', 1)
    .orderBy('sort', 'asc')

  const dictMap = new Map()
  dicts.forEach((d) => {
    dictMap.set(d.code, items.filter((item) => item.dict_id === d.id).map((item) => ({
      label: item.label,
      value: item.value
    })))
  })

  return fields.map((f) => {
    const field = parseFieldJson({ ...f })
    if (field.dict_code && dictMap.has(field.dict_code)) {
      field.options = dictMap.get(field.dict_code)
    }
    return field
  })
}

function parseFieldJson(field: any) {
  if (field.ref_filter && typeof field.ref_filter === 'string') {
    try {
      field.ref_filter = JSON.parse(field.ref_filter)
    } catch {
      field.ref_filter = null
    }
  }
  if (field.options && typeof field.options === 'string') {
    try {
      field.options = JSON.parse(field.options)
    } catch {
      field.options = null
    }
  }
  return field
}

export async function createModel(req: AuthRequest, data: any) {
  const code = safeFieldName(data.code)
  const tableName = data.tableName
    ? safeTableName(data.tableName)
    : `lc_${code}`

  const exists = await db('lowcode_models')
    .where({ code })
    .where(tenantWhere(req))
    .orWhere({ table_name: tableName })
    .where(tenantWhere(req))
    .first()
  if (exists) throw new AppError('模型编码或表名已存在', 400)

  const id = newId()
  // 元数据写入与物理表创建放在同一事务，避免出现"有模型无表"的脏状态
  await db.transaction(async (trx) => {
    await trx('lowcode_models').insert(
      setTenantId({ id, ...{
        code,
        name: data.name,
        table_name: tableName,
        description: data.description,
        data_permission: data.dataPermission || 'all',
        status: data.status ?? 1,
        enable_audit: data.enableAudit ? 1 : 0
      } }, req)
    )

    // 自动创建物理表（仅 id + 时间戳 + tenant_id 等系统列）并补系统列索引
    await createPhysicalTable(tableName, trx)
  })
  invalidateMetadataCache()

  return db('lowcode_models').where({ id }).first()
}

export async function updateModel(req: AuthRequest, id: string, data: any) {
  const model = await db('lowcode_models')
    .where({ id })
    .where(tenantWhere(req))
    .first()
  if (!model) throw new AppError('模型不存在', 404)

  await db('lowcode_models')
    .where({ id })
    .where(tenantWhere(req))
    .update({
      name: data.name,
      description: data.description,
      data_permission: data.dataPermission || 'all',
      status: data.status,
      enable_audit: data.enableAudit ? 1 : 0,
      update_time: db.fn.now()
    })
  invalidateMetadataCache()
  return db('lowcode_models').where({ id }).first()
}

export async function deleteModel(req: AuthRequest, id: string) {
  const model = await db('lowcode_models')
    .where({ id })
    .where(tenantWhere(req))
    .first()
  if (!model) throw new AppError('模型不存在', 404)

  // 物理表删除与元数据删除放在同一事务，失败一起回滚
  await db.transaction(async (trx) => {
    await trx.schema.dropTableIfExists(model.table_name)
    // 元数据由外键级联删除
    await trx('lowcode_models').where({ id }).where(tenantWhere(req)).del()
  })
  invalidateMetadataCache()
  return true
}

// ---------- 模型字段 ----------

export async function createField(req: AuthRequest, data: any) {
  const model = await db('lowcode_models')
    .where({ id: data.modelId })
    .where(tenantWhere(req))
    .first()
  if (!model) throw new AppError('模型不存在', 404)

  const fieldName = safeFieldName(data.fieldName)
  if (RESERVED_FIELDS.includes(fieldName)) {
    throw new AppError(`${fieldName} 为保留字段`, 400)
  }

  const exists = await db('lowcode_fields')
    .where({ model_id: data.modelId, field_name: fieldName })
    .where(tenantWhere(req))
    .first()
  if (exists) throw new AppError('字段已存在', 400)

  const id = newId()
  // 元数据写入与物理列创建放在同一事务，避免出现"有元数据无物理列"的脏状态
  await db.transaction(async (trx) => {
    await trx('lowcode_fields').insert(
      setTenantId({ id, ...{
        model_id: data.modelId,
        field_name: fieldName,
        display_name: data.displayName,
        type: data.type || 'string',
        length: data.length ?? 255,
        required: data.required ? 1 : 0,
        default_value: data.defaultValue,
        default_value_type: data.defaultValueType || 'constant',
        default_value_expr: data.defaultValueExpr || null,
        options: data.options ? JSON.stringify(data.options) : null,
        validation_rule: data.validationRule || null,
        dict_code: data.dictCode || null,
        ref_model: data.refModel || null,
        ref_display_field: data.refDisplayField || null,
        ref_relation: data.refRelation || null,
        ref_filter: data.refFilter ? JSON.stringify(data.refFilter) : null,
        sort: data.sort ?? 0,
        status: data.status ?? 1
      } }, req)
    )

    // 同步到物理表
    await addPhysicalColumn(model.table_name, fieldName, data, trx)
  })
  invalidateMetadataCache()

  return db('lowcode_fields').where({ id }).first()
}

export async function updateField(req: AuthRequest, id: string, data: any) {
  const field = await db('lowcode_fields')
    .where({ id })
    .where(tenantWhere(req))
    .first()
  if (!field) throw new AppError('字段不存在', 404)

  const model = await db('lowcode_models')
    .where({ id: field.model_id })
    .where(tenantWhere(req))
    .first()
  if (!model) throw new AppError('模型不存在', 404)

  // 类型变化时物理列需要重建（SQLite 不支持 ALTER COLUMN）
  const typeChanged = Boolean(data.type && data.type !== field.type)

  await db.transaction(async (trx) => {
    await trx('lowcode_fields')
      .where({ id })
      .where(tenantWhere(req))
      .update({
        display_name: data.displayName,
        type: data.type,
        length: data.length,
        required: data.required ? 1 : 0,
        default_value: data.defaultValue,
        default_value_type: data.defaultValueType || 'constant',
        default_value_expr: data.defaultValueExpr || null,
        options: data.options ? JSON.stringify(data.options) : null,
        validation_rule: data.validationRule || null,
        dict_code: data.dictCode || null,
        ref_model: data.refModel || null,
        ref_display_field: data.refDisplayField || null,
        ref_relation: data.refRelation || null,
        ref_filter: data.refFilter ? JSON.stringify(data.refFilter) : null,
        sort: data.sort,
        status: data.status
      })

    // 同步物理表字段类型
    await alterPhysicalColumn(model.table_name, field.field_name, data, trx)
  })
  invalidateMetadataCache()

  return db('lowcode_fields').where({ id }).first()
}

export async function deleteField(req: AuthRequest, id: string) {
  const field = await db('lowcode_fields')
    .where({ id })
    .where(tenantWhere(req))
    .first()
  if (!field) throw new AppError('字段不存在', 404)

  const model = await db('lowcode_models')
    .where({ id: field.model_id })
    .where(tenantWhere(req))
    .first()
  if (!model) throw new AppError('模型不存在', 404)

  await assertFieldNotReferencedByRelation(req, model.code, field.field_name)

  await db.transaction(async (trx) => {
    await trx('lowcode_fields').where({ id }).where(tenantWhere(req)).del()
    await rebuildTableWithoutColumns(model.table_name, [field.field_name])
  })
  invalidateMetadataCache()

  return true
}

export async function batchDeleteFields(req: AuthRequest, ids: number[]) {
  if (!ids?.length) throw new AppError('字段 ID 不能为空', 400)

  const fields = await db('lowcode_fields')
    .whereIn('id', ids)
    .where(tenantWhere(req))
  if (!fields.length) throw new AppError('字段不存在', 404)

  const modelIds = [...new Set(fields.map((f) => f.model_id))]
  if (modelIds.length > 1) throw new AppError('批量删除的字段必须属于同一个模型', 400)

  const model = await db('lowcode_models')
    .where({ id: modelIds[0] })
    .where(tenantWhere(req))
    .first()
  if (!model) throw new AppError('模型不存在', 404)

  for (const field of fields) {
    await assertFieldNotReferencedByRelation(req, model.code, field.field_name)
  }

  const columnsToRemove = fields.map((f) => f.field_name)

  await db.transaction(async (trx) => {
    await trx('lowcode_fields').whereIn('id', ids).where(tenantWhere(req)).del()
    await rebuildTableWithoutColumns(model.table_name, columnsToRemove)
  })
  invalidateMetadataCache()

  return true
}

async function assertFieldNotReferencedByRelation(req: AuthRequest, modelCode: string, fieldName: string) {
  const relation = await db('lowcode_model_relations')
    .where(tenantWhere(req))
    .where((builder) => {
      builder.where('source_model', modelCode).andWhere('source_field', fieldName)
    })
    .orWhere((builder) => {
      builder.where('target_model', modelCode).andWhere('target_field', fieldName)
    })
    .first()

  if (relation) {
    throw new AppError(
      `字段 "${fieldName}" 已被关联关系 "${relation.name || relation.code}" 引用，请先解除关系后再删除`,
      400
    )
  }
}

// ---------- 表单/列表配置 ----------

async function getFormConfig(req: AuthRequest, modelId: string) {
  const form = await db('lowcode_forms')
    .where({ model_id: modelId })
    .where(tenantWhere(req))
    .first()
  if (!form || !form.config) return null
  try {
    return typeof form.config === 'string' ? JSON.parse(form.config) : form.config
  } catch {
    return null
  }
}

async function getTableConfig(req: AuthRequest, modelId: string) {
  const table = await db('lowcode_tables')
    .where({ model_id: modelId })
    .where(tenantWhere(req))
    .first()
  if (!table || !table.config) return null
  try {
    return typeof table.config === 'string' ? JSON.parse(table.config) : table.config
  } catch {
    return null
  }
}

async function checkButtonPermission(
  req: AuthRequest,
  modelCode: string,
  action: string,
  actionType: 'toolbar' | 'rowAction',
  user?: any
) {
  if (!user) return
  const isAdmin = user?.roleId === SUPER_ADMIN_ROLE_ID || user?.permissions?.includes('*')
  if (isAdmin) return

  const model = await getModelByCode(req, modelCode)
  const tableConfig = await getTableConfig(req, model.id)
  if (!tableConfig) return

  const key = actionType === 'toolbar' ? 'toolbarPermissions' : 'rowActionPermissions'
  const permission = tableConfig[key]?.[action]
  if (!permission) return

  if (!user.permissions?.includes(permission)) {
    throw new AppError('无权执行该操作', 403)
  }
}

export async function saveForm(req: AuthRequest, data: any) {
  const model = await db('lowcode_models')
    .where({ id: data.modelId })
    .where(tenantWhere(req))
    .first()
  if (!model) throw new AppError('模型不存在', 404)

  const exists = await db('lowcode_forms')
    .where({ model_id: data.modelId })
    .where(tenantWhere(req))
    .first()
  if (exists) {
    await db('lowcode_forms')
      .where({ id: exists.id })
      .where(tenantWhere(req))
      .update({
        name: data.name,
        config: JSON.stringify(data.config),
        status: data.status ?? 1
      })
    invalidateMetadataCache()
    return db('lowcode_forms').where({ id: exists.id }).first()
  }

  const id = newId()
  await db('lowcode_forms').insert(
    setTenantId({ id, ...{
      model_id: data.modelId,
      name: data.name,
      config: JSON.stringify(data.config),
      status: data.status ?? 1
    } }, req)
  )
  invalidateMetadataCache()
  return db('lowcode_forms').where({ id }).first()
}

export async function saveTable(req: AuthRequest, data: any) {
  const model = await db('lowcode_models')
    .where({ id: data.modelId })
    .where(tenantWhere(req))
    .first()
  if (!model) throw new AppError('模型不存在', 404)

  const exists = await db('lowcode_tables')
    .where({ model_id: data.modelId })
    .where(tenantWhere(req))
    .first()
  if (exists) {
    await db('lowcode_tables')
      .where({ id: exists.id })
      .where(tenantWhere(req))
      .update({
        name: data.name,
        config: JSON.stringify(data.config),
        status: data.status ?? 1
      })
    invalidateMetadataCache()
    return db('lowcode_tables').where({ id: exists.id }).first()
  }

  const id = newId()
  await db('lowcode_tables').insert(
    setTenantId({ id, ...{
      model_id: data.modelId,
      name: data.name,
      config: JSON.stringify(data.config),
      status: data.status ?? 1
    } }, req)
  )
  invalidateMetadataCache()
  return db('lowcode_tables').where({ id }).first()
}

// ---------- 动态表操作 ----------

// 已补齐系统列索引的表（进程内幂等标记）
const indexEnsuredTables = new Set<string>()

/** 存量表一次性补齐系统列索引（动态表早期版本没有索引，租户过滤全表扫描） */
export async function ensureDynamicTableIndexes(tableName: string) {
  if (indexEnsuredTables.has(tableName)) return
  indexEnsuredTables.add(tableName)
  await createSystemColumnIndexes(tableName)
}

async function createPhysicalTable(tableName: string, executor: any = db) {
  const exists = await executor.schema.hasTable(tableName)
  if (exists) {
    indexEnsuredTables.add(tableName)
    return
  }

  await executor.schema.createTable(tableName, (table: any) => {
    table.string('id', 36).primary()
    table.string('tenant_id', 36).nullable()
    table.string('create_by', 36).nullable()
    table.string('update_by', 36).nullable()
    table.string('dept_id', 36).nullable()
    table.timestamp('create_time').defaultTo(db.fn.now())
    table.timestamp('update_time').defaultTo(db.fn.now())
  })

  // 系统列索引：tenant_id / create_by / dept_id / create_time 是最高频的过滤与排序条件
  await createSystemColumnIndexes(tableName, executor)
  indexEnsuredTables.add(tableName)
}

/** 按字段类型构建物理列（新增列与类型变更重建共用同一映射） */
function buildColumnByFieldType(table: any, columnName: string, fieldData: any, pluginDbType?: string) {
  if (pluginDbType) {
    buildColumn(table, columnName, pluginDbType, fieldData.length)
    return
  }

  switch (fieldData.type) {
    case 'string':
    case 'select':
    case 'radio':
    case 'date':
      table.string(columnName, fieldData.length || 255)
      break
    case 'text':
    case 'textarea':
      table.text(columnName)
      break
    case 'number':
    case 'integer':
      table.integer(columnName)
      break
    case 'boolean':
    case 'switch':
      table.tinyint(columnName)
      break
    case 'datetime':
      table.datetime(columnName)
      break
    case 'ref':
    case 'upload':
    case 'cascader':
      table.string(columnName, 36)
      break
    case 'rich-text':
      table.text(columnName)
      break
    default:
      table.string(columnName, 255)
  }
}

/** 字段类型 → 列类型种类（用于判断类型是否真的发生变化） */
function columnKindOfType(type: string, pluginDbType?: string): string {
  const dbType = pluginDbType || type
  switch (dbType) {
    case 'text':
    case 'textarea':
    case 'rich-text':
      return 'text'
    case 'number':
    case 'integer':
      return 'integer'
    case 'boolean':
    case 'switch':
    case 'tinyint':
      return 'tinyint'
    case 'datetime':
      return 'datetime'
    case 'decimal':
      return 'decimal'
    case 'json':
      return 'json'
    default:
      // string/select/radio/date/ref/upload/cascader 等都归为字符串列
      return 'string'
  }
}

/** SQLite 声明类型 → 列类型种类 */
function columnKindOfDeclaredType(declared: string): string {
  const upper = String(declared || '').toUpperCase()
  if (upper.includes('TINYINT') || upper.includes('BOOLEAN')) return 'tinyint'
  if (upper.includes('DATETIME') || upper.includes('TIMESTAMP')) return 'datetime'
  if (upper.includes('JSON')) return 'json'
  if (upper.includes('DECIMAL') || upper.includes('NUMERIC') || upper.includes('REAL') || upper.includes('FLOA') || upper.includes('DOUB')) return 'decimal'
  if (upper.includes('INT')) return 'integer'
  if (upper.includes('TEXT')) return 'text'
  return 'string'
}

async function addPhysicalColumn(tableName: string, columnName: string, fieldData: any, executor: any = db) {
  const exists = await executor.schema.hasColumn(tableName, columnName)
  if (exists) return

  const pluginDbType = await pluginService.getFieldDbType(fieldData.type)

  await executor.schema.table(tableName, (table: any) => {
    buildColumnByFieldType(table, columnName, fieldData, pluginDbType)
  })
}

/**
 * 字段类型变更时同步物理列。
 * SQLite 不支持 ALTER COLUMN，这里比较"列类型种类"，发生跨种类变化时
 * 通过重建物理表保留数据（同种类的长度调整如 varchar(255)→varchar(100) 不重建）。
 */
async function alterPhysicalColumn(tableName: string, columnName: string, fieldData: any, executor: any = db) {
  const pluginDbType = await pluginService.getFieldDbType(fieldData.type)
  const targetKind = columnKindOfType(fieldData.type, pluginDbType)

  const columns = await getTableColumns(tableName, executor)
  const current = columns.find((c: any) => c.name === columnName)

  if (!current) {
    // 物理列缺失（历史脏数据），直接补列
    await addPhysicalColumn(tableName, columnName, fieldData, executor)
    return true
  }

  if (columnKindOfDeclaredType(current.type) === targetKind) {
    // 类型种类未变化，无需重建
    return true
  }

  // 跨种类变更：重建表保留数据。
  // 注意：新列不加 NOT NULL/默认值约束，避免历史 NULL 数据迁移失败
  await rebuildTableWithColumnTypes(tableName, {
    alterColumnName: columnName,
    alterColumn: (table, name) => buildColumnByFieldType(table, name, fieldData, pluginDbType)
  }, executor)

  return true
}

// ---------- 权限 ----------

export async function getModelPermission(req: AuthRequest, modelCode: string, user?: any) {
  const model = await getModelByCode(req, modelCode)
  const permission = model.data_permission || 'all'
  const currentUser = normalizeUser(user || req.user)

  // 管理员拥有全部权限
  if (currentUser.isAdmin) {
    return {
      dataScope: 'all',
      canCreate: true,
      canEdit: true,
      canDelete: true,
      canExport: true,
      canImport: true,
      canDesign: true,
      fieldPermissions: {}
    }
  }

  // 根据数据权限范围决定操作权限
  if (permission === 'none') {
    return {
      dataScope: 'none',
      canCreate: false,
      canEdit: false,
      canDelete: false,
      canExport: false,
      canImport: false,
      canDesign: false,
      fieldPermissions: await getFieldPermissionMap(req, modelCode, currentUser.roleId)
    }
  }

  return {
    dataScope: permission,
    canCreate: true,
    canEdit: true,
    canDelete: true,
    canExport: true,
    canImport: true,
    canDesign: false,
    fieldPermissions: await getFieldPermissionMap(req, modelCode, currentUser.roleId)
  }
}

// ---------- 动态 CRUD ----------

export async function dynamicList(req: AuthRequest, modelCode: string, query: any, user?: any) {
  const model = await getModelByCode(req, modelCode)
  const { keyword, filters, sortBy, sortOrder, expand } = query

  // 存量动态表补齐系统列索引（进程内幂等）
  await ensureDynamicTableIndexes(model.table_name)

  // pageSize 上限保护，防止一次性拉取过大结果集
  const page = Math.max(Number(query.page) || 1, 1)
  const pageSize = Math.min(Math.max(Number(query.pageSize) || 10, 1), 1000)

  const fields = model.fields.filter((f: any) => f.status === 1)
  const fieldNames = fields.map((f: any) => f.field_name)
  const refFields = fields.filter((f: any) => f.type === 'ref' && f.ref_model && f.ref_display_field)
  const expands = await relationService.resolveExpands(req, modelCode, expand)
  const expandRelSet = new Set(expands.map((e) => e.field.field_name))

  // 构建主查询，包含旧版 ref 关联字段显示值
  // JOIN 对全部 ref 字段生效（关键字搜索/排序依赖），仅 _display 列按未展开字段输出
  const displayRefFields = refFields.filter((f: any) => !expandRelSet.has(f.field_name))
  const selectColumns = [`${model.table_name}.*`, ...displayRefFields.map((f: any) => `ref_${f.field_name}.${f.ref_display_field} as ${f.field_name}_display`)]
  const builder = db(model.table_name)
    .where(tenantWhere(req))
    .select(selectColumns)

  for (const field of refFields) {
    const refModel = await getModelByCode(req, field.ref_model)
    builder.leftJoin(
      `${refModel.table_name} as ref_${field.field_name}`,
      `${model.table_name}.${field.field_name}`,
      `ref_${field.field_name}.id`
    )
  }

  // 数据权限过滤
  const currentUser = normalizeUser(user || req.user)
  await applyDataPermissionWhere(req, builder, modelCode, currentUser)

  // 关键词模糊搜索（ref 字段只能搜索已 JOIN 的别名，被 expand 的字段不在 JOIN 内）
  if (keyword && fields.length) {
    const searchFields = fields
      .filter((f: any) => ['string', 'text', 'textarea'].includes(f.type))
      .map((f: any) => `${model.table_name}.${f.field_name}`)
      .concat(refFields.map((f: any) => `ref_${f.field_name}.${f.ref_display_field}`))

    if (searchFields.length) {
      builder.where((qb) => {
        searchFields.forEach((field: string, index: number) => {
          if (index === 0) {
            qb.where(field, 'like', `%${keyword}%`)
          } else {
            qb.orWhere(field, 'like', `%${keyword}%`)
          }
        })
      })
    }
  }

  // 高级查询条件
  const parsedFilters = queryService.parseFilters(filters)

  const resolveField = (f: string, op?: string) => {
    const refField = refFields.find((rf: any) => rf.field_name === f)
    // ref 字段仅在 like 类操作时走显示值别名；eq/ne/in 按原始外键值过滤（子表明细加载、下拉选中值）
    if (refField && (!op || op === 'like' || op === 'notLike')) return `ref_${f}.${refField.ref_display_field}`
    return `${model.table_name}.${f}`
  }

  if (parsedFilters) {
    if (Array.isArray(parsedFilters)) {
      // 旧格式简单条件数组
      parsedFilters.forEach((condition: any) => {
        const { field, operator, value } = condition
        if (value === undefined || value === '' || value === null || !field) return
        queryService.applyCondition(builder, { field, op: operator, value }, resolveField)
      })
    } else {
      // 新格式复杂条件对象
      queryService.applyCondition(builder, parsedFilters, resolveField)
    }
  }

  const total = await builder.clone().count({ count: '*' }).first()

  // 排序
  if (sortBy && fieldNames.includes(sortBy)) {
    const order = sortOrder === 'ascending' ? 'asc' : 'desc'
    const sortField = refFields.find((f: any) => f.field_name === sortBy)
      ? `${sortBy}_display`
      : `${model.table_name}.${sortBy}`
    builder.orderBy(sortField, order)
  } else {
    builder.orderBy(`${model.table_name}.id`, 'desc')
  }

  let list = await builder
    .offset((Number(page) - 1) * Number(pageSize))
    .limit(Number(pageSize))

  // 填充 expand 关联数据
  list = await relationService.fillAllExpands(req, list, expands, currentUser)

  // 附加流程状态
  const flowDef = await flowService.getFlowDefinitionByModelCode(req, modelCode)
  if (flowDef && list.length) {
    const businessKeys = list.map((r: any) => r.id)
    const instances = await db('flow_instances')
      .where(tenantWhere(req))
      .where({ flow_code: flowDef.code })
      .whereIn('business_key', businessKeys)
    const instanceIds = instances.map((i) => i.id)
    const tasks = instanceIds.length
      ? await db('flow_tasks')
        .where(tenantWhere(req))
        .whereIn('instance_id', instanceIds)
        .where('status', 'pending')
      : []
    const instanceMap = new Map(instances.map((i) => [i.business_key, i]))
    const taskMap = new Map(tasks.map((t) => [t.instance_id, t]))
    for (const row of list) {
      const instance = instanceMap.get(row.id)
      if (instance) {
        const task = taskMap.get(instance.id)
        row.__flow_status = instance.status
        row.__flow_task_id = task?.id || null
      }
    }
  }

  const filteredList = await filterHiddenFields(req, modelCode, list, currentUser)

  return {
    list: filteredList,
    total: Number(total?.count || 0),
    page: Number(page),
    pageSize: Number(pageSize)
  }
}

export async function dynamicDetail(req: AuthRequest, modelCode: string, id: string, user?: any, query: any = {}) {
  const model = await getModelByCode(req, modelCode)
  const row = await db(model.table_name)
    .where(tenantWhere(req))
    .where({ id })
    .first()
  if (!row) throw new AppError('记录不存在', 404)
  const currentUser = normalizeUser(user || req.user)
  await assertDataPermissionRow(req, modelCode, id, currentUser)

  // 填充 expand 关联数据
  const expands = await relationService.resolveExpands(req, modelCode, query.expand)
  const [filledRow] = await relationService.fillAllExpands(req, [row], expands, currentUser)

  return filterHiddenFields(req, modelCode, [filledRow], currentUser).then((rows) => rows[0])
}

function computeDefaultValue(field: any, data: any, user?: any) {
  const type = field.default_value_type
  const expr = field.default_value_expr
  if (!type || type === 'constant') return expr
  if (type === 'currentUser') return user?.id ?? null
  if (type === 'currentDept') return user?.deptId ?? null
  if (type === 'currentTime') {
    const now = new Date()
    if (field.type === 'date') return now.toISOString().slice(0, 10)
    if (field.type === 'datetime') return now.toISOString().slice(0, 19).replace('T', ' ')
    return now.toISOString()
  }
  if (type === 'field') return expr ? data[expr] : undefined
  if (type === 'expr') {
    try {
      const fn = new Function('ctx', `with(ctx) { return (${expr}) }`)
      return fn({ ...data, user, now: new Date() })
    } catch (error) {
      console.error(`默认值表达式执行失败: ${expr}`, error)
      return undefined
    }
  }
  return undefined
}

function setDynamicTenantId(req: AuthRequest, data: any) {
  const tenantId = getTenantId(req)
  if (tenantId !== null) {
    data.tenant_id = tenantId
  } else if (req.user) {
    data.tenant_id = req.user.tenantId ?? GLOBAL_TENANT_ID
  }
  return data
}

export async function dynamicCreate(req: AuthRequest, modelCode: string, data: any, user?: any) {
  await checkButtonPermission(req, modelCode, 'create', 'toolbar', user)
  const model = await getModelByCode(req, modelCode)

  // 读取表单配置中的编码规则，为空字段自动生成编码（未在表单显示的字段不生成）
  const formConfig = await getFormConfig(req, model.id)
  if (formConfig?.fields) {
    for (const field of formConfig.fields) {
      if (!field.codingRule) continue
      if (field.inForm === false) continue
      if (data[field.field] !== undefined && data[field.field] !== '' && data[field.field] !== null) continue
      data[field.field] = await generateCode(req, field.codingRule)
    }
  }

  // 为空字段填充默认值
  for (const field of model.fields) {
    if (!field.default_value_type) continue
    if (data[field.field_name] !== undefined && data[field.field_name] !== '' && data[field.field_name] !== null) continue
    const value = computeDefaultValue(field, data, user)
    if (value !== undefined) {
      data[field.field_name] = value
    }
  }

  const currentUser = normalizeUser(user || req.user)
  await validateDynamicData(req, model.fields, data)
  await assertFieldWritable(req, modelCode, data, currentUser)
  const pluginFieldMap = await getPluginFieldMap(req)
  const cleanData = await sanitizeData(model.fields, data, pluginFieldMap)
  await relationService.assertRelationValuesValid(req, modelCode, cleanData)
  if (user) {
    cleanData.create_by = user.id
    cleanData.update_by = user.id
    cleanData.dept_id = user.deptId || null
  }
  setDynamicTenantId(req, cleanData)
  const id = newId()
  try {
    await db(model.table_name).insert({ id, ...cleanData })
  } catch (error: any) {
    // 唯一约束冲突（如一对一外键重复）转为可读提示
    if (/UNIQUE constraint failed/i.test(String(error?.message))) {
      throw new AppError('保存失败：违反唯一约束，相同记录已存在', 400)
    }
    throw error
  }

  const createdRow = await db(model.table_name)
    .where(tenantWhere(req))
    .where({ id })
    .first()

  // 按子表配置同步提交的明细行（布局子表或运行时默认子表）
  const subConfigs = await getEffectiveSubtableConfigs(req, model, formConfig)
  if (subConfigs.length) {
    await syncSubtableRows(req, createdRow, subConfigs, data, user)
  }

  // 记录审计日志
  await auditService.logAudit(req, {
    modelCode,
    recordId: id,
    action: 'create',
    after: createdRow,
    user
  })

  // 如果模型绑定了启用状态的流程，自动启动流程实例
  try {
    const flowDef = await flowService.getFlowDefinitionByModelCode(req, modelCode)
    if (flowDef) {
      await flowService.startFlowInstance(req, flowDef.code, id, cleanData, user)
    }
  } catch (error) {
    console.error('启动流程失败', error)
  }

  return db(model.table_name)
    .where(tenantWhere(req))
    .where({ id })
    .first()
}

export async function dynamicUpdate(req: AuthRequest, modelCode: string, id: string, data: any, user?: any) {
  await checkButtonPermission(req, modelCode, 'edit', 'rowAction', user)
  const model = await getModelByCode(req, modelCode)
  const currentUser = normalizeUser(user || req.user)
  await assertDataPermissionRow(req, modelCode, id, currentUser)
  const beforeRow = await db(model.table_name)
    .where(tenantWhere(req))
    .where({ id })
    .first()
  await validateDynamicData(req, model.fields, data)
  await assertFieldWritable(req, modelCode, data, currentUser)
  const pluginFieldMap = await getPluginFieldMap(req)
  const cleanData = await sanitizeData(model.fields, data, pluginFieldMap)
  await relationService.assertRelationValuesValid(req, modelCode, cleanData)
  cleanData.update_time = db.fn.now()
  if (user) {
    cleanData.update_by = user.id
  }
  await db(model.table_name)
    .where(tenantWhere(req))
    .where({ id })
    .update(cleanData)
  const afterRow = await db(model.table_name)
    .where(tenantWhere(req))
    .where({ id })
    .first()

  // 按子表配置同步提交的明细行（布局子表或运行时默认子表）
  const formConfig = await getFormConfig(req, model.id)
  const subConfigs = await getEffectiveSubtableConfigs(req, model, formConfig)
  if (subConfigs.length) {
    await syncSubtableRows(req, afterRow, subConfigs, data, user)
  }

  await auditService.logAudit(req, {
    modelCode,
    recordId: id,
    action: 'update',
    before: beforeRow,
    after: afterRow,
    user
  })

  return afterRow
}

export async function dynamicDelete(req: AuthRequest, modelCode: string, id: string, user?: any) {
  await checkButtonPermission(req, modelCode, 'delete', 'rowAction', user)
  const model = await getModelByCode(req, modelCode)
  const currentUser = normalizeUser(user || req.user)
  await assertDataPermissionRow(req, modelCode, id, currentUser)
  const beforeRow = await db(model.table_name)
    .where(tenantWhere(req))
    .where({ id })
    .first()
  await db(model.table_name)
    .where(tenantWhere(req))
    .where({ id })
    .del()

  // 按表单布局子表配置级联删除子表明细
  await cascadeDeleteSubtableRows(req, model, beforeRow)

  if (beforeRow) {
    await auditService.logAudit(req, {
      modelCode,
      recordId: id,
      action: 'delete',
      before: beforeRow,
      user
    })
  }

  return true
}

export async function dynamicBatchDelete(req: AuthRequest, modelCode: string, ids: (string | number)[], user?: any) {
  await checkButtonPermission(req, modelCode, 'batchDelete', 'toolbar', user)
  const model = await getModelByCode(req, modelCode)
  if (!ids || !ids.length) throw new AppError('未选择记录', 400)
  const currentUser = normalizeUser(user || req.user)
  for (const id of ids) {
    await assertDataPermissionRow(req, modelCode, String(id), currentUser)
  }
  const rows = await db(model.table_name)
    .where(tenantWhere(req))
    .whereIn('id', ids)
  await db(model.table_name)
    .where(tenantWhere(req))
    .whereIn('id', ids)
    .del()

  // 批量删除同样按表单布局级联清理子表明细
  for (const row of rows) {
    await cascadeDeleteSubtableRows(req, model, row)
  }

  for (const row of rows) {
    await auditService.logAudit(req, {
      modelCode,
      recordId: row.id,
      action: 'delete',
      before: row,
      user
    })
  }

  return true
}

export async function dynamicImport(req: AuthRequest, modelCode: string, rows: any[], user?: any) {
  await checkButtonPermission(req, modelCode, 'import', 'toolbar', user)
  const model = await getModelByCode(req, modelCode)
  const currentUser = normalizeUser(user || req.user)
  if (!rows || !rows.length) throw new AppError('导入数据不能为空', 400)
  for (const row of rows) {
    await assertFieldWritable(req, modelCode, row, currentUser)
  }
  const pluginFieldMap = await getPluginFieldMap(req)
  const cleanRows = await Promise.all(rows.map((row) => sanitizeData(model.fields, row, pluginFieldMap)))
  for (const row of cleanRows) {
    row.id = newId()
    setDynamicTenantId(req, row)
    if (user) {
      row.create_by = user.id
      row.update_by = user.id
      row.dept_id = user.deptId || null
    }
  }
  const insertedIds = cleanRows.map((row) => row.id as string)
  await db(model.table_name).insert(cleanRows)

  for (let i = 0; i < cleanRows.length; i++) {
    const recordId = insertedIds[i]
    if (!recordId) continue
    const afterRow = await db(model.table_name)
      .where(tenantWhere(req))
      .where({ id: recordId })
      .first()
    await auditService.logAudit(req, {
      modelCode,
      recordId,
      action: 'create',
      after: afterRow,
      user
    })
  }

  return { count: cleanRows.length }
}

export async function exportDynamicExcel(req: AuthRequest, modelCode: string, options: { ids?: (string | number)[]; columns?: any[] }, user?: any) {
  await checkButtonPermission(req, modelCode, 'export', 'toolbar', user)
  const model = await getModelByCode(req, modelCode)
  const fields = model.fields.filter((f: any) => f.status === 1)

  // 如果没有指定列，使用全部字段
  let exportColumns: any[] = options.columns || fields.map((f: any) => ({
    field: f.field_name,
    label: f.display_name || f.field_name,
    type: f.type,
    format: '',
    dictCode: f.dict_code,
    refModel: f.ref_model,
    refDisplayField: f.ref_display_field
  }))

  // 过滤无效列
  const fieldMap = new Map(fields.map((f: any) => [f.field_name, f]))
  exportColumns = exportColumns.filter((col: any) => fieldMap.has(col.field))

  // 查询数据
  let list: any[]
  const currentUser = normalizeUser(user || req.user)
  if (options.ids && options.ids.length) {
    for (const id of options.ids) {
      await assertDataPermissionRow(req, modelCode, String(id), currentUser)
    }
    list = await db(model.table_name)
      .where(tenantWhere(req))
      .whereIn('id', options.ids)
    list = await filterHiddenFields(req, modelCode, list, currentUser)
  } else {
    const result = await dynamicList(req, modelCode, { page: 1, pageSize: 10000 }, user)
    list = result.list
  }

  // 预加载字典数据
  const typedFieldMap = fieldMap as Map<string, any>
  const dictCodes = new Set<string>()
  for (const col of exportColumns) {
    const field = typedFieldMap.get(col.field)
    if (field?.dict_code) dictCodes.add(field.dict_code)
  }
  const dictData = await loadDictMap(req, [...dictCodes])

  // 构建表头和行
  const headers = exportColumns.map((col: any) => col.label)
  const rows = list.map((row: any) => exportColumns.map((col: any) => formatExportValue(row, col, typedFieldMap, dictData)))

  const worksheet = XLSX.utils.aoa_to_sheet([headers, ...rows])
  const workbook = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(workbook, worksheet, model.name || '数据')

  return XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' })
}

async function loadDictMap(req: AuthRequest, dictCodes: string[]): Promise<Map<string, Map<string, string>>> {
  const result = new Map<string, Map<string, string>>()
  if (!dictCodes.length) return result

  const dicts = await db('dicts')
    .whereIn('code', dictCodes)
    .where(tenantWhere(req))
    .where('status', 1)
  if (!dicts.length) return result

  const dictIds = dicts.map((d) => d.id)
  const items = await db('dict_items')
    .whereIn('dict_id', dictIds)
    .where(tenantWhere(req))
    .where('status', 1)
    .orderBy('sort', 'asc')

  for (const dict of dicts) {
    const map = new Map<string, string>()
    for (const item of items.filter((i) => i.dict_id === dict.id)) {
      map.set(String(item.value), item.label)
    }
    result.set(dict.code, map)
  }
  return result
}

function formatExportValue(row: any, col: any, fieldMap: Map<string, any>, dictData: Map<string, any>) {
  const value = row[col.field]
  if (value === undefined || value === null) return ''

  const field = fieldMap.get(col.field)

  // 关联字段显示值
  if (col.type === 'ref' || col.refModel || field?.type === 'ref') {
    return row[`${col.field}_display`] ?? value
  }

  // 字典转换
  if (field?.dict_code) {
    const dict = dictData.get(field.dict_code)
    if (dict) {
      return dict.get(String(value)) ?? value
    }
    return value
  }

  // 布尔转换
  if (field?.type === 'boolean' || field?.type === 'switch' || col.format === 'boolean') {
    return value === 1 || value === true || value === '1' ? '是' : '否'
  }

  // 格式化
  switch (col.format) {
    case 'date':
      return String(value).slice(0, 10)
    case 'datetime':
      return String(value).replace('T', ' ').slice(0, 19)
    case 'money':
      return Number(value).toFixed(2)
    case 'percent':
      return (Number(value) * 100).toFixed(2) + '%'
    default:
      return value
  }
}

export async function importDynamicExcel(req: AuthRequest, modelCode: string, buffer: Buffer, user?: any) {
  const model = await getModelByCode(req, modelCode)
  const fields = model.fields.filter((f: any) => f.status === 1)
  const fieldMap = new Map<string, any>(fields.map((f: any) => [f.display_name || f.field_name, f]))

  const workbook = XLSX.read(buffer, { type: 'buffer' })
  const worksheet = workbook.Sheets[workbook.SheetNames[0]]
  const json = XLSX.utils.sheet_to_json(worksheet, { header: 1 }) as any[][]

  if (json.length < 2) throw new AppError('Excel 文件为空或格式错误', 400)

  const headers = json[0].map((h: any) => String(h).trim())
  const dataRows = json.slice(1)

  const successes: any[] = []
  const failures: { row: number; reason: string }[] = []

  for (let i = 0; i < dataRows.length; i++) {
    const rowValues = dataRows[i]
    if (rowValues.every((v: any) => v === undefined || v === '' || v === null)) continue

    const row: any = {}
    headers.forEach((header: string, index: number) => {
      const field = fieldMap.get(header)
      if (!field) return
      row[field.field_name] = rowValues[index]
    })

    try {
      const created = await dynamicCreate(req, modelCode, row, user)
      successes.push(created)
    } catch (error: any) {
      failures.push({ row: i + 2, reason: error.message || '创建失败' })
    }
  }

  return {
    total: dataRows.length,
    success: successes.length,
    failure: failures.length,
    failures
  }
}

export async function getImportTemplate(req: AuthRequest, modelCode: string) {
  const model = await getModelByCode(req, modelCode)
  const fields = model.fields
    .filter((f: any) => f.status === 1 && !['id', 'create_time', 'update_time'].includes(f.field_name))

  const headers = fields.map((f: any) => f.display_name || f.field_name)
  const example = fields.map((f: any) => {
    switch (f.type) {
      case 'number': return 0
      case 'boolean': return '是'
      case 'date': return '2024-01-01'
      case 'datetime': return '2024-01-01 12:00:00'
      case 'select': return '选项1'
      default: return '示例'
    }
  })

  const worksheet = XLSX.utils.aoa_to_sheet([headers, example])
  const workbook = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(workbook, worksheet, '导入模板')

  return XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' })
}

async function validateDynamicData(req: AuthRequest, fields: any[], data: any) {
  const ruleFields = fields.filter((f: any) => f.validation_rule && data[f.field_name] !== undefined && data[f.field_name] !== '' && data[f.field_name] !== null)
  if (!ruleFields.length) return

  const items = ruleFields.map((f: any) => ({
    code: f.validation_rule,
    value: String(data[f.field_name])
  }))

  const results = await validateBatch(req, items)
  const errors = results.filter((r) => !r.valid)
  if (errors.length) {
    throw new AppError(errors.map((e) => e.message).join('；'), 400)
  }
}

async function sanitizeData(fields: any[], data: any, pluginFieldMap?: Record<string, any>) {
  const result: any = {}
  const fieldMap = new Map(fields.map((f) => [f.field_name, f]))
  const pluginMap = pluginFieldMap || {}

  Object.entries(data).forEach(([key, value]) => {
    if (RESERVED_FIELDS.includes(key)) return
    const field = fieldMap.get(key)
    if (!field) return

    const pluginMeta = pluginMap[field.type]

    // 插件字段类型按 dbType 转换
    if (pluginMeta?.dbType) {
      const dbType = pluginMeta.dbType
      if (dbType === 'integer' || dbType === 'tinyint') {
        result[key] = value === '' || value === undefined || value === null ? null : Number(value)
      } else if (dbType === 'boolean') {
        result[key] = parseBooleanValue(value) ? 1 : 0
      } else if (dbType === 'datetime') {
        result[key] = value === '' || value === undefined || value === null ? null : String(value).replace('T', ' ').slice(0, 19)
      } else if (dbType === 'date') {
        result[key] = value === '' || value === undefined || value === null ? null : String(value).slice(0, 10)
      } else {
        result[key] = value === '' ? null : value
      }
      return
    }

    // 内置类型转换
    if (field.type === 'number' || field.type === 'integer') {
      result[key] = value === '' || value === undefined || value === null ? null : Number(value)
    } else if (field.type === 'boolean' || field.type === 'switch') {
      result[key] = parseBooleanValue(value) ? 1 : 0
    } else if (field.type === 'date') {
      result[key] = value === '' || value === undefined || value === null ? null : String(value).slice(0, 10)
    } else if (field.type === 'datetime') {
      result[key] = value === '' || value === undefined || value === null ? null : String(value).replace('T', ' ').slice(0, 19)
    } else {
      result[key] = value === '' ? null : value
    }
  })

  return result
}

function parseBooleanValue(value: any): boolean {
  if (typeof value === 'boolean') return value
  if (typeof value === 'number') return value === 1
  if (typeof value === 'string') {
    const v = value.trim().toLowerCase()
    return v === '1' || v === '是' || v === 'yes' || v === 'true' || v === 'y'
  }
  return false
}

// ---------- 主子表同步 ----------

interface SubtableConfig {
  /** 表单模型中的数据键（formModel 上的数组字段名） */
  field: string
  /** 子模型编码 */
  subModelCode: string
  /** 子模型外键字段 */
  foreignField: string
  /** 主表关联字段（默认 id） */
  localField: string
  /** 形态：list 子表（默认）/ one 一对一（对象单行，按外键 upsert，清空即删除） */
  mode?: 'list' | 'one'
}

/**
 * 从表单布局中提取子表配置，兼容两种布局形态：
 * - 页面设计器节点树：{ components: [...] }，节点 type 为 form-subtable，配置在 props 上
 * - 旧版 FormLayout：{ children: [...] }，节点 type 为 subtable，配置直接在节点上
 */
export function extractSubtableConfigs(layout: any): SubtableConfig[] {
  const configs: SubtableConfig[] = []
  const visit = (node: any) => {
    if (!node || typeof node !== 'object') return
    if (Array.isArray(node)) {
      node.forEach(visit)
      return
    }
    if (node.type === 'form-subtable' || node.type === 'subtable' || node.type === 'form-one') {
      const props = node.props || node
      if (props.field && props.subModelCode && props.foreignField) {
        configs.push({
          field: props.field,
          subModelCode: props.subModelCode,
          foreignField: props.foreignField,
          localField: props.localField || 'id',
          mode: node.type === 'form-one' ? 'one' : 'list'
        })
      }
    }
    if (Array.isArray(node.children)) node.children.forEach(visit)
  }
  if (Array.isArray(layout?.components)) layout.components.forEach(visit)
  else if (Array.isArray(layout?.children)) layout.children.forEach(visit)
  return configs
}

/**
 * 从 hasMany 关联推导默认子表配置：数据键取关系编码（与前端运行时默认布局的推导保持一致）。
 */
async function deriveSubtableConfigsFromRelations(req: AuthRequest, modelCode: string): Promise<SubtableConfig[]> {
  const relations = await db('lowcode_model_relations')
    .where(tenantWhere(req))
    .where({ source_model: modelCode, relation_type: 'hasMany', status: 1 })
  return relations.map((r: any) => ({
    field: r.code,
    subModelCode: r.target_model,
    foreignField: r.target_field,
    localField: r.source_field || 'id'
  }))
}

/**
 * 生效的子表配置：优先取布局中的子表节点；
 * 没有时按表单配置的 useDefaultSubtable（默认开启）从 hasMany 关联推导运行时默认子表。
 */
async function getEffectiveSubtableConfigs(req: AuthRequest, model: any, formConfig: any): Promise<SubtableConfig[]> {
  // 生效布局优先（布局已独立为 lowcode_form_layouts，单模型多布局单个生效）
  const activeLayout = await formLayoutService.getActiveFormLayout(req, model.id)
  if (activeLayout) {
    const configs = extractSubtableConfigs(activeLayout.config)
    if (configs.length) return configs
  }
  if (formConfig?.useDefaultSubtable === false) return []
  return deriveSubtableConfigsFromRelations(req, model.code)
}

/**
 * 一对一同步：data[field] 为从表行对象（非数组），mainRowValue 由调用方传入主记录行。
 * 对象含有效值 → 按外键 upsert（存在则更新，否则插入）；对象全空/缺失 → 删除该外键行。
 * 依赖从表外键唯一索引保证一对一。
 */
async function syncOneToOneRow(req: AuthRequest, cfg: SubtableConfig, row: any, mainRow: any, user?: any) {
  const subModel = await getModelByCode(req, cfg.subModelCode)
  const subFieldNames = new Set(subModel.fields.filter((f: any) => f.status === 1).map((f: any) => f.field_name))
  if (!subFieldNames.has(cfg.foreignField)) {
    throw new AppError(`子表模型 ${cfg.subModelCode} 不存在外键字段 ${cfg.foreignField}`, 400)
  }
  const localValue = mainRow[cfg.localField] ?? mainRow.id
  if (localValue === undefined || localValue === null) return

  const pluginFieldMap = await getPluginFieldMap(req)
  const raw = row && typeof row === 'object' && !Array.isArray(row) ? row : {}
  const clean = await sanitizeData(subModel.fields, raw, pluginFieldMap)
  delete clean[cfg.foreignField]
  const hasValue = Object.values(clean).some((v) => v !== null && v !== undefined && v !== '')

  const existing = await db(subModel.table_name)
    .where(tenantWhere(req))
    .where(cfg.foreignField, localValue)
    .first()

  if (!hasValue) {
    // 全空/缺失 → 删除从表行（与子表"清空即删除"语义一致）
    if (existing) {
      await db(subModel.table_name)
        .where(tenantWhere(req))
        .where({ id: existing.id })
        .del()
    }
    return
  }

  const payload: any = {
    ...clean,
    update_time: db.fn.now()
  }
  if (user) payload.update_by = user.id

  if (existing) {
    await db(subModel.table_name)
      .where(tenantWhere(req))
      .where({ id: existing.id })
      .update(payload)
    return
  }

  const newRowId = newId()
  await db(subModel.table_name).insert(
    setTenantId(
      {
        id: newRowId,
        ...clean,
        [cfg.foreignField]: localValue,
        ...(user ? { create_by: user.id, update_by: user.id, dept_id: user.deptId || null } : {})
      },
      req
    )
  )
}

/**
 * 按子表配置把提交数据中的数组行同步到子模型物理表。
 * 同步策略：按行 id 增量同步——带已存在 id 的更新，无 id 的新增，
 * 数据库中存在但未提交的行删除（以本次提交为准的全量同步）。
 */
async function syncSubtableRows(
  req: AuthRequest,
  mainRow: any,
  configs: SubtableConfig[],
  data: any,
  user?: any
) {
  for (const cfg of configs) {
    if (cfg.mode === 'one') {
      // 键缺失（如前端加载失败保护剥离）时跳过，保留已有数据；显式对象才执行 upsert/删除
      if (data[cfg.field] !== undefined) {
        await syncOneToOneRow(req, cfg, data[cfg.field], mainRow, user)
      }
      continue
    }
    const rows = data[cfg.field]
    if (!Array.isArray(rows)) continue

    const subModel = await getModelByCode(req, cfg.subModelCode)
    const subFieldNames = new Set(subModel.fields.filter((f: any) => f.status === 1).map((f: any) => f.field_name))
    if (!subFieldNames.has(cfg.foreignField)) {
      throw new AppError(`子表模型 ${cfg.subModelCode} 不存在外键字段 ${cfg.foreignField}`, 400)
    }

    const localValue = mainRow[cfg.localField] ?? mainRow.id
    if (localValue === undefined || localValue === null) continue

    const pluginFieldMap = await getPluginFieldMap(req)
    const existingRows = await db(subModel.table_name)
      .where(tenantWhere(req))
      .where(cfg.foreignField, localValue)
    const existingMap = new Map(existingRows.map((r: any) => [r.id, r]))
    const keepIds = new Set<string>()
    const toInsert: any[] = []

    for (const raw of rows) {
      if (!raw || typeof raw !== 'object') continue
      // 行 id 属保留字段，sanitizeData 会丢弃，需先取出用于增量匹配
      const rowId: string | undefined = typeof raw.id === 'string' && raw.id ? raw.id : undefined
      const clean = await sanitizeData(subModel.fields, raw, pluginFieldMap)
      delete clean[cfg.foreignField]

      // 全空行（只点了新增行未填写）不落库
      const hasValue = Object.values(clean).some((v) => v !== null && v !== undefined && v !== '')
      if (!hasValue) continue

      if (rowId && existingMap.has(rowId)) {
        keepIds.add(rowId)
        await db(subModel.table_name)
          .where(tenantWhere(req))
          .where({ id: rowId })
          .update({
            ...clean,
            update_time: db.fn.now(),
            ...(user ? { update_by: user.id } : {})
          })
      } else {
        toInsert.push(clean)
      }
    }

    // 先删旧行再插新行：兼容外键唯一索引的一对一子表（需先释放外键槽位）
    const removeIds = existingRows.filter((r: any) => !keepIds.has(r.id)).map((r: any) => r.id)
    if (removeIds.length) {
      await db(subModel.table_name)
        .where(tenantWhere(req))
        .whereIn('id', removeIds)
        .del()
    }

    for (const clean of toInsert) {
      const newRowId = newId()
      keepIds.add(newRowId)
      const insertData = setTenantId({
        id: newRowId,
        ...clean,
        [cfg.foreignField]: localValue,
        ...(user ? { create_by: user.id, update_by: user.id, dept_id: user.deptId || null } : {})
      }, req)
      try {
        await db(subModel.table_name).insert(insertData)
      } catch (error: any) {
        // 外键唯一索引（一对一）冲突时给出可读提示
        if (/UNIQUE constraint failed/i.test(String(error?.message))) {
          throw new AppError('保存失败：子表数据违反唯一约束（一条记录仅允许一行），请检查后重试', 400)
        }
        throw error
      }
    }
  }
}

/** 删除主记录时按子表配置级联删除子表明细（布局子表或运行时默认子表） */
async function cascadeDeleteSubtableRows(req: AuthRequest, model: any, mainRow: any) {
  const formConfig = await getFormConfig(req, model.id)
  const configs = await getEffectiveSubtableConfigs(req, model, formConfig)
  for (const cfg of configs) {
    const localValue = mainRow?.[cfg.localField] ?? mainRow?.id
    if (localValue === undefined || localValue === null) continue
    try {
      const subModel = await getModelByCode(req, cfg.subModelCode)
      await db(subModel.table_name)
        .where(tenantWhere(req))
        .where(cfg.foreignField, localValue)
        .del()
    } catch (error) {
      // 子模型可能已被删除，此时无子表数据可清理，忽略即可
      console.error(`级联删除子表 ${cfg.subModelCode} 失败`, error)
    }
  }
}

// ---------- 编码规则 ----------

export async function getCodingRules(req: AuthRequest) {
  return db('lowcode_coding_rules')
    .where(tenantWhere(req))
    .orderBy('id', 'desc')
}

export async function createCodingRule(req: AuthRequest, data: any) {
  const id = newId()
  await db('lowcode_coding_rules').insert(
    setTenantId({ id, ...{
      code: data.code,
      name: data.name,
      prefix: data.prefix,
      date_format: data.dateFormat,
      seq_length: data.seqLength ?? 4,
      current_seq: 0,
      status: data.status ?? 1
    } }, req)
  )
  return db('lowcode_coding_rules').where({ id }).first()
}

export async function updateCodingRule(req: AuthRequest, id: string, data: any) {
  const rule = await db('lowcode_coding_rules')
    .where({ id })
    .where(tenantWhere(req))
    .first()
  if (!rule) throw new AppError('编码规则不存在', 404)

  await db('lowcode_coding_rules')
    .where({ id })
    .where(tenantWhere(req))
    .update({
      name: data.name,
      prefix: data.prefix,
      date_format: data.dateFormat,
      seq_length: data.seqLength,
      status: data.status,
      update_time: db.fn.now()
    })
  return db('lowcode_coding_rules').where({ id }).first()
}

export async function deleteCodingRule(req: AuthRequest, id: string) {
  const rule = await db('lowcode_coding_rules')
    .where({ id })
    .where(tenantWhere(req))
    .first()
  if (!rule) throw new AppError('编码规则不存在', 404)
  await db('lowcode_coding_rules')
    .where({ id })
    .where(tenantWhere(req))
    .del()
  return true
}

export async function generateCode(req: AuthRequest, ruleCode: string) {
  const rule = await db('lowcode_coding_rules')
    .where({ code: ruleCode })
    .where(tenantWhere(req))
    .first()
  if (!rule) throw new AppError('编码规则不存在', 404)

  const nextSeq = rule.current_seq + 1
  await db('lowcode_coding_rules')
    .where({ id: rule.id })
    .where(tenantWhere(req))
    .update({ current_seq: nextSeq })

  const dateStr = formatDate(new Date(), rule.date_format)
  const seqStr = String(nextSeq).padStart(rule.seq_length, '0')
  return `${rule.prefix || ''}${dateStr}${seqStr}`
}

export async function executeFieldOptions(req: AuthRequest, config: any, ctx: any = {}) {
  const { type } = config

  if (type === 'dict') {
    if (!config.dictCode) throw new AppError('字典编码不能为空', 400)
    const dict = await db('dicts')
      .where({ code: config.dictCode, status: 1 })
      .where(tenantWhere(req))
      .first()
    if (!dict) throw new AppError('字典不存在', 404)
    const items = await db('dict_items')
      .where({ dict_id: dict.id, status: 1 })
      .where(tenantWhere(req))
      .orderBy('sort', 'asc')
    return items.map((item) => ({ label: item.label, value: item.value }))
  }

  if (type === 'external') {
    if (!config.externalDataSourceId) throw new AppError('外部数据源不能为空', 400)
    const rows = await externalDatasourceService.executeExternalDataSource(req, config.externalDataSourceId, { ...ctx, ...(config.params || {}) })
    return externalDatasourceService.formatOptions(rows, config.labelField, config.valueField)
  }

  const dataSource: dashboardService.DataSourceConfig = {
    type,
    sql: config.sql,
    script: config.script,
    api: config.api,
    option: config.option
  }
  const result = await dashboardService.executeDataSource(dataSource, ctx)
  return normalizeOptions(result)
}

function normalizeOptions(data: any): { label: string; value: any }[] {
  if (!data) return []
  if (Array.isArray(data)) {
    return data.map((item) => {
      if (typeof item === 'object' && item !== null) {
        return {
          label: item.label ?? item.name ?? item.text ?? String(item.value ?? ''),
          value: item.value ?? item.id ?? item.key ?? item.label ?? item.name
        }
      }
      return { label: String(item), value: item }
    })
  }
  return []
}

function normalizeUser(user?: any): { id: string; roleId: string; deptId?: string; isAdmin?: boolean } {
  if (!user) return { id: '', roleId: '' }
  return {
    id: user.id,
    roleId: user.roleId,
    deptId: user.deptId,
    isAdmin: user.roleId === SUPER_ADMIN_ROLE_ID || user.permissions?.includes('*')
  }
}

async function getChildDeptIds(req: AuthRequest, parentId?: string): Promise<string[]> {
  if (!parentId) return []
  const result = new Set<string>([parentId])
  const queue = [parentId]
  while (queue.length) {
    const current = queue.shift()!
    const children = await db('depts')
      .where({ parent_id: current, status: 1 })
      .where(tenantWhere(req))
      .select('id')
    for (const child of children) {
      if (!result.has(child.id)) {
        result.add(child.id)
        queue.push(child.id)
      }
    }
  }
  return Array.from(result)
}

function formatDate(date: Date, format: string) {
  const pad = (n: number) => String(n).padStart(2, '0')
  const map: Record<string, string> = {
    YYYY: String(date.getFullYear()),
    MM: pad(date.getMonth() + 1),
    DD: pad(date.getDate()),
    HH: pad(date.getHours()),
    mm: pad(date.getMinutes()),
    ss: pad(date.getSeconds())
  }
  return format.replace(/YYYY|MM|DD|HH|mm|ss/g, (match) => map[match])
}

// ---------- 校验规则 ----------

export async function getValidationRules(req: AuthRequest) {
  return db('lowcode_validation_rules')
    .where(tenantWhere(req))
    .orderBy('id', 'desc')
}

export async function createValidationRule(req: AuthRequest, data: any) {
  const id = newId()
  await db('lowcode_validation_rules').insert(
    setTenantId({ id, ...{
      code: data.code,
      name: data.name,
      pattern: data.pattern,
      message: data.message,
      status: data.status ?? 1
    } }, req)
  )
  return db('lowcode_validation_rules').where({ id }).first()
}

export async function updateValidationRule(req: AuthRequest, id: string, data: any) {
  const rule = await db('lowcode_validation_rules')
    .where({ id })
    .where(tenantWhere(req))
    .first()
  if (!rule) throw new AppError('校验规则不存在', 404)

  await db('lowcode_validation_rules')
    .where({ id })
    .where(tenantWhere(req))
    .update({
      name: data.name,
      pattern: data.pattern,
      message: data.message,
      status: data.status,
      update_time: db.fn.now()
    })
  return db('lowcode_validation_rules').where({ id }).first()
}

export async function deleteValidationRule(req: AuthRequest, id: string) {
  const rule = await db('lowcode_validation_rules')
    .where({ id })
    .where(tenantWhere(req))
    .first()
  if (!rule) throw new AppError('校验规则不存在', 404)
  await db('lowcode_validation_rules')
    .where({ id })
    .where(tenantWhere(req))
    .del()
  return true
}

export async function validateField(req: AuthRequest, ruleCode: string, value: any) {
  const rule = await db('lowcode_validation_rules')
    .where({ code: ruleCode })
    .where(tenantWhere(req))
    .first()
  if (!rule) throw new AppError('校验规则不存在', 404)

  const regex = new RegExp(rule.pattern)
  return regex.test(value)
}

export async function validateBatch(req: AuthRequest, items: { code: string; value: any }[]) {
  if (!items.length) return []
  const rules = await db('lowcode_validation_rules')
    .whereIn('code', items.map((i) => i.code))
    .where(tenantWhere(req))
  const ruleMap = new Map(rules.map((r) => [r.code, r]))

  return items.map((item) => {
    const rule = ruleMap.get(item.code)
    if (!rule) {
      return { code: item.code, valid: false, message: '校验规则不存在' }
    }
    try {
      const regex = new RegExp(rule.pattern)
      const valid = regex.test(item.value)
      return { code: item.code, valid, message: valid ? '' : rule.message }
    } catch {
      return { code: item.code, valid: false, message: '校验规则表达式错误' }
    }
  })
}

// ---------- 异步导出 ----------

const EXPORT_DIR = path.resolve(process.cwd(), 'exports')

function ensureExportDir() {
  if (!fs.existsSync(EXPORT_DIR)) {
    fs.mkdirSync(EXPORT_DIR, { recursive: true })
  }
}

export async function createExportTask(req: AuthRequest, modelCode: string, options: { ids?: (string | number)[]; columns?: any[] }, user?: any) {
  await checkButtonPermission(req, modelCode, 'export', 'toolbar', user)
  ensureExportDir()
  const id = newId()
  await db('export_tasks').insert(
    setTenantId({ id, ...{
      model_code: modelCode,
      status: 'pending'
    } }, req)
  )

  // 异步处理导出任务
  setImmediate(() => {
    processExportTask(req, id, modelCode, options, user).catch((error) => {
      console.error('导出任务处理失败', error)
    })
  })

  return { id }
}

export async function getExportTask(req: AuthRequest, id: string) {
  return db('export_tasks')
    .where({ id })
    .where(tenantWhere(req))
    .first()
}

async function processExportTask(
  req: AuthRequest,
  id: string,
  modelCode: string,
  options: { ids?: (string | number)[]; columns?: any[] },
  user?: any
) {
  try {
    const model = await getModelByCode(req, modelCode)
    const fields = model.fields.filter((f: any) => f.status === 1)

    let exportColumns: any[] = options.columns || fields.map((f: any) => ({
      field: f.field_name,
      label: f.display_name || f.field_name,
      type: f.type,
      format: '',
      dictCode: f.dict_code,
      refModel: f.ref_model,
      refDisplayField: f.ref_display_field
    }))

    const fieldMap = new Map<string, any>(fields.map((f: any) => [f.field_name, f]))
    exportColumns = exportColumns.filter((col: any) => fieldMap.has(col.field))

    // 分批次查询数据，避免内存溢出
    const pageSize = 500
    let page = 1
    let allRows: any[] = []

    if (options.ids && options.ids.length) {
      allRows = await db(model.table_name)
        .where(tenantWhere(req))
        .whereIn('id', options.ids)
    } else {
      while (true) {
        const result = await dynamicList(req, modelCode, { page, pageSize }, user)
        allRows = allRows.concat(result.list)
        if (result.list.length < pageSize || allRows.length >= 50000) break
        page++
      }
    }

    const dictCodes = new Set<string>()
    for (const col of exportColumns) {
      const field = fieldMap.get(col.field)
      if (field?.dict_code) dictCodes.add(field.dict_code)
    }
    const dictData = await loadDictMap(req, [...dictCodes])

    const headers = exportColumns.map((col: any) => col.label)
    const rows = allRows.map((row: any) => exportColumns.map((col: any) => formatExportValue(row, col, fieldMap, dictData)))

    const worksheet = XLSX.utils.aoa_to_sheet([headers, ...rows])
    const workbook = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(workbook, worksheet, model.name || '数据')

    const fileName = `${modelCode}_${Date.now()}.xlsx`
    const filePath = path.join(EXPORT_DIR, fileName)
    const buffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' })
    fs.writeFileSync(filePath, buffer)

    await db('export_tasks')
      .where({ id })
      .where(tenantWhere(req))
      .update({
        status: 'success',
        file_path: filePath,
        total: allRows.length,
        success_count: allRows.length,
        update_time: db.fn.now()
      })
  } catch (error: any) {
    await db('export_tasks')
      .where({ id })
      .where(tenantWhere(req))
      .update({
        status: 'error',
        message: error.message || '导出失败',
        update_time: db.fn.now()
      })
  }
}

export async function downloadExportFile(req: AuthRequest, id: string) {
  const task = await db('export_tasks')
    .where({ id })
    .where(tenantWhere(req))
    .first()
  if (!task) throw new AppError('导出任务不存在', 404)
  if (task.status !== 'success') throw new AppError('导出任务未完成', 400)
  if (!task.file_path || !fs.existsSync(task.file_path)) throw new AppError('导出文件已过期', 404)

  return {
    filePath: task.file_path,
    fileName: path.basename(task.file_path)
  }
}
