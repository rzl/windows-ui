# 表单/列表设计器配置规范

> 本文档定义低代码平台中表单设计器与列表设计器保存的 JSON 配置结构，便于前后端解析与扩展。

## 表单设计器

### 表单布局可视化设计器

「表单设计」标签页的「布局配置」按钮会打开基于页面设计器（`WPageDesigner`）的全屏布局设计器（`FormLayoutDesignerDialog`，位于 `lowcode-admin/src/components/form-layout-designer/`）。

实现要点：

- **全量组件面板**：布局设计器直接使用页面设计器完整组件库（布局 / 展示 / 表单 / 数据 / 交互五个分组）；`form-field / form-grid / form-subtable` 三种表单专用节点由设计器打开时动态注册，自动混入对应分组。
- **运行时全量委托**：`WDynamicForm` 的 PageNode 布局将 `form-field / form-grid / form-subtable` 注册为页面设计器插件组件（桥接字段运行时），其余全部节点委托给页面设计器渲染器 `render-component`，并以表单记录为 `formData` 注入 `PageContext`——页面设计器的全部内置组件、插件市场自定义组件、iframe 嵌入（模型 / 仪表盘 / 报表）均可在表单布局中使用；字段节点的校验、联动、选项等行为由字段运行时保证，与 legacy 布局完全一致。
- **动态注册设计时组件**：打开设计器时通过 `registerComponent` 注册 `form-field / form-grid / form-subtable`，画布渲染读取模块级上下文中的当前模型字段元数据（`setFormLayoutDesignContext`），关闭时 `unregisterComponent` 注销，避免污染自定义页面设计器；text/divider/image 为页面设计器内置类型，无需注册。
- **schema**：设计器直接保存页面设计器节点树（`{ components: [...] }`，类型 `PageFormLayout`），运行时由 `WDynamicForm` 的 PageNode 布局引擎（core `dynamic-form/page-layout-engine.ts`）渲染，设计时画布与运行时行为一致。
- **旧数据兼容**：历史遗留的 legacy `FormLayout`（`root/fieldset/tabs/grid/subtable`）在打开设计器时由 `convert.ts` 的 `formLayoutToComponents` 单向迁移为节点树，保存后即升级为新 schema；运行时两种 schema 按 `components` 字段自动分流，legacy 渲染路径保留。
- **字段运行时**：`WDynamicForm` 将字段级行为（校验 / 联动 / 动态选项 / 默认值 / 编码规则）抽取为 `form-runtime.ts` 的 `createFieldRuntime`，两种布局引擎共用，行为完全一致。
- **字段行为与布局分层**（2026-10-26）：`config.fields` 只存字段行为（控件类型/必填/校验/编码/联动/选项），`config.layout` 只存结构（分组/页签/子表/节点编排），单一数据源。存在布局时"表单显示（inForm）"由布局中的 form-field 节点推导（画布上有 = 显示），保存时自动回写；无布局时以表格勾选为准。保存始终保留全部字段的行为配置，取消"表单显示"不再丢失配置；后端编码规则仅对 inForm ≠ false 的字段生成。布局设计器属性面板可直接编辑字段行为：core 的 `propertySchema` 支持函数形式（按节点动态返回）、`PropertySchemaField.scope: 'host'` 属性项通过 `DESIGNER_HOST_PROPERTY_RESOLVER` 注入的宿主解析器读写（form-layout-designer 经 context.behavior 桥接到 formConfigMap，与表格视图实时同步）；联动/动态选项等复杂配置仍在表格视图编辑。
- **布局独立配置**（2026-10-26）：布局从表单配置 JSON 中拆出为独立列表 `lowcode_form_layouts`——一个模型可对应多个布局，单个生效（`is_active`，切换为事务先清后设）。表单设计工具栏「布局配置」打开列表弹窗：新建（设计器）/ 编辑 / 设为生效 / 复制（未生效副本）/ 删除；「按关联生成布局」移入弹窗，生成未生效新布局后**二次确认**是否设为生效；「新建布局」弹框支持编辑布局名称（默认"布局-yyyyMMddHHmm"）并选择布局类型（单表布局 plain / 布局3 子表纵排 / 布局1 子表 Tab / 布局2 主表子表 Tab），确认后生成骨架并进入设计器微调。生效布局在业务页面与预览渲染；无生效布局时按「默认子表」开关回落。「使用布局」开关与 `config.layout`/`config.useLayout` 废弃（存量布局由迁移 20261026000000 搬入布局表，按原 useLayout 语义置生效标记）。设计器保存 → 更新对应布局行（新增时无生效布局则自动生效）。
- **字段行为与布局分层**：`config.fields` 只存字段行为（控件类型/必填/校验/编码/联动/选项），布局行只存结构编排，单一数据源。存在生效布局时"表单显示（inForm）"由布局中的 form-field 节点推导，保存表单配置时自动回写；无生效布局时以表格勾选为准。
- **运行时加载**：`LowcodePage.loadModel` 读取 `saved.layout` 传入 `WDynamicForm` 的 `layout` prop（2026-10-21 修复：此前运行页从未加载布局配置，布局仅停留在设计端）。
- **子表保存链路**（2026-10-25）：`form-subtable` 节点的 `props.field` 是表单数据中的数组键（虚拟键，非模型字段），`subModelCode/foreignField/localField` 描述子模型落库映射。编辑弹窗打开时 `LowcodePage` 按 `foreignField = 主记录id` 加载明细行到该数组；提交后端 `dynamicCreate/Update` 读取布局中的子表配置，将数组行按 id 增量同步到子模型物理表（带 id 的更新、无 id 的新增、未提交的删除），删除主记录/批量删除时级联清理明细。子表列控件支持 `input/number/date/switch/ref`，`ref` 列通过 `ref: "模型.显示字段"` 渲染引用下拉。一对一场景使用 `form-one` 节点（「一对一表单」组件）：字段以表单项形式渲染（非表格），数据按对象存取，后端按外键 upsert（清空即删除、键缺失跳过保留）。子表写入复用主模型的按钮权限，不单独校验子模型权限。一个表单布局可配置多个子表节点（如销售订单的明细/收款/发货记录），后端按配置逐个同步；编辑弹窗打开时按子表配置逐个加载明细，加载失败的子表键不随保存提交，避免以空数组覆盖已有明细。全空行（只点新增行未填写）提交时不落库，清空已有行后保存等价于删除该行。
- **一键生成布局**（2026-10-26）：表单设计工具栏「按关联生成布局」下拉——取模型全部 `hasMany` 关联，生成「表单字段栅格 + 默认子表节点」布局并保存（自动开启「使用布局」）。三种模板（布局1/布局2/布局3）：`tabs-sub` 子表 Tab 切换（字段栅格在上，每个子表一个页签）、`tabs-all` 主表子表 Tab 切换（首个页签为主表字段栅格）、`collapse` 折叠面板（每个子表一个折叠面板、可同时展开多个，面板承载标题、子表卡片进入 flush 贴合模式）；另有 `stack` 子表纵排作为运行时默认子表的内部形态。子表数据键取关系编码（与运行时默认子表的推导一致），列默认取子模型全部字段（排除外键），ref 字段自动渲染引用下拉，生成后可在布局设计器中微调。
- **运行时默认子表**（2026-10-26）：表单配置 `useDefaultSubtable`（默认开启，表单设计工具栏有开关）。模型未使用布局时，运行页自动按 `hasMany` 关联生成「字段栅格 + 子表」布局（数据键 = 关系编码，不落库）；后端保存/级联删除时若布局无子表配置，则按同样规则从关联推导（`getEffectiveSubtableConfigs`），保证运行时默认子表的提交能正确落库。关闭开关后子表数组不渲染也不同步。
- **JSON 兜底**：「布局JSON」按钮保留手写方式，两种方式编辑同一份数据。

