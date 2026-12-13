# bruno-spring-sync

把 Spring 项目的接口定义变成**本地 Bruno 集合里的请求**，类似 Apifox Helper —— 但不需要任何服务器，全部在你本机完成。

- **一个文件**：`BrunoSync.java`（零依赖，JDK 21 直接 `java BrunoSync.java ...` 运行，无需编译、无需 Maven/Gradle）
- **两种数据源**：静态解析 Java 源码，或抓运行中的 `/v3/api-docs`
- **两种用法**：① 命令行 / IDEA External Tool；② 本仓库重新打包的 Bruno（v2.0.0 起已内置生成器）里，集合菜单点「从项目同步」即可一键完成

---

## 为什么是这个形态

Bruno 没有对外的写入 / 导入 API（唯一的 HTTP 服务是只读 mock-server；`bru import` 只能新建空集合，目录非空会报 `Output directory is not empty`）。但 Bruno 内置了两件事：

1. **集合目录实时监听**（chokidar）：外部进程写入 `.bru` 会秒级出现在侧栏；
2. **OpenAPI 同步**：支持本地文件作为 spec 源，能按 tag 分组、增量合并、保留你改过的值。

所以本工具只做一件最便宜、最稳的事：**把源码/文档变成一份 OpenAPI 3.x 文件并登记到集合**，剩下交给 Bruno。

```
Java 源码 ──javac Tree API──┐
                            ├─► OpenAPI 3.x ──► <集合>/openapi.json
运行中的 /v3/api-docs ──────┘        │
                                     ├─► bruno.json 登记 openapi[0].sourceUrl
                                     └─► collection.bru 注入 baseUrl 变量
                                              │
                                    Bruno：检查更新 → 审查并同步 → .bru 请求
```

---

## 一键用法：在 Bruno 里「从项目同步」（本仓库打包版内置）

本仓库重新打包的 Bruno 已把 `BrunoSync.java` 打进 App（`Contents/Resources/bruno-sync/BrunoSync.java`），并在界面上加了入口：

1. 打开一个集合 → 右上角 `⋯` 菜单 → **从项目同步**（或 OpenAPI 页头部的「从项目同步」按钮）。
2. 首次会弹窗：填**项目根目录**（Spring 工程根，含 `src/main/java`）、可改源码目录、可选 Server URL / 标题 → **保存并同步**。
3. Bruno 会在主进程里 `spawn java` 跑生成器 → 写出 `<集合>/openapi.json` → 自动执行「比较 + 应用」，请求直接出现在侧栏。

绑定信息写在集合内的 `bruno-sync.json`：

```json
{
  "project": "/Users/you/code/my-spring-api",
  "src": ["src/main/java"],
  "title": "My API"
}
```

之后每次只需点「从项目同步」重复第 3 步（不需要再填目录）。

> 说明：选中「从项目同步」时，接口会按 tag 建文件夹合并进集合；你在 Bruno 里改过的值会保留（增量合并）。

**目标文件夹（Target folder）**：弹窗里可填一个相对集合根目录的文件夹（例如 `workflow-service`）。填了之后，生成的接口会全部落在该文件夹下（内部再按 tag 分子文件夹），而不是散落在集合根目录。留空 = 放在集合根目录。已经导入到根目录的接口，再点一次「从项目同步」并填上同一个目标文件夹，会自动把它们移动到该文件夹里，并清理残留的空文件夹。需要 JDK：`/usr/bin/java` 或 `java` 在 PATH 中即可（可用环境变量 `BRUNO_JAVA_BIN` 指定）。

弹窗里还有两个可选项（默认都不勾）：

| 选项 | 作用 | 对已有请求的影响 |
|---|---|---|
| **按规范重置请求结构** | 用规范里的结构整体重写请求（参数/请求头/body），保留测试、脚本、断言 | 参数与请求头**以规范为准**，你手填的值会被规范值覆盖；测试/脚本保留 |
| **删除集合中不在规范里的接口** | 删除磁盘上存在、但新规范里已没有的请求文件（含手工新增的） | 这些 `.bru/.yml` 文件会被直接删掉，慎用 |

如何验证「重新打包后能同步成功、并且不会重复建请求」：

