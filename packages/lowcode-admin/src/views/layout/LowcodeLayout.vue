<template>
  <div class="admin-layout" :class="{ 'is-mobile': app.isMobile }">
    <aside
      class="admin-sidebar"
      :class="{ collapsed: !app.isMobile && app.sidebarCollapsed, mobile: app.isMobile, visible: app.isMobile && app.mobileSidebarVisible }"
    >
      <div class="sidebar-logo">
        <w-icon name="computer" />
        <span v-show="!app.sidebarCollapsed || app.isMobile">Lowcode Admin</span>
      </div>
      <div class="sidebar-menu">
        <w-menu
          :items="menuItems"
          mode="vertical"
          :collapse="!app.isMobile && app.sidebarCollapsed"
          :default-active="route.path"
          @select="handleMenuSelect"
        />
      </div>
    </aside>

    <div
      v-if="app.isMobile && app.mobileSidebarVisible"
      class="mobile-sidebar-overlay"
      @click="app.closeMobileSidebar"
    />

    <div class="admin-main">
      <header class="admin-header">
        <div class="header-left">
          <w-button size="small" @click="app.isMobile ? app.toggleMobileSidebar() : app.toggleSidebar()">
            <w-icon name="menu" size="small" />
          </w-button>
          <w-breadcrumb :items="breadcrumbItems" />
        </div>
        <div class="header-right">
          <notification-center />
          <w-button size="small" @click="openSettings">
            <w-icon name="setting" size="small" />
          </w-button>
          <div class="user-info" @click="router.push('/profile')">
            <w-avatar
              :src="auth.userInfo?.avatar"
              :alt="auth.userInfo?.nickname"
              size="small"
            />
            <span v-if="!app.isMobile" class="user-nickname">{{ auth.userInfo?.nickname }}</span>
          </div>
          <w-button size="small" @click="handleLogout">
            <w-icon name="logout" size="small" />
            <span v-if="!app.isMobile" class="logout-text">{{ t('退出') }}</span>
          </w-button>
        </div>
      </header>

      <div class="tab-bar">
        <div
          v-for="tab in app.visitedViews"
          :key="tab.path"
          :class="['tab-item', { active: route.path === tab.path }]"
          @click="router.push(tab.path)"
          @contextmenu.prevent="openTabMenu($event, tab)"
        >
          <span>{{ tab.title }}</span>
          <w-icon
            v-if="tab.path !== '/dashboard'"
            name="close"
            size="small"
            class="tab-close"
            @click.stop="closeTab(tab)"
          />
        </div>
      </div>

      <main class="admin-content">
        <router-view />
      </main>
    </div>

    <!-- 全局消息提示宿主：注册后请求层可通过 toast 工具弹出提示 -->
    <w-message ref="messageRef" />

    <div
      v-if="tabMenu.visible"
      class="tab-menu-overlay"
      @click="closeTabMenu"
      @contextmenu.prevent="closeTabMenu"
      @scroll="closeTabMenu"
    >
      <div class="tab-menu" :style="{ left: tabMenu.x + 'px', top: tabMenu.y + 'px' }">
        <div
          :class="['tab-menu-item', { disabled: tabMenu.tab?.path === '/dashboard' }]"
          @click.stop="handleTabMenuCommand('close')"
        >
          {{ t('关闭当前') }}
        </div>
        <div
          :class="['tab-menu-item', { disabled: closeOthersDisabled }]"
          @click.stop="handleTabMenuCommand('others')"
        >
          {{ t('关闭其他') }}
        </div>
        <div
          :class="['tab-menu-item', { disabled: closeAllDisabled }]"
          @click.stop="handleTabMenuCommand('all')"
        >
          {{ t('关闭全部') }}
        </div>
      </div>
    </div>
  </div>

  <w-drawer v-model="settingsVisible" :title="t('系统设置')" size="360px">
    <w-form>
      <w-form-item :label="t('系统语言')">
        <w-select v-model="settings.locale" :options="languageOptions" />
      </w-form-item>
      <w-form-item :label="t('组件尺寸')">
        <w-select v-model="settings.size" :options="sizeOptions" />
      </w-form-item>
      <w-form-item :label="t('主题模式')">
        <w-select v-model="settings.mode" :options="modeOptions" />
      </w-form-item>
      <w-form-item :label="t('主色')">
        <w-color-picker v-model="settings.theme.primary" />
      </w-form-item>
      <w-form-item :label="t('成功色')">
        <w-color-picker v-model="settings.theme.success" />
      </w-form-item>
      <w-form-item :label="t('警告色')">
        <w-color-picker v-model="settings.theme.warning" />
      </w-form-item>
      <w-form-item :label="t('危险色')">
        <w-color-picker v-model="settings.theme.danger" />
      </w-form-item>
      <w-form-item :label="t('启用VConsole')">
        <w-switch v-model="settings.vconsoleEnabled" :active-text="t('是')" :inactive-text="t('否')" />
      </w-form-item>
      <div class="settings-actions">
        <w-button type="danger" plain @click="resetSettings">{{ t('还原设置') }}</w-button>
        <w-button type="primary" @click="saveSettings">{{ t('保存设置') }}</w-button>
        <w-button @click="settingsVisible = false">{{ t('取消') }}</w-button>
      </div>
    </w-form>
  </w-drawer>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
