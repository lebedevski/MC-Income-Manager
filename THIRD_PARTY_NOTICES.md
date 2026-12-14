# 第三方资源与许可（Third-Party Notices）

本项目自身以 MIT License 开源（见 [LICENSE](LICENSE)）。以下第三方资源的版权归原作者所有。

## 1. 支付宝「到账」音效包

- **来源项目**：sayTheMoney / [sayTheMoney-svelte](https://github.com/sayTheMoney/sayTheMoney-svelte)（即刻到账 · 支付宝到账音效生成器）
- **使用范围**
  - 离线音节音频：`public/audio/alipay/diaoluo_da.mp3`
  - 金额分词算法与 `token → 音节` 映射：改写为 TypeScript，落在 `src/core/alipayTts.ts`
  - 单元测试用例矩阵：改写为 `src/core/__tests__/alipayTts.test.ts`
- **改动说明**：原库以 `crunker` 在运行时拼接并导出 blob 播放；本项目仅移植分词算法与素材，播放改由 Web Audio 采样级调度实现，未复制 `crunker` 代码。
- **许可**：MIT License，全文如下（沿用原项目 LICENSE.txt 原文）。

```
MIT License

Copyright (c) [year] [fullname]

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

> 免责声明：该音效为还原支付宝到账提示音的二创素材，**仅供个人娱乐**。请勿用于冒充支付宝官方到账通知、伪造收款 / 结算凭证、商业宣传，或任何可能让他人误以为是真实交易的场景；因不当使用产生的一切后果由使用者自行承担。

## 2. 收益折算算法（平台政策）

- **算法来源**：[BitterLemonn/MCDevManager](https://github.com/BitterLemonn/MCDevManager)（Kotlin）中的 `ProfitUtils` 等收益计算逻辑：生态费、分成系数、分成返还补贴、作品 / 流水激励、劳务报酬税与结算单反推生态费率。
- **本项目落地**：`src/core/profit.ts`（算法移植）与 `src/core/calc.ts` 中的 `convertDiamondsToRmb` / `estimateNetRate`（折算接入），经桥接侧 `qq-bridge/src/mcdev-profit.ts` 整理的 TypeScript 版本转写而来。
- **改动说明**：仅移植计算规则与档位常量，未复制原项目 UI / 构建产物；档位阈值按原项目公开口径写成常量，若平台政策调整需同步更新 `src/core/profit.ts` 顶部常量。