```bash
# 一条命令：构建前端 → 拷 web → 打 app → ad-hoc 签名 → 无头跑一次真实同步并断言请求数
NODE=/path/to/real/node HOME=$PWD/.dsh-home bash tools/bruno-spring-sync/verify/run.sh

# 验证并顺带产出 dmg/zip（会复制到仓库根）
NODE=/path/to/real/node HOME=$PWD/.dsh-home bash tools/bruno-spring-sync/verify/run.sh --package
```

> `--package` 里的 `hdiutil create` 需要能操作挂载卷的权限；受限沙箱里会以「目录非空」这种误导信息失败，请在有权限的终端跑，或只跑前 3 步再手工打包。

`verify/run.sh` 默认用 `tools/bruno-spring-sync/sample` 这个 Spring 样例工程验证，断言同步出 5 个请求（`User/` 下 5 个 + `folder.yml`）。脚本失败会以非 0 退出并打印实际文件清单。

单独跑验证（已打好 app 时，省掉构建）：

```bash
NODE_PATH=$PWD/node_modules node tools/bruno-spring-sync/verify/verify-sync.cjs \
  --app packages/bruno-electron/out/mac-arm64/Bruno.app \
  --collection /tmp/vc --project tools/bruno-spring-sync/sample --expect-ops 5
```

参数：`--reset`（勾「按规范重置」）、`--delete`（勾「删除多余接口」）、`--expect-ops N`（断言请求文件数）、`--keep`（复用固定 userData，便于测「值保留」这类需要同一 profile 的场景）。

> 值保留的前提：**同一个 Bruno 用户目录**（正常使用即是）。因为 Bruno 把上次同步的 spec 存在 App 的 userData 里，换了全新 profile 时所有接口会被当成「新增」，此时是直接按规范写文件，不会走合并保留。

---

## 环境

- **JDK 21**（JDK 11+ 即可，单文件源码模式）。不需要 Gradle/Maven，不需要联网。
- 本机已验证：`java -version` → 21.0.10 (arm64)。

---

## 快速开始

```bash
# 第一次：生成 spec + 登记集合 + 注入 baseUrl（集合不存在也没关系，会自动建 spec）
java tools/bruno-spring-sync/BrunoSync.java \
  --src src/main/java \
  --collection ~/bruno/my-api \
  --title "我的后端 API"
```

然后在 Bruno 里（只需第一次这样点）：

1. 打开该集合，选中它；
2. 右上角 **OpenAPI** 图标（或集合 `⋯` 菜单 → OpenAPI）；
3. **检查更新** → **审查并同步集合** → **全部接受** → **同步集合**。

侧栏就会出现 `User/ 查询用户列表`、`创建用户`……这样的请求。

**之后每次改完接口**，重跑同一条命令，再在 Bruno 点一次「检查更新 → 应用」：

```bash
java tools/bruno-spring-sync/BrunoSync.java --src src/main/java --collection ~/bruno/my-api
```

---

## 参数

| 参数 | 说明 |
|---|---|
| `--src <dir>` | Java 源码根目录，可重复（多模块就写多个）。如 `src/main/java` |
| `--url <api-docs>` | 直接抓运行中的 OpenAPI 文档，如 `http://localhost:8080/v3/api-docs` |
| `--collection <dir>` | Bruno 集合目录。spec 默认写到 `<collection>/openapi.json`，并自动登记到 `bruno.json` |
| `--out <file>` | 指定 spec 输出路径（默认 `<collection>/openapi.json` 或 `./openapi.json`） |
| `--title <t>` | 覆盖 `info.title` |
| `--version <v>` | 覆盖 `info.version`（默认 `1.0.0`） |
| `--server-url <u>` | 覆盖 `servers[0].url`，同时作为 `baseUrl` 变量（默认 `http://localhost:8080`） |
| `--include <pkg>` | 只扫描指定包前缀，可重复（大项目想只推某个模块时用） |
| `--class <类名>` | 只导入指定控制器（`qualifiedName` 或 `simpleName`，可重复）。等于「整类全导入」 |
| `--method <"GET /path">` | 只导入指定接口，key 形如 `"GET /api/users/{id}"`（可重复） |
| `--tag <标签>` | 只导入指定 `tag` 下的接口，可重复（等价于按控制器分组筛） |
| `--dry-run` | 只把 JSON 打到标准输出，不写文件 |
| `-h, --help` | 帮助 |