import { useAppStore } from '@/stores/app'
import { useMenuStore } from '@/stores/menu'
import { useLowcodeLocale, type LocaleType } from '@/locale'
import { useScreen } from '@/composables/useScreen'
import { setMessageApi } from '@/utils/toast'
import { confirmDialog } from '@/utils/confirm'
import NotificationCenter from '@/components/NotificationCenter.vue'

const route = useRoute()
const router = useRouter()
const auth = useAuthStore()
const app = useAppStore()
const menu = useMenuStore()
const { t } = useLowcodeLocale()
const { isMobile } = useScreen()

// 注册全局消息 API，供请求拦截器等非组件上下文使用
const messageRef = ref<any>(null)
onMounted(() => {
  setMessageApi(messageRef.value)
})

watch(isMobile, (val) => {
  app.setMobile(val)
}, { immediate: true })

watch(
  () => route.path,
  () => {
    if (app.isMobile) {
      app.closeMobileSidebar()
    }
  }
)

menu.loadMenus()

const settingsVisible = ref(false)
const settings = reactive({
  locale: app.locale,
  size: app.size,
  mode: app.mode,
  vconsoleEnabled: app.vconsoleEnabled,
  theme: { ...app.theme }
})

const languageOptions = computed(() => [
  { label: t('中文'), value: 'zh-CN' },
  { label: t('英文'), value: 'en-US' }
])

const sizeOptions = computed(() => [
  { label: t('大'), value: 'large' },
  { label: t('默认'), value: 'default' },
  { label: t('小'), value: 'small' }
])

const modeOptions = computed(() => [
  { label: t('浅色'), value: 'light' },
  { label: t('深色'), value: 'dark' },
  { label: t('自动'), value: 'auto' }
])

function openSettings() {
  settings.locale = app.locale
  settings.size = app.size
  settings.mode = app.mode
  settings.vconsoleEnabled = app.vconsoleEnabled
  settings.theme = { ...app.theme }
  settingsVisible.value = true
}

function saveSettings() {
  app.setLocale(settings.locale as LocaleType)
  app.size = settings.size
  app.setMode(settings.mode)
  app.vconsoleEnabled = settings.vconsoleEnabled
  app.theme.primary = settings.theme.primary
  app.theme.success = settings.theme.success
  app.theme.warning = settings.theme.warning
  app.theme.danger = settings.theme.danger
  settingsVisible.value = false
}

/** 还原设置：二次确认后将全部设置恢复为默认值，并同步回抽屉表单 */
async function resetSettings() {
  const confirmed = await confirmDialog(t('确定要将所有设置恢复为默认值吗？'), t('还原设置'))
  if (!confirmed) return
  app.resetSettings()
  settings.locale = app.locale
  settings.size = app.size
  settings.mode = app.mode
  settings.vconsoleEnabled = app.vconsoleEnabled
  settings.theme = { ...app.theme }
}

watch(() => app.locale, () => {
  settings.locale = app.locale
})

watch(() => app.mode, () => {
  settings.mode = app.mode
})

function transformMenu(items: any[]): any[] {
  return items.map((item) => ({
    label: item.title,
    icon: item.icon,
    value: item.path,
    children: item.children?.length ? transformMenu(item.children) : undefined
  }))
}

