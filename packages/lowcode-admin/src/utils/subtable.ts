// 表单布局子表配置扫描：从布局 JSON 中提取所有 form-subtable / subtable 节点的关联配置，
// 供运行页编辑弹窗加载子表明细行使用。字段约定与后端 extractSubtableConfigs 保持一致。
export interface SubtableConfig {
  /** 表单模型中的数据键（formModel 上的数组字段名） */
  field: string
  /** 子模型编码 */
  subModelCode: string
  /** 子模型外键字段 */
  foreignField: string
  /** 主表关联字段（默认 id） */
  localField: string
  /** 子表标题 */
  title?: string
  /** 形态：list 子表（默认，数组行）/ one 一对一（对象单行，按外键 upsert） */
  mode?: 'list' | 'one'
}

/** 兼容两种布局形态：页面设计器节点树 { components } 与旧版 FormLayout { children } */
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
          title: props.title,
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

/** 收集布局中全部 form-field 节点绑定的字段名（用于推导"表单显示"） */
export function collectFormFieldNames(layout: any): Set<string> {
  const names = new Set<string>()
  const visit = (node: any) => {
    if (!node || typeof node !== 'object') return
    if (Array.isArray(node)) {
      node.forEach(visit)
      return
    }
    if (node.type === 'form-field' && node.props?.field) {
      names.add(node.props.field)
    }
    if (Array.isArray(node.children)) node.children.forEach(visit)
  }
  if (Array.isArray(layout?.components)) layout.components.forEach(visit)
  else if (Array.isArray(layout?.children)) {
    // 旧版 FormLayout 的叶子是字符串字段名
    layout.children.forEach((c: any) => {
      if (typeof c === 'string') names.add(c)
      else visit(c)
    })
  }
  return names
}

/** 子表列的默认控件类型映射（与字段类型 → 表单控件的映射一致） */
function defaultControlType(fieldType: string): string {
  switch (fieldType) {
    case 'number':
    case 'integer':
      return 'number'
    case 'date':
      return 'date'
    case 'boolean':
    case 'switch':
      return 'switch'
    default:
      return 'input'
  }
}

export interface DefaultSubtableSource {
  /** hasMany 关联记录（lowcode_model_relations 行） */
  relation: { code: string; target_model: string; target_field: string; source_field?: string; name?: string }
  /** 子模型详情（含 fields） */
  subModel: { name?: string; fields?: { field_name: string; display_name: string; type: string; ref_model?: string; ref_display_field?: string; status?: number }[] }
}

/**
 * 从 hasMany 关联生成一个 form-subtable 布局节点：
 * 数据键取关系编码（与后端 deriveSubtableConfigsFromRelations 的推导保持一致，保存链路才能对上），
 * 列默认取子模型全部字段（排除外键），ref 字段自动渲染为引用下拉。
 */
export function buildSubtableNode(source: DefaultSubtableSource, opts?: { title?: string; flush?: boolean }) {
  const { relation, subModel } = source
  const columns = (subModel.fields || [])
    .filter((f) => f.status !== 0 && f.field_name !== relation.target_field)
    .map((f) => ({
      field: f.field_name,
      label: f.display_name || f.field_name,
      type: f.type === 'ref' ? 'ref' : defaultControlType(f.type),
      ...(f.type === 'ref' && f.ref_model ? { ref: `${f.ref_model}.${f.ref_display_field || 'name'}` } : {})
    }))
  return {
    id: `subtable_${relation.code}`,
    type: 'form-subtable',
    props: {
      field: relation.code,
      title: opts?.title ?? subModel.name ?? relation.name ?? relation.target_model,
      ...(opts?.flush ? { flush: true } : {}),
      subModelCode: relation.target_model,
      foreignField: relation.target_field,
      localField: relation.source_field || 'id',
      columns
    },
    styles: {}
  }
}

/** 布局模板：plain 单表布局（仅表单字段） / stack 子表纵排（运行时默认） / tabs-sub 子表 Tab 切换 / tabs-all 主表子表 Tab 切换 / collapse 折叠面板（可多开） */
export type DefaultLayoutTemplate = 'plain' | 'stack' | 'tabs-sub' | 'tabs-all' | 'collapse'

function buildFieldGrid(fields: { field: string; label: string }[]) {
  return {
    id: 'auto_field_grid',
    type: 'form-grid',
    props: { span: 2 },
    styles: {},
    children: fields.map((f) => ({
      id: `auto_field_${f.field}`,
      type: 'form-field',
      props: { field: f.field },
      styles: {}
    }))
  }
}

function subLabel(source: DefaultSubtableSource) {
  return source.subModel.name || source.relation.name || source.relation.target_model
}

/** 生成子表 Tab 节点：每个子表一个页签（页签内子表隐藏卡片标题避免重复） */
function buildSubTabsNode(sources: DefaultSubtableSource[], withMainTab: boolean, gridFields: { field: string; label: string }[]) {
  const tabs = [
    ...(withMainTab ? [{ label: '主表', name: 'main' }] : []),
    ...sources.map((s) => ({ label: subLabel(s), name: s.relation.code }))
  ]
  const children = [
    ...(withMainTab ? [{ ...buildFieldGrid(gridFields), tab: 'main' }] : []),
    ...sources.map((s, i) => ({
      ...buildSubtableNode(s, { title: '' }),
      tab: sources[i].relation.code
    }))
  ]
  return {
    id: withMainTab ? 'auto_all_tabs' : 'auto_sub_tabs',
    type: 'tabs',
    props: { tabs, modelValue: tabs[0]?.name },
    styles: {},
    children
  }
}

/**
 * 生成默认布局。模板：
 * - plain：单表布局，仅表单字段栅格（不含子表，适合无子表维护诉求的场景）
 * - stack：字段栅格在上，每个子表独占一行（运行时默认子表的形态）
 * - tabs-sub：字段栅格在上，子表通过 Tab 切换
 * - tabs-all：主表字段与子表全部通过 Tab 切换（首个页签为主表）
 * - collapse：字段栅格在上，子表折叠面板切换（可同时展开多个）
 */
export function buildDefaultLayout(
  fields: { field: string; label: string }[],
  sources: DefaultSubtableSource[],
  template: DefaultLayoutTemplate = 'stack'
): { components: any[] } {
  const fieldGrid = buildFieldGrid(fields)
  if (!sources.length || template === 'plain') return { components: [fieldGrid] }

  if (template === 'tabs-sub') {
    return { components: [fieldGrid, buildSubTabsNode(sources, false, fields)] }
  }

  if (template === 'tabs-all') {
    return { components: [buildSubTabsNode(sources, true, fields)] }
  }

  if (template === 'collapse') {
    return {
      components: [
        fieldGrid,
        {
          id: 'auto_sub_collapse',
          type: 'collapse',
          props: { accordion: false },
          styles: {},
          children: sources.map((s) => buildSubtableNode(s, { title: subLabel(s), flush: true }))
        }
      ]
    }
  }

  return { components: [fieldGrid, ...sources.map((s) => buildSubtableNode(s))] }
}