### 字段配置项

| 属性 | 类型 | 说明 |
|------|------|------|
| field | string | 字段名（英文） |
| label | string | 显示名称 |
| type | string | 组件类型 |
| required | boolean | 是否必填 |
| validationRule | string | 后端校验规则编码 |
| dependsOn | object | 联动显示条件 |
| options | array | 静态选项（`select/radio/checkbox` 使用） |
| dynamicOptions | object | 动态选项配置 |
| codingRule | string | 编码规则编码，新增记录时自动生成编码 |
| refModel | string | 关联模型编码，`ref` 类型使用 |
| refDisplayField | string | 关联模型显示字段，`ref` 类型使用 |
| defaultValueType | string | 默认值类型：`constant`、`currentUser`、`currentTime`、`currentDept`、`field`、`expr` |
| defaultValueExpr | string | 默认值表达式，随类型不同含义不同 |

### dependsOn 结构

```json
{
  "field": "gender",
  "value": "2",
  "operator": "eq"
}
```

| 属性 | 说明 |
|------|------|
| field | 依赖字段名 |
| value | 依赖值 |
| operator | 条件操作符：`eq` / `ne` / `empty` / `notEmpty` |

### 支持的组件类型

| type | 组件 | 说明 |
|------|------|------|
| input | WInput | 文本输入 |
| textarea | WInput type="textarea" | 多行文本 |
| number | WInputNumber | 数字输入 |
| switch | WSwitch | 开关 |
| date | WDatePicker | 日期选择 |
| datetime | WDatePicker | 日期时间选择 |
| select | WSelect | 下拉选择 |
| radio | WRadioGroup | 单选组 |
| upload | WUpload | 文件上传 |
| cascader | WCascader | 级联选择 |
| rich-text | WRichText | 富文本编辑器 |
| ref | WSelect | 关联模型，需配置 `refModel` 与 `refDisplayField` |

