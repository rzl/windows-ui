import type { Knex } from 'knex'

/**
 * ERP 一对一示例：发票表的外键唯一索引。
 * lc_erp_invoice.order 加唯一约束，真正强制"一个订单一张发票"。
 * 动态表在模型创建时才存在，因此仅在表已存在的环境生效（幂等，可重复执行）。
 */
export async function up(knex: Knex) {
  const hasTable = await knex.schema.hasTable('lc_erp_invoice')
  if (!hasTable) return
  const hasColumn = await knex.schema.hasColumn('lc_erp_invoice', 'order')
  if (!hasColumn) return
  await knex.schema.alterTable('lc_erp_invoice', (table) => {
    table.unique(['order'], 'uk_erp_invoice_order')
  })
}

export async function down(knex: Knex) {
  const hasTable = await knex.schema.hasTable('lc_erp_invoice')
  if (!hasTable) return
  await knex.schema.alterTable('lc_erp_invoice', (table) => {
    table.dropUnique(['order'], 'uk_erp_invoice_order')
  })
}
