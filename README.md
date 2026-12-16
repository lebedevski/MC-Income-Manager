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
  <img src="https://img.shields.io/badge/Tauri-2.13-FFC131?style=for-the-badge&logo=tauri&logoColor=black" height="16" alt="Tauri 2" />
  <img src="https://img.shields.io/badge/React-19.1-61DAFB?style=for-the-badge&logo=react&logoColor=black" height="16" alt="React 19" />
  <img src="https://img.shields.io/badge/Vite-6.3-646CFF?style=for-the-badge&logo=vite&logoColor=white" height="16" alt="Vite 6" />
  <img src="https://img.shields.io/badge/TypeScript-5.8-3178C6?style=for-the-badge&logo=typescript&logoColor=white" height="16" alt="TypeScript 5" />
  <img src="https://img.shields.io/badge/Capacitor-7.6-119EFF?style=for-the-badge&logo=capacitor&logoColor=white" height="16" alt="Capacitor 7" />
</p>

给**网易《我的世界》开发者**用的收益小工具：自动盯着你的作品收益，到账了用真人语音播给你听，还能顺手算算这个月能拿多少钱。

支持 **Windows / Android / iOS** 三端，装好即用，不需要懂技术。

<p align="center">
  <img src="assets/icon-1024.png" width="120" alt="开发者收益平台" />
</p>

---

## 它能帮你做什么

- **收益到账，语音播报**
  每隔几分钟自动统计一次新增收益，到账就播：`叮！我的世界到账 600 钻石`。
  内置 4 套音色（晓晓 / 晓伊 / 云希 / 支付宝到账），可调语速、音量；开场「叮」可选晶莹收款叮 / 金币清音 / 实体铜铃 / 支付宝叮。

- **只看你想看的那几个作品**
  自动列出你名下已上架的收费作品，勾选要盯的即可；手游、联机大厅内购、端游都支持。

- **每一笔都留痕**
  每次到账记一条流水（时间、各作品增量、播报内容），想复听点一下就行。

- **结算开放提醒**
  官方每月 10 日开放上月结算（遇周末 / 节假日顺延）。打开「结算监听」后，可以结算时会提醒你，并提供直达结算页的按钮，不用天天自己去看。

- **生态费率按真实数据逆推**
  平台政策写的生态费是 30%，但真实扣的不一定一样。程序会拿 2026-01 起的历史结算单逐月反推真实生态费率（按流水加权），之后的估算都按这个费率算；没有历史记录时退回 30%。

- **组件收益，选月份直接算**
  选一个组件、选一个月份就行，流水会自动从平台拉：
  - 选**本月**（还没正式结算）→ 按平台政策逐级估算能到手多少
  - 选**历史月份** → 直接用当月真实结算单折算，并告诉你和估算差了多少

  每一步折算都会列出来（面额 → 生态费 → 分成 → 补贴 → 激励 → 税 → 到手），数字不对可以点「调整数值」手改。

- **登录方式随便挑**
  账号密码、官方网页登录、Cookie 三种任选；勾了「记住密码」也只是**加密存在你自己电脑/手机上**。

- **看着舒服**
  界面按 Minecraft 基岩版 OreUI 风格重做（直角、草绿主色、双层描边、方块开关），浅色 / 暗黑双主题；苦力怕图标，Windows 有托盘常驻，手机端有前台保活（锁屏也能继续统计）。

## 下载与安装