### 示例

```json
{
  "fields": [
    {
      "field": "name",
      "label": "姓名",
      "type": "input",
      "required": true
    },
    {
      "field": "gender",
      "label": "性别",
      "type": "select",
      "required": false,
      "options": [
        { "label": "男", "value": "1" },
        { "label": "女", "value": "2" }
      ]
    },
    {
      "field": "city",
      "label": "城市",
      "type": "select",
      "dynamicOptions": {
        "type": "dict",
        "dependsOn": "province",
        "dictCode": "city"
      }
    }
  ]
}
```

### dynamicOptions 结构

| 属性 | 类型 | 说明 |
|------|------|------|
| type | string | 数据源类型：`dict` / `sql` / `api` / `script` |
| dependsOn | string | 依赖字段名，依赖值变化时重新加载 |
| dictCode | string | `dict` 类型使用的字典编码 |
| sql | string | `sql` 类型使用的只读查询 |
| api | object | `api` 类型的接口配置 |
| script | string | `script` 类型的执行脚本 |

## 列表设计器

### 字段配置项

| 属性 | 类型 | 说明 |
|------|------|------|
| field | string | 字段名 |
| label | string | 表头名称 |
| inTable | boolean | 是否在表格中显示 |
| searchable | boolean | 是否可在查询区使用 |
| sortable | boolean | 是否支持点击表头排序 |
| width | number | 列宽 |

### 示例

```json
{
  "fields": [
    {
      "field": "name",
      "label": "姓名",
      "inTable": true,
      "searchable": true,
      "sortable": true,
      "width": 120
    },
    {
      "field": "age",
      "label": "年龄",
      "inTable": true,
      "searchable": true,
      "sortable": true,
      "width": 80
    }
  ]
}
```

## 首页组件配置

### 组件（widget）结构

| 属性 | 类型 | 说明 |
|------|------|------|
| type | string | 组件类型：`stat` / `link` / `dashboard` / `notice` |
| title | string | 卡片标题 |
| icon | string | 图标名 |
| color | string | 颜色：`primary` / `success` / `warning` / `danger` |
| field | string | `stat` 类型使用，对应统计字段名 |
| dataSource | object | `stat` 类型的数据源配置，可选 |

### 统计卡片数据源

当 `type` 为 `stat` 时，可通过 `dataSource` 动态获取统计值。未配置数据源时，优先使用后端默认统计（`userCount` / `modelCount` / `messageCount`）。

```json
{
  "type": "stat",
  "title": "今日订单",
  "field": "orderCount",
  "icon": "order",
  "color": "primary",
  "dataSource": {
    "type": "sql",
    "sql": "SELECT count(*) as count FROM orders WHERE date(create_time) = date('now')"
  }
}
```

`dataSource.type` 支持：

| 类型 | 字段 | 说明 |
|------|------|------|
| `static` | `value` | 固定值 |
| `sql` | `sql` | 只读 SELECT 查询，结果取首条数据的第一个数字或首个字段 |
| `api` | `api.method` / `api.url` | 调用内部接口，返回 data 字段 |
| `script` | `script` | 在线 JS 脚本，可调用 `db.raw()` 与 `http()` |

### 编码规则

当字段配置了 `codingRule` 后，动态表单在新增模式下会自动调用编码规则生成接口回填该字段值；后端 `dynamicCreate` 也会在字段为空时兜底生成，确保直接调用 API 时编码一致。

```json
{
  "field": "orderNo",
  "label": "订单编号",
  "type": "input",
  "codingRule": "ORDER_NO"
}
```

### 关联模型

当字段类型为 `ref` 时，需要配置 `refModel`（关联模型编码）与 `refDisplayField`（关联模型显示字段）。动态表单会以下拉选择方式展示关联记录，列表中会显示关联记录的值而非原始 ID。

