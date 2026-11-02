# WDynamicForm 开发进度

## 状态

已完成（基础版本）

## 实现清单

- [x] 支持 input/number/textarea/select/radio/checkbox/switch/date/datetime/upload/cascader/rich-text 类型
- [x] 支持 `ref` 关联模型/关联关系字段类型（refModel / refDisplayField / refRelation / refFilter）
- [x] 支持 required/rules 校验
- [x] 支持后端校验规则（validationRule + validateRules）
- [x] 暴露 validate 方法供父组件调用
- [x] 支持字段联动（dependsOn）动态显示/隐藏
- [x] 支持 disabled/hidden 动态函数
- [x] 支持 custom 类型插槽
- [x] 在 windows-ui/src/index.ts 注册并导出
- [x] 编写 docs/designs/develops 三份文档
- [x] 支持移动端响应式适配（≤768px 自动单列、mobileColumns prop）

## 待优化项

- [ ] 支持 tree-select 等复杂字段
- [ ] 支持分组/分步骤表单

## 变更记录

- 2026-06-13：初始实现
- 2026-06-13：新增后端校验规则支持（validationRule + validateRules），暴露 validate 方法
- 2026-06-13：新增字段联动支持（dependsOn），支持 eq/ne/empty/notEmpty 四种条件
- 2026-06-13：新增 upload / cascader / rich-text 三种字段类型
- 2026-06-24：新增移动端响应式适配，≤768px 时 grid 布局自动降为 1 列，新增 mobileColumns prop
- 2026-06-25：新增 `ref` 字段对关联关系（refRelation）的支持，loadRefOptions 增加 relationCode 参数
- 2026-10-21：字段运行时抽取为 `form-runtime.ts`（createFieldRuntime），字段级行为（校验/联动/选项/默认值/编码）与控件渲染与布局引擎解耦；修复显式布局下 linkageRules 隐藏不生效的问题
- 2026-10-21：新增 PageNode 布局引擎（`page-layout-engine.ts`），`layout` 支持页面设计器节点树（form-field/form-grid/card/tabs/form-subtable/text/divider/image），按 schema 形态自动分流；子表编辑器抽取为 `renderSubTableEditor` 共享
- 2026-10-21：PageNode 布局改为全量委托页面设计器渲染器——form-field/form-grid/form-subtable 注册为页面设计器插件组件桥接字段运行时，其余节点（含插件市场自定义组件）由 render-component 渲染并以表单记录为 formData 注入 PageContext
- 2026-10-21：表单布局 PageContext 增强——展示类组件（统计卡片/文本/图片等）经绑定字段读取记录值，插件表单组件经 props.field 双向绑定记录字段
- 2026-10-25：子表编辑器升级为行内可编辑（单元格控件支持 input/number/date/switch/ref，ref 列经 loadRefOptions 渲染引用下拉），补齐 WTable 操作列使删除按钮可用；`renderSubTableEditor` 供 legacy 与 PageNode 两种布局引擎共用，桥接 `DynamicFormBridge` 新增 `loadRefOptions`
- 2026-10-26：修复「未知组件: form-subtable」——布局设计器关闭注销同名设计时组件后，PageNode 嵌套渲染（collapse/card 内子表）依赖插件查找但幂等标记阻止了补注册；ensureFormPageComponents 改为按实际注册状态检测缺失补注册
