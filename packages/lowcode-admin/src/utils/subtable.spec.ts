import { describe, it, expect } from 'vitest'
import { extractSubtableConfigs, buildDefaultLayout } from './subtable'

const sources = [
  {
    relation: { code: 'rel_items', target_model: 'sub_a', target_field: 'order', name: '明细A' },
    subModel: { name: '子表A', fields: [
      { field_name: 'order', display_name: '订单', type: 'ref', ref_model: 'main', ref_display_field: 'name' },
      { field_name: 'product', display_name: '产品', type: 'ref', ref_model: 'erp_product', ref_display_field: 'name' },
      { field_name: 'qty', display_name: '数量', type: 'number' }
    ] }
  },
  {
    relation: { code: 'rel_pays', target_model: 'sub_b', target_field: 'order', name: '明细B' },
    subModel: { name: '子表B', fields: [{ field_name: 'amount', display_name: '金额', type: 'number' }] }
  }
]

describe('extractSubtableConfigs', () => {
  it('应从页面设计器节点树提取 form-subtable 配置', () => {
    const layout = {
      components: [
        { id: 'a', type: 'form-grid', props: { span: 2 }, children: [
          { id: 'a1', type: 'form-field', props: { field: 'order_no' } }
        ] },
        { id: 'b', type: 'form-subtable', props: { field: 'items', title: '明细', subModelCode: 'erp_sales_order_item', foreignField: 'order', localField: 'id' } }
      ]
    }
    expect(extractSubtableConfigs(layout)).toEqual([
      { field: 'items', subModelCode: 'erp_sales_order_item', foreignField: 'order', localField: 'id', title: '明细', mode: 'list' }
    ])
  })

  it('应从旧版 FormLayout 提取 subtable 配置', () => {
    const layout = {
      children: [
        'order_no',
        { type: 'subtable', field: 'details', title: '采购明细', subModelCode: 'erp_purchase_order_item', foreignField: 'order' }
      ]
    }
    const configs = extractSubtableConfigs(layout)
    expect(configs.length).toBe(1)
    expect(configs[0].field).toBe('details')
    expect(configs[0].localField).toBe('id')
    expect(configs[0].mode).toBe('list')
  })

  it('应跳过未配置子模型或外键的子表节点', () => {
    const layout = {
      components: [
        { type: 'form-subtable', props: { field: 'a', subModelCode: 'x', foreignField: '' } },
        { type: 'form-subtable', props: { field: 'b', subModelCode: '', foreignField: 'order' } },
        { type: 'form-subtable', props: { field: 'c', subModelCode: 'y', foreignField: 'order' } }
      ]
    }
    expect(extractSubtableConfigs(layout).map((c) => c.field)).toEqual(['c'])
  })

  it('应处理空布局与未知形态', () => {
    expect(extractSubtableConfigs(undefined)).toEqual([])
    expect(extractSubtableConfigs({})).toEqual([])
    expect(extractSubtableConfigs({ layout: 'legacy' })).toEqual([])
  })

  it('buildDefaultLayout tabs-sub：字段栅格在上，子表通过 Tab 切换', () => {
    const layout = buildDefaultLayout([{ field: 'a', label: 'A' }], sources, 'tabs-sub')
    expect(layout.components.length).toBe(2)
    expect(layout.components[0].type).toBe('form-grid')
    const tabs = layout.components[1]
    expect(tabs.type).toBe('tabs')
    expect(tabs.props.tabs.map((t: any) => t.label)).toEqual(['子表A', '子表B'])
    expect(tabs.children.map((c: any) => c.tab)).toEqual(['rel_items', 'rel_pays'])
    // 页签内子表隐藏卡片标题（flush 由空标题触发）
    expect(tabs.children.every((c: any) => c.props.title === '')).toBe(true)
    expect(extractSubtableConfigs(layout).map((c) => c.field)).toEqual(['rel_items', 'rel_pays'])
  })

  it('buildDefaultLayout tabs-all：主表字段与子表同一组 Tab', () => {
    const layout = buildDefaultLayout([{ field: 'a', label: 'A' }], sources, 'tabs-all')
    expect(layout.components.length).toBe(1)
    const tabs = layout.components[0]
    expect(tabs.type).toBe('tabs')
    expect(tabs.props.tabs.map((t: any) => t.label)).toEqual(['主表', '子表A', '子表B'])
    expect(tabs.props.modelValue).toBe('main')
    const mainChild = tabs.children.find((c: any) => c.tab === 'main')
    expect(mainChild.type).toBe('form-grid')
    expect(mainChild.children.map((c: any) => c.props.field)).toEqual(['a'])
    expect(extractSubtableConfigs(layout).map((c) => c.field)).toEqual(['rel_items', 'rel_pays'])
  })

  it('buildDefaultLayout collapse：子表折叠面板（可多开），标题在面板上', () => {
    const layout = buildDefaultLayout([{ field: 'a', label: 'A' }], sources, 'collapse')
    expect(layout.components.length).toBe(2)
    const collapse = layout.components[1]
    expect(collapse.type).toBe('collapse')
    expect(collapse.props.accordion).toBe(false)
    expect(collapse.children.map((c: any) => c.props.title)).toEqual(['子表A', '子表B'])
    // 面板承载标题，子表卡片进入贴合模式
    expect(collapse.children.every((c: any) => c.props.flush === true)).toBe(true)
    expect(extractSubtableConfigs(layout).map((c) => c.field)).toEqual(['rel_items', 'rel_pays'])
  })

  it('buildDefaultLayout plain：单表布局仅字段栅格（忽略子表来源）', () => {
    const layout = buildDefaultLayout([{ field: 'a', label: 'A' }], sources, 'plain')
    expect(layout.components.length).toBe(1)
    expect(layout.components[0].type).toBe('form-grid')
    expect(extractSubtableConfigs(layout)).toEqual([])
  })

  it('buildDefaultLayout 无关联时仅输出字段栅格', () => {
    const layout = buildDefaultLayout([{ field: 'a', label: 'A' }], [], 'tabs-sub')
    expect(layout.components.length).toBe(1)
    expect(layout.components[0].type).toBe('form-grid')
  })
})
