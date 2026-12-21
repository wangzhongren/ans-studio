# 验收读取与四单续验补充 · 软件候选

T3 · [补充 P1.1](../planning/2026-12-17-verifier-read.md) `5C3702C4A2D8` · [B1](../acceptance/2026-12-17-verifier-read-b1.md) `92C22AD383D8` · [节点与证据](2026-12-17-verifier-read-nodes.md)。以[原返工基线](2026-12-17-verifier-read-rework.md)的 79 份 `E423FB6B5FB6` 为起点，列本次运行与测试的工作树增量。人事与角色说明另记在节点交接。文件按正斜杠相对路径 Ordinal 升序，用大写 SHA-256、两个 ASCII 空格、路径、LF 逐行拼接的 UTF-8 字节取 SHA-256。

- 运行和测试共 16 份 6719DB1D00E7C7B150535362CE8F2F25C1AB844A4D2F8ED5D3151B10D1305F2D
- 运行 10 份 507606188E547592A7DAC0416BA351D9CC6F6EB212709E57ECF1047AA2D45FD6
- 测试 6 份 8C6BCAA8EC48790662FB34A08F0805C31D1DF3B56846774BC92BC94D8235C5E5

| 节点 | 文件 | SHA-256 |
| --- | --- | --- |
| F | [app/desktop/direct-delivery-explore-evidence-pages.ts](../../app/desktop/direct-delivery-explore-evidence-pages.ts) | 39CF086953EE5CF50A3B58CB717D3E244577DEFD140FCA38590116AC97DF50EE |
| F | [app/desktop/direct-delivery-joint-flow.json](../../app/desktop/direct-delivery-joint-flow.json) | 01FE837861810EE8F495268AB186852A5C97A64B81C0D9515E467F529DFFD673 |
| F | [app/desktop/direct-delivery-session-evidence.ts](../../app/desktop/direct-delivery-session-evidence.ts) | 270F70C6242B4DD67DCE8E7F6B2FCD8685907FBA965B76870E83ED4337D05971 |
| H | [app/desktop/direct-delivery-session-recovery.ts](../../app/desktop/direct-delivery-session-recovery.ts) | A6F2DA64A6294D1A31C7F9C562DB221E203B7B66B7325D51A794877AA4DE227C |
| H | [app/desktop/direct-delivery-session.json](../../app/desktop/direct-delivery-session.json) | A026CC317A9AE2B7483B2B4432A087B7F082AD4CF6C9D57734AE3892654643B3 |
| H | [app/desktop/direct-delivery-session.ts](../../app/desktop/direct-delivery-session.ts) | 61DC0C3EAB10FCDE01F603FCCFAB8EDBB96E992030EDDCEEA67D51AC59B3A92B |
| H | [app/desktop/direct-delivery.ts](../../app/desktop/direct-delivery.ts) | E140AB3F3F9EDC37D7D59B6F1B43D9F1CD533DE88AD4FDEF590860A6682EBC15 |
| V | [src/model/direct-delivery.ts](../../src/model/direct-delivery.ts) | 14026ABE5049B42D1B36CC9DC962A517D4857107311B0E52C3719F18F72CA2D2 |
| V | [src/service/direct-delivery/job-state.ts](../../src/service/direct-delivery/job-state.ts) | 4B3B145ABCD1509553D578F43B417C6CF7FF770FF5E3515E5FE8D5AD42C44450 |
| V | [src/service/direct-delivery/public.ts](../../src/service/direct-delivery/public.ts) | CA8389BEABD326A6A3A4EAEDDBA092005139EDCC107C81BBD1B0B40F844C1B9F |
| F | [test/桌面应用/acceptance-dispatch.test.ts](../../test/桌面应用/acceptance-dispatch.test.ts) | 9B00058BCEEB8725038D70D394388913E6EF190A16F36A5BB18086CA4C4E8C6E |
| V | [test/桌面应用/acceptance-evidence.test.ts](../../test/桌面应用/acceptance-evidence.test.ts) | 46DCC20901452994C95E6CF6C1711DBDDCD2AAE86216D02BA9CDCAE93C22F2B1 |
| H | [test/桌面应用/direct-delivery.test.ts](../../test/桌面应用/direct-delivery.test.ts) | BF85B3D680316C3114C47C3025786702D7911F7721066A44C1CD3DD53FEE9431 |
| Q | [test/测试/verifier-session-mcp.mjs](../../test/测试/verifier-session-mcp.mjs) | 20521C187090B0EC01092E35BE1EDA385D66D2C2BFB798B10BBD6F516CFFEADB |
| Q | [test/测试/verifier-session-replay.mjs](../../test/测试/verifier-session-replay.mjs) | D820573B4ADA664B30B7BCC882B263972B1064515D3888594BE3E41D55756667 |
| Q | [test/测试/verifier-session.test.ts](../../test/测试/verifier-session.test.ts) | 5B39ED9B2B4C4FB521311166B5227A7313D800918CAB53B390BF4C49CB056073 |

[本地 Windows 包](../../release-output/verifier-read-1217-win/win-unpacked/) 2.4.0，[完整清单](../../release-output/verifier-read-1217-check/W/candidate.json) `1955AA4BD80DF04C08F9E7F71326CB8C0F9D3DFF2C15E242D50FCA25442DBF8B`。[对照](../../release-output/verifier-read-1217-check/W/compare1.log)与在用版本 `28CC11D1A090` 只有上述 10 份运行文件差异。[冒烟后清单](../../release-output/verifier-read-1217-check/W/post-smoke.json)与完整清单字节一致。

[包内重放](../../release-output/verifier-read-1217-check/Q/q2-package1.txt) `16B7F3798FE1`。用封存四行的原身份核实两代指纹及 28 个成功页后，临时副本映射项目路径并重建副本绑定。A 入队重启，B 领取尚未首次保存重启，C 常规，D 并发只接一次。受控模型逐卡仅启动一次，模拟批准后分别核 19、5、14、19 项与隔离写回 8 份文件的回执。尚未在真实客户端签发本次决定。
