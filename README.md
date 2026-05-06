# AVW Windsurf Switch

Windsurf / VS Code 扩展版账号管理工具，基于 [liubao-cn/avw](https://github.com/liubao-cn/avw) 的 Windsurf 业务逻辑迁移而来。

本项目目标是把原 AVW Tauri 桌面应用中的 Windsurf 账号管理能力迁移为 VSIX 插件，直接在 Windsurf 侧边栏中完成账号导入、额度刷新和账号切换。

## 当前版本

当前版本：`0.1.2`

已实现并通过真实 Auth1 测试：

- Auth1 Token 导入
- 新版 `WindsurfPostAuth` protobuf 协议
- `GetCurrentUser` 账号信息反查
- 本地账号存储
- 敏感 Token 使用 VS Code `SecretStorage`
- `GetPlanStatus` 额度刷新
- 账号卡片展示
- `windsurf://` 登录回调切号基础链路
- VSIX 编译与打包

暂未开放：

- Session Token 作为导入入口
- Seamless Patch 写入 / 还原
- Pro 注入
- Analytics 独立面板
- 机器 ID 重置

## 功能

### Auth1 导入

支持粘贴单个或多行 `auth1_...` Token。

导入流程：

```text
auth1 token
  ↓
WindsurfPostAuth
  ↓
devin-session-token$
  ↓
GetCurrentUser
  ↓
保存账号
```

当前不支持把 `devin-session-token$...` 作为用户输入导入。

### 额度刷新

调用 Windsurf `GetPlanStatus`，解析：

- 套餐名称
- Prompt Credits
- Flow Credits
- Flex Credits
- 日额度百分比
- 周额度百分比
- 重置时间
- 套餐周期开始 / 到期时间

### 登录 / 切号

账号卡片中的「登录」即切号入口。

流程：

```text
选择账号
  ↓
GetOneTimeAuthToken
  ↓
打开 windsurf://codeium.windsurf#access_token=...
  ↓
Windsurf 接收回调并切换账号
```

后续可通过 Seamless Patch 提高不同 Windsurf 版本下的切号稳定性。

## 安装

从 Releases 下载 `.vsix` 后，在 Windsurf / VS Code 中执行：

```bash
code --install-extension avw-windsurf-switch-0.1.2.vsix
```

如果使用 Windsurf CLI，请替换为对应的 CLI 命令。

也可以在扩展面板中选择：

```text
Install from VSIX...
```

## 从源码构建

### 依赖

- Node.js 18+
- npm

### 安装依赖

```bash
npm install
```

### 编译

```bash
npm run compile
```

### 打包 VSIX

```bash
npm run package
```

产物示例：

```text
avw-windsurf-switch-0.1.2.vsix
```

## 项目结构

```text
src/
  extension.ts                  # 插件入口
  panel/AvwPanelProvider.ts      # 侧边栏 WebView
  services/
    accountStore.ts              # 账号存储
    auth1ImportService.ts         # Auth1 导入
    windsurfApi.ts                # Windsurf API / protobuf 请求
    windsurfProto.ts              # Protobuf 编解码辅助
    windsurfSwitch.ts             # 登录 / 切号
    windsurfPaths.ts              # Windsurf 路径检测
    seamlessPatch.ts              # 切号补丁检查骨架
  types/
    windsurf.ts                   # 类型定义
```

## 与桌面版 AVW 的关系

原项目 [liubao-cn/avw](https://github.com/liubao-cn/avw) 是 Tauri + Vue 3 桌面应用。

本项目是新的 VSIX 插件实现，保留 Windsurf 账号管理核心能力，但运行环境改为 Windsurf / VS Code Extension Host。

主要差异：

- 桌面版使用 Tauri Rust 后端
- VSIX 版使用 TypeScript Extension Host
- VSIX 版敏感信息存储到 `SecretStorage`
- VSIX 版 UI 运行在 WebView View
- VSIX 版当前只开放 Auth1 导入入口

## 安全说明

- Token 不会写入明文账号列表
- Auth1 / session / apiKey 存储在 `SecretStorage`
- 日志和 UI 应避免输出完整 Token
- Seamless Patch、Pro 注入、机器 ID 重置属于高级功能，后续会单独加入确认和备份机制

## License

MIT

