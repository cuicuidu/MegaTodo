# MegaTodo

MegaTodo 是一款面向 Windows 桌面的轻量级待办小组件。它专注于快速记录、桌面常驻、分钟级提醒和简洁的任务管理体验，适合课程作业、论文进度、日常事项和临时备忘。

![MegaTodo preview](docs/assets/megatodo-preview.png)

## 功能特性

- 桌面小窗常驻，支持置顶、拖动和缩放，启动时恢复上次的位置和大小
- 半透明极简界面，适合长期放在桌面边缘使用
- 快速添加待办，输入内容后按 Enter 即可保存
- 支持标题、备注、优先级、截止时间和提醒时间
- 截止时间与提醒时间支持日期、小时和分钟
- 按优先级自动排序，高优先级任务会排在前面
- 支持拖拽调整同优先级任务的顺序
- 完成项按过去一天、一周、一个月、一年分组展示
- 应用隐藏到托盘后台后，仍会继续检查提醒
- 可在设置中切换开机自启动、后台启动、置顶和透明度
- 本地保存数据，不需要账号，不依赖云端服务

## 下载与安装

正式版本会通过 GitHub Releases 发布。下载便携版压缩包后，解压并双击 `MegaTodo.exe` 即可运行。

> 如果 Windows 提示“未知发布者”，可以选择“更多信息”并继续运行。MegaTodo 当前没有代码签名证书。

## 使用说明

在底部输入框输入待办内容，按 Enter 快速添加任务。

点击右上角 `+` 可以打开完整编辑窗口，设置任务备注、优先级、截止时间和提醒时间。点击任务内容可以再次编辑，点击左侧方框可以完成或取消完成任务。

待办列表会优先按照任务优先级排序。对于相同优先级的任务，可以拖动左侧手柄调整顺序。

点击齿轮按钮可以打开设置。开启「开机自启动」后，MegaTodo 默认在 Windows 登录时显示，并恢复上次调整的窗口位置和大小。如果旧版已经开启「开机后后台运行」，关闭该选项即可在登录时显示窗口。

在设置中还可以调整永远置顶和透明度。点击最小化按钮会隐藏窗口，应用仍会在后台托盘中运行并继续检查提醒。

## 提醒说明

MegaTodo 的提醒功能依赖应用进程运行。只要应用仍在桌面或托盘后台运行，到达提醒时间后会尝试唤起窗口并发送系统通知；如果应用已经完全退出，则不会触发提醒。

如果没有收到系统通知，请检查 Windows 通知权限、专注助手和免打扰设置。

## 数据与隐私

任务数据仅保存在当前 Windows 用户目录中：

```text
%APPDATA%\MegaTodo\tasks.json
```

MegaTodo 不会上传任务内容，也不会收集个人数据。

## 从源码构建

本项目使用 Tauri v2、TypeScript 和 Rust 构建。准备好 Node.js、Rust stable MSVC toolchain、Visual Studio Build Tools 与 WebView2 Runtime 后，可以在项目根目录执行：

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\build-tauri.ps1
```

构建完成后，可以执行：

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\Package-Portable.ps1
```

生成的便携版压缩包会输出到 `release/` 目录。

## 许可证

本项目基于 MIT License 开源。
