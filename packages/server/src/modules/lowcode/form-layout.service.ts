import { db } from '../../db'
import type { AuthRequest } from '../../middleware/auth'
import { AppError } from '../../utils/response'
import { tenantWhere, setTenantId } from '../../utils/tenant'
import { newId } from '../../utils/id'

/**
 * 表单布局独立配置：一个模型可对应多个布局，单个生效。
 * 布局 config 为页面设计器节点树（{ components }），与表单配置 fields 分层：
 * fields 存字段行为，layout 行存结构编排。
 */

function parseConfig(value: any) {
  if (!value) return null
  try {
    return typeof value === 'string' ? JSON.parse(value) : value
  } catch {
    return null
  }
}

function hasComponents(config: any) {
  return !!config && Array.isArray(config.components) && config.components.length > 0
}

export async function getFormLayouts(req: AuthRequest, modelId: string) {
  const rows = await db('lowcode_form_layouts')
    .where({ model_id: modelId })
    .where(tenantWhere(req))
    .orderBy('is_active', 'desc')
    .orderBy('create_time', 'desc')
  return rows.map((row: any) => ({ ...row, config: parseConfig(row.config) }))
}

export async function getFormLayoutById(req: AuthRequest, id: string) {
  const row = await db('lowcode_form_layouts')
    .where({ id })
    .where(tenantWhere(req))
    .first()
  if (!row) throw new AppError('布局不存在', 404)
  return { ...row, config: parseConfig(row.config) }
}

export async function getActiveFormLayout(req: AuthRequest, modelId: string) {
  const row = await db('lowcode_form_layouts')
    .where({ model_id: modelId, is_active: 1 })
    .where(tenantWhere(req))
    .first()
  return row ? { ...row, config: parseConfig(row.config) } : null
}

async function clearActive(req: AuthRequest, modelId: string, executor: any = db) {
  await executor('lowcode_form_layouts')
    .where({ model_id: modelId, is_active: 1 })
    .where(tenantWhere(req))
    .update({ is_active: 0, update_time: db.fn.now() })
}

export async function createFormLayout(req: AuthRequest, data: any) {
  if (!data.modelId) throw new AppError('模型不能为空', 400)
  if (!hasComponents(data.config)) throw new AppError('布局内容不能为空', 400)
  const name = String(data.name || '').trim() || defaultName()

  return db.transaction(async (trx) => {
    const activate = data.isActive === true || (await countLayouts(req, data.modelId, trx)) === 0
    if (activate) {
      await clearActive(req, data.modelId, trx)
    }
    const id = newId()
    await trx('lowcode_form_layouts').insert(
      setTenantId(
        {
          id,
          model_id: data.modelId,
          name,
          config: JSON.stringify(data.config),
          is_active: activate ? 1 : 0
        },
        req
      )
    )
    return getFormLayoutByIdIn(req, id, trx)
  })
}

export async function updateFormLayout(req: AuthRequest, id: string, data: any) {
  const row = await getFormLayoutById(req, id)
  const update: any = { update_time: db.fn.now() }
  if (data.name !== undefined) update.name = String(data.name).trim() || row.name
  if (data.config !== undefined) {
    if (!hasComponents(data.config)) throw new AppError('布局内容不能为空', 400)
    update.config = JSON.stringify(data.config)
  }
  await db('lowcode_form_layouts')
    .where({ id })
    .where(tenantWhere(req))
    .update(update)
  return getFormLayoutById(req, id)
}

export async function deleteFormLayout(req: AuthRequest, id: string) {
  await db('lowcode_form_layouts')
    .where({ id })
    .where(tenantWhere(req))
    .del()
  return true
}

/** 设为生效：事务内先清掉同模型其他布局的生效标记 */
export async function activateFormLayout(req: AuthRequest, id: string) {
  const row = await getFormLayoutById(req, id)
  await db.transaction(async (trx) => {
    await clearActive(req, row.model_id, trx)
    await trx('lowcode_form_layouts')
      .where({ id })
      .where(tenantWhere(req))
      .update({ is_active: 1, update_time: db.fn.now() })
  })
  return getFormLayoutById(req, id)
}

/** 复制布局（未生效副本） */
export async function copyFormLayout(req: AuthRequest, id: string) {
  const row = await getFormLayoutById(req, id)
  const id2 = newId()
  await db('lowcode_form_layouts').insert(
    setTenantId(
      {
        id: id2,
        model_id: row.model_id,
        name: `${row.name}-副本`,
        config: JSON.stringify(row.config),
        is_active: 0
      },
      req
    )
  )
  return getFormLayoutById(req, id2)
}

function defaultName() {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `布局-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())} ${pad(d.getHours())}${pad(d.getMinutes())}`
}

async function countLayouts(req: AuthRequest, modelId: string, executor: any = db) {
  const row = await executor('lowcode_form_layouts')
    .where({ model_id: modelId })
    .where(tenantWhere(req))
    .count({ count: '*' })
    .first()
  return Number(row?.count || 0)
}

async function getFormLayoutByIdIn(req: AuthRequest, id: string, executor: any = db) {
  const row = await executor('lowcode_form_layouts')
    .where({ id })
    .where(tenantWhere(req))
    .first()
  return { ...row, config: parseConfig(row.config) }
}