```json
{
  "field": "customerId",
  "label": "客户",
  "type": "ref",
  "refModel": "customer",
  "refDisplayField": "name"
}
```

### 流程设计

流程配置通过可视化设计器完成，支持的节点类型：

- `start`：开始节点
- `approve`：审批节点（支持角色/用户/部门审批）
- `cc`：抄送节点
- `condition`：条件分支节点
- `sign`：会签节点（全部通过 / 一人通过）
- `end`：结束节点

流程保存后存储为 `{ nodes: FlowNode[], transitions: FlowTransition[] }` 结构，后端流程引擎按此执行。

详细使用说明见 [flow-designer.md](./flow-designer.md)。

### 数据权限

模型级数据权限在「模型信息」中配置：

| 权限范围 | 说明 |
|----------|------|
| `all` | 全部可见 |
| `self` | 仅本人创建的数据 |
| `dept` | 本部门数据 |
| `dept_and_child` | 本部门及子部门数据 |

前端 `LowcodePage` 会根据 `/lowcode/models/code/:code/permission` 返回的权限控制页面元素：

- `none`：显示无权限提示，不渲染列表
- 操作权限：`canCreate`、`canEdit`、`canDelete`、`canExport`、`canImport`
- 设计权限：`canDesign`（仅管理员）

`ModelList` 对普通用户自动过滤掉 `data_permission = 'none'` 的模型；模型设计器仅管理员可保存配置。

### 列表设计

列表配置支持以下字段级属性：

| 属性 | 类型 | 说明 |
|------|------|------|
| inTable | boolean | 是否在列表显示 |
| format | string | 列格式化：`date`、`datetime`、`number`、`money`、`percent`、`boolean`、`dict` |
| align | string | 对齐方式：`left`、`center`、`right` |
| fixed | string | 固定列：`left`、`right` |
| searchable | boolean | 是否可查询 |
| searchMode | string | 查询方式：`eq`、`like`、`between`、`gt`、`lt`、`gte`、`lte` |
| sortable | boolean | 是否可排序 |
| width | number | 列宽 |

表格级配置：

| 属性 | 类型 | 说明 |
|------|------|------|
| toolbar | string[] | 工具栏按钮：`create`、`batchDelete`、`export`、`import` |
| rowActions | string[] | 行操作按钮：`edit`、`delete`、`view` |

### 默认值表达式

字段支持配置动态默认值，新增记录时自动填充。

```json
{
  "field": "createBy",
  "label": "创建人",
  "type": "input",
  "defaultValueType": "currentUser"
}
```

支持的类型：

| 类型 | 说明 | `defaultValueExpr` 含义 |
|------|------|------------------------|
| `constant` | 常量 | 直接作为字段值 |
| `currentUser` | 当前用户 | 无需填写，取 `userInfo.id` |
| `currentDept` | 当前部门 | 无需填写，取 `userInfo.deptId` |
| `currentTime` | 当前时间 | 无需填写，根据字段类型返回日期或日期时间 |
| `field` | 关联字段 | 填写其他字段名，取该字段当前值 |
| `expr` | 表达式 | 填写 JS 表达式，例如 `date('Y-m-d')` |

后端 `dynamicCreate` 也会在字段为空时兜底计算默认值。

### 扩展规范

#### 通过插件扩展（推荐）

平台已支持通过「插件市场」扩展字段类型、图表类型和页面组件，无需修改核心代码：

1. 字段类型扩展：在插件 `contributions.fieldTypes` 中声明，运行时由 `fieldTypeRegistry` 消费。
2. 图表类型扩展：在插件 `contributions.charts` 中声明，运行时调用 `api.registerChart` 注册渲染器。
3. 页面组件扩展：在插件 `contributions.components` 中声明，运行时调用 `api.registerComponent` 注册组件。

详细开发指南见 [plugin.md](../manuals/lowcode/plugin.md)。

#### 手动扩展（不推荐）

新增组件类型时：

1. 在 `WDynamicForm` 中增加该类型的渲染分支。
2. 在表单设计器的 `formTypeOptions` 中增加选项。
3. 同步更新：
   - `docs/dynamic-form/usage.md`
   - `sop/lowcode/designer-spec.md`
   - `sop/manuals/lowcode/form-designer.md`

扩展首页统计数据源类型时：