### 只导入部分接口（按控制器 / 指定接口）

三种方式，语义一致、可叠加（都为空 = 全量，向后兼容）：

1. **界面勾选（推荐）**：Bruno 里「从项目同步」→「扫描接口」→ 勾选控制器或单个接口 →「保存并同步」。选择持久化到 `bruno-sync.json` 的 `classes` / `methods`，下次打开自动回填。
2. **绑定后只推部分**：

   ```bash
   # 只推 UserController 整个类
   java BrunoSync.java bind ./my-collection --project . --class UserController
   # 只推两个具体接口
   java BrunoSync.java bind ./my-collection --project . \
     --method "GET /api/users/{id}" --method "POST /api/users"
   # 之后 sync 会沿用 bruno-sync.json 里的选择
   java BrunoSync.java sync ./my-collection
   ```

3. **一次性生成（不落绑定）**：

   ```bash
   java BrunoSync.java --src src/main/java --collection ./my-collection --class UserController
   ```

过滤规则：`class` 命中 = 该控制器全部接口（含将来新增的，适合「指定类导入」）；`method` 命中 = 单个接口；`tag` 命中 = 该 tag 全部接口；命中任一即导入，再与 `--include` 包前缀叠加。`bruno-sync.json` 中 `classes`/`methods`/`tags` 缺省即全量。

> 注意：缩小选择后若同时勾选「删除集合中不在规范里的接口」，未选中的接口会被从集合里删除。

### 列出控制器/接口（调试用）

```bash
java BrunoSync.java list --project .            # 纯 JSON：{ controllers: [ { qualifiedName, simpleName, tag, endpoints: [...] } ] }
```

### 自检（`doctor`）

同步出来是空的、或怀疑漏了接口时先跑它——只读，不改任何文件：

```bash
java BrunoSync.java doctor --project .
java BrunoSync.java doctor --src src/main/java --include com.example
```

输出示例：

```
Java: 21.0.10 (Oracle Corporation)
源码目录: /path/to/project/src/main/java
Java 文件: 42
解析错误: 0
控制器: 1
  - com.example.demo.UserController (User): 5 接口
```

它会告诉你：用的是哪个 JDK、探测到哪些源码目录、扫了多少文件、**有几个文件语法错误**（`文件:行号: 原因`）、发现几个控制器各多少接口。语法错误的文件不影响其它文件的解析（工具是语法级解析），但该文件里的接口会缺失——看到「解析错误」就去修那个文件。

---

## 在 IDEA 里做成「右键一键推送」

`Settings → Tools → External Tools → +`

**A. 整项目推送（推荐）**

| 字段 | 值 |
|---|---|
| Name | `推送到 Bruno` |
| Program | `/绝对路径/bin/java`（用 `which java` 查；要 JDK 不要 JRE） |
| Arguments | `$ProjectFileDir$/tools/bruno-spring-sync/BrunoSync.java --src $ProjectFileDir$/src/main/java --collection /Users/你/bruno/my-api` |
| Working directory | `$ProjectFileDir$` |

**B. 只推某个模块**（多模块工程）

- Arguments 里 `--src $ModuleFileDir$/src/main/java`，再加 `--include com.example.模块包`。

配置好后：菜单 `Tools → 推送到 Bruno`（或给它绑快捷键），跑完回 Bruno 点「检查更新 → 应用」。

> 小贴士：如果你项目已经集成 springdoc，也可以完全跳过解析源码——用
> `--url http://localhost:8080/v3/api-docs` 直接抓，最准（包含运行时动态拼接的路径）。

---

## 支持的 Spring 特性

