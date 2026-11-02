import type { Knex } from 'knex'

/**
 * lowcode_coding_rules 补齐 update_time 列
 *
 * 建表迁移（20260613204101）遗漏了该列，而 updateCodingRule 会写入
 * update_time，导致编码规则编辑接口 500。补列后与其他业务表保持一致。
 */
export async function up(knex: Knex) {
  const hasColumn = await knex.schema.hasColumn('lowcode_coding_rules', 'update_time')
  if (!hasColumn) {
    // SQLite 限制：ADD COLUMN 不能带非固定值默认值，先加普通列再回填
    await knex.schema.alterTable('lowcode_coding_rules', (table) => {
      table.timestamp('update_time').nullable()
    })
    await knex('lowcode_coding_rules').whereNull('update_time').update({ update_time: knex.fn.now() })
  }
}

export async function down(knex: Knex) {
  await knex.schema.alterTable('lowcode_coding_rules', (table) => {
    table.dropColumn('update_time')
  })
}
