/**
 * 全局确认框：动态挂载组件库 <w-message-box>，提供 Promise 风格的确认对话，
 * 替代浏览器原生 confirm()；点击确定返回 true，取消或关闭返回 false
 */
import { createApp } from 'vue'
import { WMessageBox } from '@windows-ui/core'

let boxInstance: any = null

function resolveBox(): any {
  if (!boxInstance) {
    // 首次调用时挂载独立实例到 body，无需布局预置组件
    const container = document.createElement('div')
    document.body.appendChild(container)
    boxInstance = createApp(WMessageBox).mount(container)
  }
  return boxInstance
}

export function confirmDialog(message: string, title = '提示'): Promise<boolean> {
  return resolveBox().open({ message, title, showCancelButton: true })
}