到 [Releases](https://github.com/lebedevski/MC-Income-Manager/releases) 下载对应平台的文件：

| 平台 | 文件 | 说明 |
| --- | --- | --- |
| Windows | `mccash-windows-x64-portable.exe` | 免安装，双击即用（需系统自带 WebView2，Win11 自带） |
| Windows | `mccash-windows-x64-setup.exe` | 安装版，带开始菜单 / 桌面快捷方式 |
| Android | `mccash-android-arm64-v8a.apk` | 直装，Android 6.0+ |
| iOS | `mccash-ios-unsigned.ipa` | 无签名包，需自签安装（见下） |

几点提醒：

- **Windows 版会请求管理员权限**（会弹 UAC），因为程序要往自己的目录写缓存和日志；点「是」即可。
- Android 首次安装可能提示「未知来源」，允许安装就行；后台播报建议在系统设置里给它**关闭电池优化**。
- iOS 的 ipa 没有签名，需要 **AltStore / SideStore / Sideloadly / TrollStore** 之类的工具自签，或者用 Xcode 装一次。

## 快速上手

1. 打开 App，用**账号密码**登录（推荐），或选「网页登录」/ 粘贴 Cookie。
2. 到「作品」页勾选要盯的作品（默认已帮你勾好所有收费作品）。
3. 到「设置」页调一下：统计间隔、播报单位（钻石 / 元）、音色、语速、音量。
4. 回到「概览」页，点中间那个波浪按钮 —— 开始监听，之后到点自动播报。

> 第一次统计只是**建立基准**，不会把今天早些时候已经赚到的钱当成「刚到的」播一遍。

## 为什么「到手」不等于「流水 ÷ 100」

平台结算是逐级扣减的：

| 环节 | 比例 |
| --- | --- |
| 生态费 | 默认 30%；有 2026-01 起的结算单时按历史数据逆推真实费率 |
| 分成系数 | 50% / 52.5% / 55%（按单作品月流水） |
| 返还补贴 | 50% / 30% / 20% / 10% / 0%（按全站月流水） |
| 激励 | 作品级 100~5000 元，另外全站流水还有 200 / 1000 元档 |
| 劳务报酬税 | 800 元以下免征，800~4000 部分按 20%，4000 以上按 16% |

所以「收益」页会同时给你**政策估算**和**真实结算折算**两条线，心里有数。
## 常见问题

**没有声音？**
先确认设置里音量没拉到 0，然后点「立即试听当前播报效果」。Windows 上如果开着「通讯时自动降低音量」可能被压低；手机上请确认没被系统静音策略限制。

**双击没反应 / 打开是白屏？**
装一次 [WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/)，并且用「以管理员身份运行」再试一次。

**提示登录状态失效？**
账号密码登录遇到「登录保护 / 需要短信验证」时，会要求你去网页登录一次；点「网页登录」完成验证即可，之后一般能直接用账号密码。

**一直显示 0 钻石？**
确认勾选的是**已上架、收费**的作品，免费作品不产生钻石收益；另外第一次统计只建基准。

**结算没提醒我？**
设置页里把「结算监听」打开；官方开放结算后（每月 10 日前后）它才会开始提醒，也可以点「立即检查」手动看。

**手机后台一会儿就不统计了？**
先在设置里确认「保活」是开着的；首次开启会请求**通知权限**，一定要允许（保活靠一条常驻通知，不允许通知很多系统会把后台服务清掉）。再去系统设置里给本应用**关闭电池优化 / 允许后台运行**。尽量不要从最近任务里划掉它。

**网页登录提示登录态失效？**
如果 App 里还留着上一次的旧登录状态，直接点「网页登录」会走一遍新的登录；**进入后请在页面上正常登录一次**，窗口会自动关闭（万一没有自动关，点右上角「已完成登录」）。

**杀毒软件报毒？**
便携版 exe 没有购买商业证书，容易被误判。用安装版，或者对照发布页的 SHA256 校验值。

## 数据与隐私

- 所有数据（登录状态、设置、流水）都只存在**你自己的设备**上。
- 程序直连网易官方接口，**不经过任何第三方服务器**，也没有统计、埋点、遥测。
- 勾选「记住密码」时，密码会用系统自带的加密机制保存在本机（换台电脑就解不开），退出登录会清除。

## 免责声明

- 本项目是第三方工具，与网易官方无关，也不代表官方立场；请遵守《我的世界》开发者平台的相关条款。
- 内置的「支付宝到账」音效仅供**个人娱乐**，请勿用于冒充官方通知、伪造收款凭证等其它用途，因不当使用产生的后果由使用者自行承担。

## 致谢

- 上游项目：[xiaobo121388/dingDiamond](https://github.com/xiaobo121388/dingDiamond)（MIT）
- 支付宝到账音效：[sayTheMoney/sayTheMoney-svelte](https://github.com/sayTheMoney/sayTheMoney-svelte)（MIT）
- 收益折算口径参考：[BitterLemonn/MCDevManager](https://github.com/BitterLemonn/MCDevManager)
- 界面：Minecraft 基岩版 OreUI 风格；登录动画取自游戏资源包（版权归 Mojang / Microsoft 所有，仅作界面展示）

## 许可与二次开发

本项目基于 [MIT License](LICENSE) 开源。

想自己编译或改着玩：`npm install && npm run dev` 可本地调试；`npm run tauri:build` 出 Windows 安装包，`npx cap sync android && cd android && ./gradlew assembleDebug` 出 Android 包，iOS 需要 macOS 或直接用仓库自带的 GitHub Actions 出三端安装包。
