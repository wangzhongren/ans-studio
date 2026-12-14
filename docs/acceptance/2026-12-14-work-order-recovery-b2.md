# 工单修复与复验 B2

**W1–W4 在冻结候选上通过。** A 组原单副本从原验收作业恢复，未重做实施或模块测试。再次发生同类超时时，规划仅诊断一次。重启不会自动循环，客户可说明恢复条件后仅重试验收。三个独立测试项目均完成受控交付和集成。**原单未写回，不能据此认定原游戏已验收或交付。**

依据[客户确认](../communication/2026-12-14-work-order-recovery.md)、[规划](../planning/2026-12-14-work-order-recovery.md)、[调度](../scheduling/2026-12-14-work-order-recovery.md)及 [B1](2026-12-14-work-order-recovery-b1.md)（4eb8200402ae）。证据位于本机 `release-output/work-order-check/`，标识为 SHA-256 前 12 位，完整值见 `acc-confirm.json` 02d24cc584c6。

## 候选和隔离范围

- WO-A 桌面窗口 `wo-a-hashes.json` acd53662d721。主接线 37e4f74fc74b、恢复 a089c86f3f15、返工 377aeb457afc。WO-B 候选证据 `wo-b-sha256.txt` 2c3dd02ee228。变更 6bfec00e56e7、文件 ba57262ac377、产物 574c532319d1、核验 ebabd3b5eb89。与独立开测记录 `acc-frozen.json` a5939142a98e 比对，生产和测试哈希未变，仅接口说明更新至 a70298cc25af。
- 独立复核 `recovery1-hashes.json` 2772226a3122 中 50 项源码及构建产物，31 个直接入包文件逐一与 `studio-recovery1/win-unpacked/resources/app/` 比对一致。归档 `ANS-Studio-recovery-win-x64.zip` 7c62e8e31a6a 与原包 `local-smoke.json` e32a818287e7 一致，`local-verify.log` 63deaffe7f0f 记录 Windows x64 打包冒烟成功。
- Windows、Node 24.22.1。独立测试运行真实桌面直交服务、SQLite、候选快照、共享契约和文件写回。角色、规划、授权集合与模型响应受控模拟。原单只读取指定记录、基线及该单冻结快照和按摘要定位的 7 个文件，核实全部字节后复制到临时 profile。工作路径和身份改为隔离目录，共享契约由原测试材料重建并核对摘要。未请求真实模型、代点用户授权、改动原库或覆盖游戏。

## 逐项核对

下表 `acc-*` 为独立验收产出，`acc-frozen-*.log` 在表中省略前缀及扩展名。

| ID | 标准 | 所需证据 | 实际证据及哈希 | 候选与属主 | 观察结果 | 判断 |
| --- | --- | --- | --- | --- | --- | --- |
| W1 | 受控恢复一次，无效请求不重放 | 原单、开关、退避、重启、在途和接管 | `acc-clone-before.log` c478ec896659、`fresh` 27abfe0cde41、`manual` ad52f0a3aa08、`late` fd0eb2bec3f1、`inflight` fd0f33ee937a | WO-A 桌面窗口 | 旧版重启三唤醒仍无推荐。修复后只重试原验收，模拟新故障时间后实测等待 1243 毫秒。关闭代决策、待决中关闭、撤权、证据或候选变化、人工接管均无越权重派。迟到响应不覆盖当前状态。 | 通过 |
| W2 | 修订保留获准内容，重新判断完成及证据 | 原始失败、修订前后哈希、异常分支 | `acc-shared-before4.log` ca951ea25689、`acc-shared-frozen.log` aebd1812e6fa、`extra-inherit-damage` be9ea2d35e9d、`focused` d180f24bcb1a | WO-B 候选证据、WO-A 接线 | 原版修订时首个文件缺失。现有 3 个文件原样进入修订，受影响项另行验证。撤权、删除、属主冲突、摘要错配均有测试，损坏时原冻结清单保持且项目无写入。 | 通过 |
| W3 | 以完整候选判定，分开测试、可选导出及必需产物 | 7 文件、15 项、回执乱序及篡改 | `review` 7cb9f0288aa7、`extra-tamper` 7121ad155e07、`focused` d180f24bcb1a | WO-B 候选证据、WO-A 接线 | 原单进入验收的完整清单与 7 个冻结文件逐项相等，15 条均有关联证据。受控验收明确回报缺证，保留 15 行待处理。旧脚本和 3 文件导出不覆盖新回执；缺少必需包、无有效执行证据或验收后替换文件均未放行。 | 通过 |
| W4 | 同因第二次停止原动作，诊断后保留人工恢复 | 排序、范围、复发、诊断和恢复 | `acc-scope-first.log` 16331604bb91、`scope` 043f7c8f128f、`recur` 37544dc9ba7a、`extra-recur` 5e99b593c3a4、`diag-off` a7064cd02f9a、`diag-fail` edfdd1b9eeeb | WO-A 桌面窗口 | 初版曾把完全不相交的修复路径合计两次。现换序和换措辞仍计同因，内容改变或路径不相交单计。新旧卡均只委托一次重试和一次诊断，关闭代决策或诊断失败不循环。人工重试须填说明，空白及过期操作均被拒绝。 | 通过 |