1. 在 `dashboard.service.ts` 的 `executeDataSource` 或 `resolveStatValue` 中处理新类型。
2. 在 `HomepageConfig.vue` 中增加对应配置项。
3. 同步更新 `sop/manuals/lowcode/homepage-config.md`。

## 自定义页面设计器

### 页面配置结构

`lowcode_pages.config` 存储完整的页面 JSON 配置：

```json
{
  "title": "页面标题",
  "description": "页面描述",
  "formData": { "username": "" },
  "subPages": [
    {
      "code": "user-form",
      "name": "用户表单",
      "config": {
        "components": [
          { "id": "i1", "type": "input", "props": { "label": "用户名", "field": "username" }, "styles": {} }
        ]
      }
    }
  ],
  "components": [
    {
      "id": "comp_xxx",
      "type": "text",
      "props": { "content": "Hello", "tag": "p", "align": "left" },
      "styles": { "marginTop": "12px" },
      "dataSource": { "type": "static", "value": "" },
      "events": {
        "onClick": {
          "condition": "formData.agree === true",
          "actions": [
            { "action": "setVariable", "variable": "submitted", "value": true },
            { "action": "navigate", "target": "/success" }
          ]
        }
      }
    }
  ]
}
```

### 通用字段

| 属性 | 类型 | 说明 |
|------|------|------|
| id | string | 组件实例唯一标识 |
| type | string | 组件类型 |
| props | object | 组件属性 |
| styles | object | 自定义样式（marginTop、marginBottom、marginLeft、marginRight、width 等） |
| children | array | 容器类组件的子组件 |
| dataSource | object | 数据绑定配置 |
| events | object | 交互事件配置 |
| tab | string | 在 `tabs` 容器中表示所属标签页 |

### 子页面

| 属性 | 类型 | 说明 |
|------|------|------|
| code | string | 子页面编码，作为 `openDialog` 的 target |
| name | string | 子页面名称，弹窗标题默认使用该值 |
| config | PageConfig | 子页面配置，结构与主页面 `config` 一致 |

### 布局组件

| type | 说明 | props |
|------|------|-------|
| container | 容器 | padding |
| card | 卡片 | title |
| row | 栅格 | gutter、type、justify、align、wrap |
| col | 列（仅用于 row 内部） | span、offset |
| tabs | 标签页 | tabs（数组：{label, name}）、modelValue |

栅格布局使用 `row` 包裹 `col`，再由 `col` 包裹实际内容组件。设计器拖拽组件到 `row` 时会自动用 `col` 包装。标签页使用 `WTabs` / `WTabPane` 渲染，子组件通过 `tab` 字段关联到对应 `name` 的标签页。

### 展示组件

| type | 说明 | props |
|------|------|-------|
| text | 文本 | content、tag、align |
| image | 图片 | src、alt、width、height、objectFit |
| divider | 分隔线 | text、direction、margin |
| statistic | 统计卡片 | title、value、prefix、suffix、precision、icon、color、valueStyle |
| chart | 图表 | title、height、chartType、option |
| alert | 公告 | content、type |
| tag | 标签 | label、type |
| progress | 进度条 | percentage、status、width、showText |
| avatar | 头像 | src、alt、icon、shape |
| badge | 徽标 | text、value、isDot、type |
| steps | 步骤条 | items、active |
| timeline | 时间线 | items |
| table | 表格 | title、columns、height、dataSource |
| list | 列表 | itemTitle、itemDesc、itemIcon、dataSource |

### 数据组件

| type | 说明 | props |
|------|------|-------|
| model | 嵌入模型 CRUD 页面 | modelCode、height |
| dashboard | 嵌入仪表盘 | dashboardCode |
| report | 嵌入报表 | reportCode |

### 表单组件

| type | 说明 | props |
|------|------|-------|
| input | 输入框 | label、placeholder、type、field、modelValue |
| select | 选择器 | label、placeholder、options、field、modelValue |
| radio | 单选框 | label、options、field、modelValue |
| checkbox | 多选框 | label、options、field、modelValue |
| switch | 开关 | label、field、modelValue |
| date-picker | 日期选择 | label、placeholder、field、modelValue |

表单组件通过 `props.field` 与页面级 `formData` 双向绑定；未配置 `field` 时仅作为默认值展示。

### 交互组件

| type | 说明 | props / events |
|------|------|----------------|
| button | 按钮 | label、type；events.onClick.action |
| link | 链接 | label、path |

### 数据源配置

