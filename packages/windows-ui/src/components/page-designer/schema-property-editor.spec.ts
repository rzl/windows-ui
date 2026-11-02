import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import SchemaPropertyEditor from './schema-property-editor.vue'
import { DESIGNER_HOST_PROPERTY_RESOLVER } from './types'

function createWrapper(node: any, schema: any[], store: Record<string, any>) {
  return mount(SchemaPropertyEditor, {
    props: {
      node,
      schema,
      size: 'small'
    },
    global: {
      provide: {
        [DESIGNER_HOST_PROPERTY_RESOLVER as symbol]: {
          get: (n: any, key: string) => store[n.props.field]?.[key],
          set: (n: any, key: string, v: any) => {
            store[n.props.field] = store[n.props.field] || {}
            store[n.props.field][key] = v
          }
        }
      },
      stubs: {
        'w-form-item': {
          props: ['label'],
          template: '<div class="form-item-stub"><label v-if="label">{{ label }}</label><slot /></div>'
        },
        'w-input': {
          props: ['modelValue', 'placeholder', 'size'],
          emits: ['update:modelValue'],
          template: '<input class="input-stub" :value="modelValue" @input="$emit(\'update:modelValue\', $event.target.value)" />'
        },
        'w-select': {
          props: ['modelValue', 'options', 'size'],
          emits: ['update:modelValue'],
          template: '<select class="select-stub" :value="modelValue" @change="$emit(\'update:modelValue\', $event.target.value)"><option v-for="opt in options" :key="opt.value" :value="opt.value">{{ opt.label }}</option></select>'
        },
        'w-switch': {
          props: ['modelValue', 'size'],
          emits: ['update:modelValue'],
          template: '<input type="checkbox" class="switch-stub" :checked="modelValue" @change="$emit(\'update:modelValue\', $event.target.checked)" />'
        },
        'w-icon': { template: '<i />' }
      }
    }
  })
}

describe('WSchemaPropertyEditor host 作用域属性', () => {
  const node = { id: 'n1', type: 'form-field', props: { field: 'name' }, styles: {} }
  const schema = [
    { type: 'select', key: 'type', label: '控件类型', scope: 'host' as const, options: [{ label: '输入框', value: 'input' }, { label: '下拉', value: 'select' }] },
    { type: 'switch', key: 'required', label: '必填', scope: 'host' as const }
  ]

  it('应通过宿主解析器读取初始值', () => {
    const store = { name: { type: 'input', required: true } }
    const wrapper = createWrapper(node, schema, store)
    const select = wrapper.find('.select-stub')
    expect((select.element as HTMLSelectElement).value).toBe('input')
    const checkbox = wrapper.find('.switch-stub')
    expect((checkbox.element as HTMLInputElement).checked).toBe(true)
  })

  it('修改应写回宿主存储而非节点', async () => {
    const store: Record<string, any> = { name: { type: 'input' } }
    const wrapper = createWrapper(node, schema, store)
    await wrapper.find('.switch-stub').setValue(true)
    await wrapper.find('.select-stub').setValue('select')
    expect(store.name.required).toBe(true)
    expect(store.name.type).toBe('select')
    // 节点本身不被污染
    expect(node.props).toEqual({ field: 'name' })
  })

  it('未提供解析器时 host 属性项取默认值', () => {
    const wrapper = mount(SchemaPropertyEditor, {
      props: {
        node,
        schema: [{ type: 'input', key: 'remark', label: '备注', scope: 'host', default: '默认备注' }],
        size: 'small'
      },
      global: {
        stubs: {
          'w-form-item': { props: ['label'], template: '<div><label v-if="label">{{ label }}</label><slot /></div>' },
          'w-input': { props: ['modelValue'], template: '<input class="input-stub" :value="modelValue" />' },
          'w-icon': { template: '<i />' }
        }
      }
    })
    expect((wrapper.find('.input-stub').element as HTMLInputElement).value).toBe('默认备注')
  })
})