const menuItems = computed(() => transformMenu(menu.menus))

function flattenMenus(items: any[], result: any[] = []): any[] {
  items.forEach((item) => {
    result.push(item)
    if (item.children?.length) {
      flattenMenus(item.children, result)
    }
  })
  return result
}

function buildMenuChain(node: any, byId: Map<number, any>): any[] {
  const chain: any[] = []
  while (node) {
    chain.unshift(node)
    node = node.parent_id ? byId.get(node.parent_id) : undefined
  }
  return chain
}

const breadcrumbItems = computed(() => {
  const items: { label: string; href?: string }[] = [{ label: t('首页'), href: '/#/dashboard' }]
  const flat = flattenMenus(menu.menus)
  if (!flat.length) {
    return items
  }

  const byPath = new Map<string, any>()
  const byId = new Map<number, any>()
  flat.forEach((item) => {
    if (item.path) byPath.set(item.path, item)
    byId.set(item.id, item)
  })

  // 优先精确匹配菜单路径
  let current = byPath.get(route.path)
  if (current) {
    buildMenuChain(current, byId).forEach((node) => {
      items.push({ label: node.title })
    })
    return items
  }

  // 其次按最长前缀匹配（用于 /lowcode/design/:id 等详情页）
  const prefixItem = flat
    .filter((item) => item.path && route.path.startsWith(item.path + '/'))
    .sort((a, b) => b.path.length - a.path.length)[0]

  if (prefixItem) {
    buildMenuChain(prefixItem, byId).forEach((node) => {
      items.push({ label: node.title })
    })
  }

  if (route.meta?.title) {
    items.push({ label: route.meta.title as string })
  }

  return items
})

function handleMenuSelect(value: string) {
  router.push(value)
}

async function handleLogout() {
  const redirect = route.fullPath
  await auth.logout()
  router.push({
    path: '/login',
    query: redirect !== '/login' ? { redirect } : undefined
  })
}

watch(
  () => route.path,
  () => {
    if (route.meta?.title) {
      app.addView({
        name: route.name as string,
        path: route.path,
        title: route.meta.title as string
      })
    }
  },
  { immediate: true }
)

function closeTab(tab: any) {
  app.removeView(tab.path)
  if (route.path === tab.path) {
    const views = app.visitedViews
    const idx = views.findIndex((v) => v.path === tab.path)
    const next = views[idx - 1] || views[idx] || views[0]
    if (next) router.push(next.path)
  }
}

const tabMenu = reactive({
  visible: false,
  x: 0,
  y: 0,
  tab: null as { name: string; path: string; title: string } | null
})

const closableTabs = computed(() => app.visitedViews.filter((v) => v.path !== '/dashboard'))

const closeOthersDisabled = computed(() => {
  if (!tabMenu.tab) return true
  return !closableTabs.value.some((v) => v.path !== tabMenu.tab!.path)
})

const closeAllDisabled = computed(() => closableTabs.value.length === 0)

function openTabMenu(e: MouseEvent, tab: any) {
  tabMenu.tab = tab
  tabMenu.visible = true
  // 防止菜单超出视口
  const menuWidth = 140
  const menuHeight = 110
  tabMenu.x = Math.max(0, Math.min(e.clientX, window.innerWidth - menuWidth))
  tabMenu.y = Math.max(0, Math.min(e.clientY, window.innerHeight - menuHeight))
}

function closeTabMenu() {
  tabMenu.visible = false
}

function handleTabMenuCommand(command: 'close' | 'others' | 'all') {
  const tab = tabMenu.tab
  closeTabMenu()
  if (!tab) return
  if (command === 'close') {
    if (tab.path === '/dashboard') return
    closeTab(tab)
  } else if (command === 'others') {
    if (closeOthersDisabled.value) return
    app.removeOthers(tab.path)
    if (route.path !== tab.path) router.push(tab.path)
  } else {
    if (closeAllDisabled.value) return
    app.removeAll()
    if (route.path !== '/dashboard') router.push('/dashboard')
  }
}

watch(() => route.path, closeTabMenu)
</script>