## 原单与三项目

1. `acc-read.py` 以 SQLite URI `mode=ro` 及仅查询模式按 `json_extract(data,'$.id')` 精确读取 `direct-a7832142-feee-4c35-8de8-aa1b46f94475`。唯一行修订号 485，原始数据 43ae9c5895aa，候选 682a64408087。44 个作业中末个验收已发送无响应，记录 3 次首字节超时，只有一次业务失败。原始 4 文件加紧凑版 3 文件。过往两条命令各导出 `compact.css`、`compact.test.js`、`play.html`，只检查其历史记录。没有借用旧命令为新候选背书。
2. 原单隔离副本经手动恢复后仍为原作业 `6688809b-ae0f-4003-8a1f-a9105829019a` 第 3 次尝试，44 个作业不增。测试验收对实际游戏不作通过判断。另建的全新卡超时后隔 1043 毫秒重试，实施仅一次。客户说明模型恢复后，同一验收作业第 3 次尝试回到交付待批。
3. 三个空目录在同一测试客户端范围内分别绑定 v1。错误摘要、撤去发布方授权均被拒绝。B 与 C 在独立项目交付 `double.mjs` 7cd7dbb55b99 和 `fmt.mjs` bc22b2bdd2c4。重启后 A 读取两份实物并集成，发布 v2 后原工单仍锁定 v1。A 的修订只改变 `run.mjs`，两份依赖哈希不变。实际加载 A 的交付模块，输入 0、19、−5，得到 `qty=0`、`qty=38`、`qty=-10`。此处使用应用任务入口和受控决策，未替用户批准真实项目。

## 复现与回归

从仓库根目录执行。原单脚本仅适用于获准的本机原记录，管道内容只交给隔离脚本。临时角色快照需要 Windows 硬链接权限，沙箱首次试跑报 EPERM 后在独立临时目录复跑成功。

```powershell
$p = 'release-output/work-order-check'
$source = python "$p/acc-read.py" --pipe
foreach ($case in 'off','recur','review','toggle','revoke','changed','manual','late','fresh','inflight','stale','revoked','basis','diag-off','diag-fail') {
  $source | node "$p/acc-cases.mjs" $case
}
node "$p/acc-shared.mjs"
foreach ($case in 'recur','tamper','inherit-damage') { node "$p/acc-extra.mjs" $case }
node "$p/acc-scope.mjs"
node --test --test-concurrency=1 --test-name-pattern="WO-B|work order recovery" test/桌面应用/interface.test.ts test/桌面应用/acceptance-evidence.test.ts
```

原单 15 个分支、三项目集成、3 个附加分支、范围复测及专项 22/22 通过。主线类型检查成功，`final-suite.log` 653f7d577700 通过 156 项、跳过 2 项。属主 `wo-a-combined.log` f5419d7073ed 通过 193 项、跳过 2 项，`wo-b-regression.log` 7e9bfd40d5ee 通过 61 项。各批次有重叠，不累加。早期继承脚本重验失败已在冻结版专项通过。

全局国际化守卫仍有两项既有失败。对照 `before-guard.log` 6342e8890480 与 `final-guard.log` 8e43fb75b189，硬编码仍为原 4 处，`direct-delivery.ts` 协议字面量仍为 77 项对 76 项，实际指纹 c9406c333527 未变。