- `@RestController` / `@Controller`
- 类级 `@RequestMapping(("/base"))`，方法级 `@GetMapping/@PostMapping/@PutMapping/@DeleteMapping/@PatchMapping/@RequestMapping(method=…)`
- `@PathVariable`（含 `@PathVariable("id")`）、`@RequestParam`（name/required/defaultValue）、`@RequestHeader`、`@RequestBody`、`@RequestPart`
- `@ModelAttribute` 与未注解的复杂对象 → 拆成查询参数
- **接口名称**：`@Operation(summary=…)` → Swagger 2 的 `@ApiOperation(value)`（或单值 `@ApiOperation("…")`）→ Javadoc 首行 → 方法名
- **Swagger 2 参数**：`@ApiImplicitParam` / `@ApiImplicitParams`（`name/value/required/dataType/paramType`）——签名里没有的参数会补上，已有参数只补「描述 / 必填 / 类型」，不会重复；`paramType` 省略时按路径模板判断 path/query
- **分组名**：`@Tag(name=…)` → Swagger 2 的 `@Api(tags={…})` / `@Api(value=…)` → 类名去掉 `Controller`
- 描述：参数取 Javadoc `@param`，请求体取 `@param body`，响应取 `@return`，字段取字段 Javadoc / `@Schema(description)` / `@ApiModelProperty(value)` / 校验注解 `message`
- 类型：String/基本类型/BigDecimal/UUID/LocalDate/LocalDateTime/Instant/枚举/`List`/`Set`/`Map`/`Optional`/`Page`/`ResponseEntity`/`MultipartFile`
- POJO 递归生成 `components.schemas`（`@JsonProperty` 改名、`@JsonIgnore` 跳过、`@NotNull/@NotBlank/@NotEmpty` 记 required、防循环引用）
- **继承字段**：`class User extends BaseEntity` 时把父类字段一并展开（沿 `extends` 递归、子类字段优先、同名字段去重、防环形继承；泛型父类按原始类型处理）
- **多状态码响应**：`@ApiResponse(code/responseCode=…, message/description=…)` 与 `@ApiResponses({…})`（Swagger 2 的 `code` 与 OpenAPI 3 的 `responseCode` 都认）；未声明 200 时仍按返回类型推断 200
- **安全方案**：类上的 `@SecurityScheme(name=…, type=…, scheme=…, bearerFormat=…, in=…, paramName=…)` 生成 `components.securitySchemes`；`@SecurityRequirement(name=…)` / `@SecurityRequirements({…})` 写在方法上优先、否则用类上的，落到每个操作的 `security`。引用了未声明的方案名会忽略并在 stderr 提示一次
- 忽略 `HttpServletRequest/Response`、`BindingResult`、`Principal` 等容器参数

> 老项目（springfox / Swagger 2 注解）可直接参考 `sample-swagger2/`：
> ```
> java -cp /tmp/bsout BrunoSync --src tools/bruno-spring-sync/sample-swagger2 --out /tmp/sw2.json
> ```
> 期望：接口名 `综告单列表`、分组 `工单报表v2`、参数 `scope/type/pageNum/pageSize` 均带描述。

![Swagger2 参数描述](docs/verify-swagger2-params.png)

生成的请求长这样（Bruno 会自动补 example 响应）：

```bru
meta {
  name: 获取单个用户
  type: http
  seq: 3
  tags: [User]
}
get {
  url: {{baseUrl}}/api/users/:id
  body: none
  auth: inherit
}
params:query {
  verbose: false
}
params:path {
  id:
}
```

`baseUrl` 变量写在 `collection.bru` 的 `vars:pre-request` 里，进 Bruno 的「变量」页就能改。

### 在 Bruno 里看字段描述

同步出的 spec 会带上接口摘要、**参数描述**、请求体模型描述、响应描述与**字段描述**（来源优先级）：

| 位置 | 说明来源 |
|---|---|
| 参数（path/query/header）描述 | Javadoc `@param 参数名 说明` |
| 请求体 / 响应描述 | Javadoc `@param body 说明`（请求体）、`@return 说明`（200 响应） |
| 模型字段描述 | 字段 Javadoc → `@Schema(description=…)` → `@ApiModelProperty(value=…)` → `@NotBlank/@NotNull/@NotEmpty/@Size(message=…)` |

Bruno 侧查看方式：