<style scoped>
.admin-layout {
  display: flex;
  height: 100vh;
  height: 100dvh;
  overflow: hidden;
}
.admin-sidebar {
  width: 220px;
  flex-shrink: 0;
  background: var(--w-bg-color);
  border-right: 2px solid var(--w-border-color-dark);
  display: flex;
  flex-direction: column;
  transition: width 0.2s;
  height: 100%;
  overflow: hidden;
}
.admin-sidebar.collapsed {
  width: 64px;
}
/* 收起时菜单撑满侧边栏，消除 w-menu 固定 48px 宽与侧边栏之间的空隙 */
.admin-sidebar.collapsed .sidebar-menu :deep(.w-menu--collapsed) {
  width: 100%;
  border-left: none;
  border-right: none;
}
.admin-sidebar.collapsed .sidebar-logo {
  justify-content: center;
  padding: 12px 0;
}
.sidebar-logo {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 12px;
  border-bottom: 1px solid var(--w-border-color);
  font-weight: bold;
  color: var(--w-color-primary);
  white-space: nowrap;
  overflow: hidden;
  flex-shrink: 0;
}
.sidebar-menu {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
}
.admin-main {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-width: 0;
  overflow: hidden;
}
.admin-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 16px;
  background: var(--w-bg-color);
  border-bottom: 2px solid;
  border-color: var(--w-border-color-light) var(--w-border-color-dark) var(--w-border-color-dark) var(--w-border-color-light);
}
.header-left { display: flex; align-items: center; gap: 12px; }
.header-right { display: flex; align-items: center; gap: 12px; font-size: 13px; }
.user-info { display: flex; align-items: center; gap: 8px; cursor: pointer; }

.settings-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 16px;
}

.tab-bar {
  display: flex;
  gap: 2px;
  padding: 4px 8px;
  background: var(--w-fill-color);
  border-bottom: 1px solid var(--w-border-color);
  overflow-x: auto;
}
.tab-item {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 4px 12px;
  background: var(--w-bg-color);
  border: 1px solid var(--w-border-color);
  color: var(--w-text-color-primary);
  font-size: 12px;
  cursor: pointer;
  white-space: nowrap;
  user-select: none;
}
.tab-item:hover { background: var(--w-fill-color-dark); }
.tab-item.active {
  background: var(--w-color-primary);
  color: var(--w-text-color-inverse);
  border-color: var(--w-color-primary);
}
.tab-close {
  cursor: pointer;
  opacity: 0.7;
}
.tab-close:hover { opacity: 1; }

.tab-menu-overlay {
  position: fixed;
  inset: 0;
  z-index: 2000;
}
.tab-menu {
  position: fixed;
  min-width: 120px;
  padding: 4px 0;
  background: var(--w-bg-color);
  border: 1px solid var(--w-border-color-dark);
  box-shadow: 2px 2px 6px rgba(0, 0, 0, 0.25);
}
.tab-menu-item {
  padding: 6px 16px;
  font-size: 12px;
  color: var(--w-text-color-primary);
  cursor: pointer;
  white-space: nowrap;
}
.tab-menu-item:hover {
  background: var(--w-color-primary);
  color: var(--w-text-color-inverse);
}
.tab-menu-item.disabled {
  color: var(--w-text-color-disabled);
  cursor: not-allowed;
}
.tab-menu-item.disabled:hover {
  background: transparent;
  color: var(--w-text-color-disabled);
}

.admin-content {
  flex: 1;
  overflow: auto;
}

/* 移动端抽屉式侧边栏 */
.admin-sidebar.mobile {
  position: fixed;
  left: 0;
  top: 0;
  bottom: 0;
  z-index: 1000;
  transform: translateX(-100%);
  width: 220px;
  box-shadow: 4px 0 12px rgba(0, 0, 0, 0.3);
}
.admin-sidebar.mobile.visible {
  transform: translateX(0);
}
.mobile-sidebar-overlay {
  position: fixed;
  inset: 0;
  z-index: 999;
  background: rgba(0, 0, 0, 0.45);
}

@media (max-width: 768px) {
  .admin-header {
    padding: 6px 10px;
  }
  .header-right {
    gap: 6px;
  }
  .user-info {
    padding: 2px;
  }
  .user-nickname,
  .logout-text {
    display: none;
  }
  .tab-item {
    min-height: 32px;
    padding: 6px 12px;
    font-size: 13px;
  }
  .tab-close {
    font-size: 14px;
    padding: 4px;
    margin: -4px;
  }
}
</style>
