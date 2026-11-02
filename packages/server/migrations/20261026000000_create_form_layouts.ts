import type { Knex } from 'knex'
import { newId } from '../src/utils/id.ts'

/**
 * 表单布局独立列表：一个模型可对应多个布局配置，单个生效。
 *
 * - 迁移存量数据：lowcode_forms.config.layout 非空时生成一条布局行；
 *   useLayout !== false 的置为生效，其余保留为未生效草稿（保持原语义）
 * - 迁移后 lowcode_forms.config.layout 不再被运行时读取，保留原样作历史备份
 */
export async function up(knex: Knex) {
  const exists = await knex.schema.hasTable('lowcode_form_layouts')
  if (!exists) {
    await knex.schema.createTable('lowcode_form_layouts', (table) => {
      table.string('id', 36).primary()
      table.string('model_id', 36).notNullable()
      table.string('name', 100).notNullable()
      table.text('config')
      table.tinyint('is_active').notNullable().defaultTo(0)
      table.string('tenant_id', 36).nullable()
      table.string('create_by', 36).nullable()
      table.string('update_by', 36).nullable()
      table.timestamp('create_time').defaultTo(knex.fn.now())
      table.timestamp('update_time').defaultTo(knex.fn.now())
      table.index(['model_id'], 'idx_form_layouts_model')
    })
  }

  const forms = await knex('lowcode_forms').select()
  for (const form of forms) {
    let cfg: any
    try {
      cfg = typeof form.config === 'string' ? JSON.parse(form.config) : form.config
    } catch {
      continue
    }
    const layout = cfg?.layout
    if (!layout || !Array.isArray(layout.components) || !layout.components.length) continue
    const duplicated = await knex('lowcode_form_layouts')
      .where({ model_id: form.model_id, tenant_id: form.tenant_id })
      .first()
    if (duplicated) continue
    await knex('lowcode_form_layouts').insert({
      id: newId(),
      model_id: form.model_id,
      name: '默认布局',
      config: JSON.stringify(layout),
      // 原本未启用布局的（useLayout === false）迁移为未生效草稿
      is_active: cfg.useLayout === false ? 0 : 1,
      tenant_id: form.tenant_id,
      create_by: form.create_by || null,
      update_by: form.update_by || null,
      create_time: knex.fn.now(),
      update_time: knex.fn.now()
    })
  }
}

export async function down(knex: Knex) {
  await knex.schema.dropTableIfExists('lowcode_form_layouts')
}