- **参数表**：请求页「参数」表右侧的「描述」列（来自 spec 的 `parameter.description`）。
- **字段说明面板**：请求页「请求体」标签右上角有「字段说明」开关，展开后按「参数 / 请求体 / 响应 2xx」三张表列出 `名称 / 类型 / 必填 / 描述`，嵌套对象按 `address.city` 缩进展开；数据直接读集合里的 `openapi.json`（或 Bruno 缓存的那份 spec），只读展示，不影响请求内容。未配置同步时显示「该集合未配置 OpenAPI 同步」。
- **请求「文档」标签**：每次同步（`sync` 与 `reset` 都会）把同样的三张表写进每个请求的 Docs 页——用 `<!-- bruno-sync:docs:start -->` … `<!-- bruno-sync:docs:end -->` 包住，**重复同步只替换这一块**，你在外面手写的说明会保留；「文档」标签在请求页 tab 行末尾的溢出菜单 `»` 里。

![字段说明面板](docs/verify-field-docs.png)

![请求 Docs 页](docs/verify-docs-tab.png)

---

## 已知限制

- **只支持 Java**（Kotlin 暂不支持）。
- 继承字段只沿 `extends` 单链展开；父类在**其它模块且未纳入 `--src`** 时找不到，该父类字段会缺失（用 `doctor` 可确认扫到的文件数）。
- 多状态码只解析独立的 `@ApiResponse` / `@ApiResponses`；`@Operation(responses = @ApiResponse(…))` 这种嵌套写法暂不解析。
- **不支持 Swagger 2.0**（Bruno 要求 OpenAPI 3.x；工具会直接报错提示）。
- 源码必须能被 `javac` **语法级**解析（缺依赖不影响，因为不做类型解析；但语法错误的文件会被跳过）。
- **yml 格式集合**（`opencollection.yml`）已支持：同步配置写在 `extensions.bruno.openapi[0]`，`baseUrl` 注入 `request.variables`。
- Bruno 的同步是「增 / 改为主」：你手动改过、spec 里没有的请求不会被删掉（这是安全的默认行为）。

---

## 验证脚本（verify/）

`verify/run.sh` 一条命令完成「构建 → 打包 app → 无头验证 →（可选）出 dmg/zip」。

**隔离用户目录（重要）**：Bruno 首次启动会往「文档/bruno」播种示例集合。验证脚本默认把用户目录隔离到 `$ROOT/.verify-home`，跑完自动清理，不会碰你的 `~/Documents/bruno`。

- macOS 上 `app.getPath('documents')` 走 `NSHomeDirectory`，**只认 `CFFIXED_USER_HOME`，不认 `$HOME`**——只设 `HOME` 是无效的，示例集合照样会写进真实文档目录。
- `verify-sync.cjs` 自身也会兜底隔离（并用 `DISABLE_SAMPLE_COLLECTION_IMPORT=true` 关掉播种），所以单独调用脚本同样安全。
- 需要复用真实用户目录时显式传 `BRUNO_VERIFY_REAL_HOME=1`。

## 排错

| 现象 | 处理 |
|---|---|
| `--url` 返回 404 | springdoc 默认 `/v3/api-docs`；再试 `/v3/api-docs.json`、`/api-docs`，或带 context-path |
| 报 `不是 OpenAPI 3.x` | 服务返回了 Swagger 2.0 或 YAML；请用 springdoc 或加 `.json` 后缀 |
| 中文变 `\uXXXX` | 工具已自动还原 Javadoc 中的 unicode 转义；若仍出现请升级到最新 `BrunoSync.java` |
| Bruno 里看不到 OpenAPI 图标 | 确认 `bruno.json` 顶层有 `openapi[0].sourceUrl`；或用集合 `⋯ → OpenAPI` |
| 想看详细堆栈 | `BRUNO_SYNC_DEBUG=1 java ...` |
| 同步出来是空的 / 少接口 | 先跑 `java BrunoSync.java doctor --project .`：看「解析错误」是否为 0、控制器数与接口数是否符合预期 |

---

## 目录结构

```
tools/bruno-spring-sync/
├── BrunoSync.java      # 生成器（单文件，零依赖）
├── README.md           # 本文件
└── sample/             # 可直接跑的示例 Spring 源码（UserController 等）
```

自测：

```bash
java tools/bruno-spring-sync/BrunoSync.java \
  --src tools/bruno-spring-sync/sample/src/main/java --dry-run
```
