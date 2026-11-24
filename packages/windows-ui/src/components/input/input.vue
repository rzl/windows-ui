<template>
  <div :class="['w-input', `w-input--${size}`, { 'is-disabled': disabled }]">
    <w-icon v-if="prefixIcon" :name="prefixIcon" :size="size" class="w-input__prefix" />
    <input
      :value="modelValue"
      :type="type"
      :placeholder="placeholder"
      :disabled="disabled"
      :readonly="readonly"
      @input="handleInput"
      @focus="$emit('focus', $event)"
      @blur="handleBlur"
    />
    <w-icon v-if="suffixIcon" :name="suffixIcon" :size="size" class="w-input__suffix" />
    <w-icon v-if="clearable && modelValue && !disabled && !readonly" name="close" :size="size" class="w-input__clear" @click="handleClear" />
  </div>
</template>

<script setup lang="ts">
import { computed, inject } from 'vue'
import WIcon from '../icon/icon.vue'
import { useGlobalSize } from '../../utils/prefix'

defineOptions({ name: 'WInput' })
const props = defineProps({
  modelValue: String,
  type: { type: String, default: 'text' },
  placeholder: String,
  size: { type: String, default: undefined },
  disabled: Boolean,
  readonly: Boolean,
  clearable: { type: Boolean, default: true },
  prefixIcon: String,
  suffixIcon: String
})
const emit = defineEmits(['update:modelValue', 'input', 'focus', 'blur', 'clear'])
const globalSize = useGlobalSize()
const size = computed(() => props.size || globalSize.value)

// 处于 w-form-item 内时，blur 触发表单校验
const formItemContext = inject<any>('wFormItemContext', null)

const handleInput = (e: Event) => {
  const val = (e.target as HTMLInputElement).value
  emit('update:modelValue', val)
  emit('input', val)
}
const handleBlur = (e: FocusEvent) => {
  emit('blur', e)
  formItemContext?.triggerValidate?.('blur')
}
const handleClear = () => {
  if (props.disabled || props.readonly) return
  emit('update:modelValue', '')
  emit('clear')
}
</script>

<style scoped>
.w-input { display: inline-flex; align-items: center; box-sizing: border-box; border: 1px solid var(--w-xp-input-border); background: var(--w-bg-color); padding: 2px 4px; height: var(--w-component-size); }
.w-input input { border: none; outline: none; flex: 1; font-family: var(--w-font-family); font-size: var(--w-font-size-base); background: transparent; }
.w-input--small { padding: 1px 2px; height: var(--w-component-size-small); }
.w-input--small input { font-size: var(--w-font-size-small); }
.w-input--large { padding: 4px 6px; height: var(--w-component-size-large); }
.w-input--large input { font-size: var(--w-font-size-medium); }
.w-input:focus-within { border-color: var(--w-color-primary); outline: 1px solid #a5c2e8; outline-offset: -2px; }
.w-input.is-disabled { background: #ebebe4; }
.w-input.is-disabled input { color: #a0a0a0; cursor: not-allowed; }
.w-input__prefix, .w-input__suffix { margin: 0 4px; cursor: default; }
.w-input__clear { cursor: pointer; margin-left: 4px; }
</style>