| type | 字段 | 说明 |
|------|------|------|
| static | value | 静态值 |
| sql | sql / transformScript | 只读 SELECT 查询，可附加转换脚本 |
| api | api.method / api.url / api.params / api.body / transformScript | 调用内部接口 |
| script | script | 在线 JS 脚本，可调用 `db.raw()` 与 `http()` |

### 画布交互

- 左侧组件库拖拽/点击添加组件；容器组件（container/card/row/tabs）可嵌套子组件。
- 工具栏提供撤销/重做、复制/粘贴、缩放、网格显示、预览、保存。
- 选中节点后按 `Delete` / `Backspace` 删除，`Esc` 取消选中。
- 拖拽到画布或容器时，目标区域会高亮提示。
- 按住 `Ctrl` + 滚轮可缩放画布。

### 事件动作

单个事件可包含 `condition` 执行条件表达式，以及 `actions` 链式动作数组。条件表达式可访问 `formData` 与 `pageState`。

| action | target / 其他字段 | 说明 |
|--------|-------------------|------|
| navigate | target：路由路径 | 跳转页面 |
| openExternal | target：URL | 打开外部链接 |
| openDialog | target、dialogOptions | 打开弹窗，支持配置弹窗尺寸与 footer |
| callApi | target、method、params、body | 调用接口 |
| setVariable | variable、value | 设置 pageState 变量 |
| refresh | - | 刷新当前组件数据源 |
| goBack | - | 返回上一页 |

```json
{
  "onClick": {
    "condition": "formData.status === '1'",
    "actions": [
      { "action": "setVariable", "variable": "done", "value": true },
      { "action": "navigate", "target": "/detail" }
    ]
  }
}
```

事件动作已支持插件化注册表，可通过 `registerAction` 新增自定义动作：

```ts
import { registerAction } from '@windows-ui/core/page-designer/plugin-manager'

registerAction({
  action: 'sendMessage',
  label: '发送消息',
  fields: [
    { type: 'input', key: 'target', label: '消息模板编码' },
    { type: 'json', key: 'params', label: '模板参数' }
  ],
  execute(config, ctx) {
    // 通过 ctx 可访问 pageState / formData / emit / callApi 等
    ctx.emit('sendMessage', { template: config.target, params: config.params })
  }
})
```

`openDialog` 支持 `dialogOptions` 配置：

```json
{
  "action": "openDialog",
  "target": "sub-page-code",
  "dialogOptions": {
    "width": 900,
    "height": 600,
    "fullscreen": false,
    "showFooter": true
  }
}
```

### 属性面板 Schema

设计器右侧属性面板由 `propertySchema` 驱动。每个组件（含插件组件）可在注册时声明自己的属性配置，属性编辑器会自动渲染对应表单控件，无需为每种组件硬编码模板。

`propertySchema` 为字段数组，每个字段结构如下：

| 字段 | 类型 | 说明 |
|------|------|------|
| `type` | string | 控件类型：`input` / `textarea` / `number` / `select` / `switch` / `color` / `json` / `dataSource` / `events` / `options` / `items` / `slider` |
| `key` | string | 绑定路径：`props.xxx` / `styles.xxx` / `dataSource` / `events` / `option` |
| `label` | string | 显示名称 |
| `placeholder` | string | 占位提示 |
| `options` | array | `select` 类型的可选项 `{ label, value }` |
| `default` | any | 当节点未配置该字段时的默认值 |
| `min` / `max` / `step` | number | `number` / `slider` 类型的数值范围与步长 |
| `rows` | number | `textarea` / `json` / `options` / `items` 的行数 |
| `group` | string | 分组标题，用于在属性面板中分块展示 |

示例：

```json
[
  { "type": "input", "key": "props.title", "label": "标题", "default": "统计标题" },
  { "type": "select", "key": "props.color", "label": "颜色", "options": [
    { "label": "主色", "value": "primary" },
    { "label": "成功", "value": "success" }
  ], "default": "primary" },
  { "type": "dataSource", "key": "dataSource", "label": "数据源", "default": { "type": "static", "value": 0 } }
]
```

插件组件注册时可通过 `propertySchema` 声明属性，运行时即拥有可视化编辑能力：

```ts
registerComponent({
  type: 'my-component',
  label: '我的组件',
  category: 'display',
  defaultNode: () => ({ type: 'my-component', props: { title: '示例' }, styles: {} }),
  render: ({ node }) => h(MyComponent, { ...node.props }),
  propertySchema: [
    { type: 'input', key: 'props.title', label: '标题', default: '示例' },
    { type: 'color', key: 'styles.backgroundColor', label: '背景色' }
  ]
})
```

