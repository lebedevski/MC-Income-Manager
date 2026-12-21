# 开发者收益平台

<p align="center">
  <a href="https://github.com/lebedevski/MC-Income-Manager/releases/latest">
    <img src="https://img.shields.io/github/v/release/lebedevski/MC-Income-Manager?style=for-the-badge&logo=github&logoColor=white&label=DOWNLOAD%20LATEST&color=3C8527" height="56" alt="下载最新版本" />
  </a>
</p>

<p align="center">
  <a href="https://github.com/lebedevski/MC-Income-Manager/releases">
    <img src="https://img.shields.io/github/downloads/lebedevski/MC-Income-Manager/total?style=for-the-badge&logo=github&logoColor=white&label=DOWNLOADS&color=3C8527" height="20" alt="下载量" />
  </a>
  <img src="https://img.shields.io/github/license/lebedevski/MC-Income-Manager?style=for-the-badge&logo=opensourceinitiative&logoColor=white&label=LICENSE&color=3C8527" height="20" alt="License MIT" />
  <a href="https://github.com/lebedevski/MC-Income-Manager/stargazers">
    <img src="https://img.shields.io/github/stars/lebedevski/MC-Income-Manager?style=for-the-badge&logo=github&logoColor=white&label=STARS&color=3C8527" height="20" alt="Stars" />
  </a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Windows-10%2F11-0078D4?style=for-the-badge&logo=windows11&logoColor=white" height="18" alt="Windows" />
  <img src="https://img.shields.io/badge/Android-7%2B-3DDC84?style=for-the-badge&logo=android&logoColor=white" height="18" alt="Android" />
  <img src="https://img.shields.io/badge/iOS-14%2B-000000?style=for-the-badge&logo=apple&logoColor=white" height="18" alt="iOS" />
</p>

<p align="center">
  <img src="assets/icon-1024.png" width="120" alt="开发者收益平台" />
</p>

给**网易《我的世界》开发者**用的收益小工具：自动盯着你的作品收益，到账了用语音播给你听，还能顺手算算这个月能到手多少。

支持 **Windows / Android / iOS**，装好即用。

---

## 功能

- **到账语音播报**：每隔几分钟自动查一次新增收益，到账就播「叮！我的世界到账 600 钻石」。内置多套音色和「叮」音效，语速、音量可调。
- **只看你选的组件**：自动列出你的钻石组件，勾选要盯的即可（手游、联机大厅内购、端游都支持）。
- **收益行情折线图**：概览里一张股市风格的走势图，日 / 周 / 月切换；白线总销售额、黄线活跃人数，和昨日总额比涨跌（红涨绿跌），带十字光标提示。数据本地缓存，不会反复请求接口。
- **流水记录**：每次到账记一条，想复听点一下就行。
- **结算提醒**：官方每月 10 日前后开放上月结算，开启「结算监听」后会提醒你，并给一个直达结算页的按钮。
- **组件收益测算**：选组件、选月份，自动按平台结算口径算出到手金额，每一步扣减都列出来；历史月份用真实结算单折算，本月按官方数据估算。
- **看着舒服**：Minecraft 基岩版 OreUI 风格，浅色 / 暗黑双主题；Windows 可最小化到托盘常驻，手机端有前台保活。
- **登录方式**：账号密码 / 官方网页登录 / Cookie 任选，记住密码会加密存在本机。

## 下载

到 [Releases](https://github.com/lebedevski/MC-Income-Manager/releases) 下载：

- **Windows**：`mccash-windows-x64-setup.exe`（安装版）或 `mccash-windows-x64-portable.exe`（免安装）
- **Android**：`mccash-android-arm64-v8a.apk`（Android 7.0+）
- **iOS**：`mccash-ios-unsigned.ipa`（无签名，需 AltStore / SideStore / Sideloadly 等工具自签）

> Android 首次安装提示「未知来源」允许即可，后台播报建议关闭电池优化。

## 快速上手

1. 打开 App，用**账号密码**登录（推荐），或选「网页登录」/ 粘贴 Cookie。
2. 到「模组」页勾选要盯的组件（默认勾好所有钻石组件）。
3. 到「设置」页调统计间隔、播报单位、音色、语速、音量。
4. 回「概览」点波浪按钮开始监听。

第一次统计只建立基准，不会把今天早些时候的收益当成「刚到的」播一遍。

## 收益是怎么算的

到手 ≠ 流水 ÷ 100，平台会逐级扣：生态费 → 开发者分成 → 优惠津贴（激励）→ 个税 → 技术服务费 / 资源使用费。

程序按官方结算口径计算：历史月份直接用结算单里的官方数字按组件流水占比分摊；本月用官方月度总流水、分成比例 Rd 和已结算月份加权得到的生态费率来估算。具体口径都收在「收益」页的「计算口径说明」折叠里，不用记这些。

## 常见问题

**没有声音？** 看设置里音量是不是 0，点「试听」确认；手机上检查是否被静音策略限制。

**打开白屏 / 双击没反应？** 装一次 [WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/) 再试。

**提示登录失效？** 用「网页登录」在打开的窗口里正常登录一次（窗口会自动关闭；没关就点右上角「已完成登录」）。

**一直显示 0 钻石？** 确认勾选的是已上架、收费的组件；另外第一次统计只建基准。

**手机后台不统计？** 设置里打开「保活」，首次会请求通知权限，要允许；再到系统设置里关闭本应用的电池优化，尽量别从最近任务里划掉。

**结算没提醒？** 设置页把「结算监听」打开，官方开放结算后才会提醒，也可以点「立即检查」。

**杀毒软件报毒？** 没买商业证书容易被误判，用安装版或对照发布页的 SHA256。

## 数据与隐私

- 所有数据（登录状态、设置、流水）只存在你自己的设备上。
- 直连网易官方接口，不经过任何第三方服务器，没有埋点、统计、遥测。
- 记住的密码用系统自带加密保存在本机（换台设备解不开），退出登录会清除。

## 免责声明

- 本项目是第三方工具，与网易官方无关；请遵守《我的世界》开发者平台的相关条款。
- 「支付宝到账」音效仅供个人娱乐，请勿用于冒充官方通知或伪造收款凭证。

## 致谢

- 上游项目：[xiaobo121388/dingDiamond](https://github.com/xiaobo121388/dingDiamond)（MIT）
- 支付宝到账音效：[sayTheMoney/sayTheMoney-svelte](https://github.com/sayTheMoney/sayTheMoney-svelte)（MIT）
- 收益口径参考：[BitterLemonn/MCDevManager](https://github.com/BitterLemonn/MCDevManager)
- 界面：Minecraft 基岩版 OreUI 风格（游戏资源版权归 Mojang / Microsoft 所有，仅作界面展示）

## 许可

以 [MIT License](LICENSE) 开源。想自己改：`npm install && npm run dev` 本地调试；`npm run tauri:build` 出 Windows 安装包；`npx cap sync android && cd android && ./gradlew assembleDebug` 出 Android 包。iOS 需要 macOS，或直接用仓库自带的 GitHub Actions。
