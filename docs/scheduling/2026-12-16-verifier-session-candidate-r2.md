# 连续会话与原单续验 · 包内复演后的组合候选文件清单

2026-12-16 · [任务交接](2026-12-16-verifier-session-nodes.md) · [P1.1](../planning/2026-12-16-verifier-session.md) · [B1](../acceptance/2026-12-16-verifier-session-b1.md) · T3。基于 e20aa9dc 及本地先前改动。下列文件均按工作树实际字节摘要，包含本轮实现、测试、属主说明和八份人事材料。不同于 Git 相对 HEAD 的已修改集合。

按相对路径 Ordinal 升序，对大写 SHA-256、两个 ASCII 空格、正斜杠相对路径、LF 逐行拼接的 UTF-8 字节取 SHA-256。运行文件只含表中 app/ 和 src/，测试只含 test/。

- 全部 79 份，588E95F52F68B81CDC8DD8E6AD75C4D427EC94AE98F9959ABB3DD284AD90C198
- 运行 33 份，6858FB0A8E7F299689469AB01706F9B22A14944E194A6D6DB79FD95F550BC5A5
- 测试 13 份，E4C02F196128E43F38C163F274F4605F856C5746C265ABB18235D3D6229CAA6C

| 节点 | 文件 | SHA-256 |
| --- | --- | --- |
| F | [app/desktop/direct-delivery-explore-evidence-pages.ts](../../app/desktop/direct-delivery-explore-evidence-pages.ts) | 135A8081ACBB4B579CC85C8405261B425840B2DEAD3180FF6D72E4CB16464993 |
| F | [app/desktop/direct-delivery-explore-evidence.ts](../../app/desktop/direct-delivery-explore-evidence.ts) | E2B030A8AE859D6A45A5F3E7F7C414A76448312D5FD3790B1F29606BB294DA76 |
| F | [app/desktop/direct-delivery-joint-flow.json](../../app/desktop/direct-delivery-joint-flow.json) | D20C46C3A63468B918F05F8D5F06A5946A3763A0BF14128BB607990C3E15A46E |
| F | [app/desktop/direct-delivery-joint-source.ts](../../app/desktop/direct-delivery-joint-source.ts) | 5A33EFE1F8FF166F37C70309ADD722A6F1E3B9CC6F8DD2C315EA92C895C13698 |
| H | [app/desktop/direct-delivery-mcp.ts](../../app/desktop/direct-delivery-mcp.ts) | B3506845E27FB908B765CEADE0A47865F885F4569CA665D525A1D7752189C09B |
| H | [app/desktop/direct-delivery-recovery.ts](../../app/desktop/direct-delivery-recovery.ts) | 0B5CE83B9F0AA823ADE61ADE1F111BFC9071A1B22ECF36441C126CD46EDB5E53 |
| H | [app/desktop/direct-delivery-repair.ts](../../app/desktop/direct-delivery-repair.ts) | 918DCF60FA510027205F08148C75B0923FF250B815E6D1E796B125D803C895B9 |
| H | [app/desktop/direct-delivery-roles.ts](../../app/desktop/direct-delivery-roles.ts) | 6C37C724C3C901A606AE27867DE6C13290B106122A1600AC5492CA50780FC374 |
| F | [app/desktop/direct-delivery-session-evidence.ts](../../app/desktop/direct-delivery-session-evidence.ts) | 28D4FF068BAF4CA73D2616C5AB8D7D15AA0C50BA040FE2FBCD61107CF32FEEE6 |
| F | [app/desktop/direct-delivery-session-receipts.ts](../../app/desktop/direct-delivery-session-receipts.ts) | 2ED2873BD9B06AA80DB96AC57A7C30F9EFD55BF36692B880329CBEB931897E98 |
| H | [app/desktop/direct-delivery-session-recovery.ts](../../app/desktop/direct-delivery-session-recovery.ts) | D47B171A847BC1EC80912452CF91984C65A3B234E7D15C7ACD825D5A8E7EE5FB |
| H | [app/desktop/direct-delivery-session.json](../../app/desktop/direct-delivery-session.json) | F0D2FE4FED4C9A31BDF9145148090BA305C3C1F441FF5D23202C1C5385AC4AC7 |
| H | [app/desktop/direct-delivery-session.ts](../../app/desktop/direct-delivery-session.ts) | B81D763AA40DF7AC5C67F54CDB99B9F18FCFB7B96301766D250D12D1642BFAA7 |
| F | [app/desktop/direct-delivery-verification.ts](../../app/desktop/direct-delivery-verification.ts) | D4409EB024F2D8E49ECEB81185543A99099F7A21E7132D271AAE92DD7598F618 |
| H | [app/desktop/direct-delivery.ts](../../app/desktop/direct-delivery.ts) | 1B8D122A7B620650F9224C75D2BA6D1F56D0D955BD15A5A7891ECDA33C7A6176 |
| A2 | [src/common/codex-adapter/chat-transport.ts](../../src/common/codex-adapter/chat-transport.ts) | 62F087AA93A2660E2FDE8D1B855E8D8FA66AB62248131EBE3A357E6EE0944780 |
| A1 | [src/common/pi-adapter/real-adapter.ts](../../src/common/pi-adapter/real-adapter.ts) | 654B549C65F97321D37A89F2E0AF527FF1FD0D08C0557861B2091092B46062C2 |
| R | [src/common/runtime-core/tool-display.ts](../../src/common/runtime-core/tool-display.ts) | F15EFE400E340D749E3B6B272C8521AD6D83D636E94B71B33ACF8DE7A3B7796D |
| R | [src/common/runtime-core/verifier-session.ts](../../src/common/runtime-core/verifier-session.ts) | A5300E63A24C3AB8EF99965664B517B2B1B42304FA238D3EC99F94AE978E485D |
| P | [src/common/编排/direct-test-discovery.ts](../../src/common/编排/direct-test-discovery.ts) | F537A1C9E651B8765E215E4A65E5BE4F195022EA836C5B887689F6081A4A53CB |
| P | [src/common/编排/shell-approval-context.ts](../../src/common/编排/shell-approval-context.ts) | CD9AC33C1A37D6C95C648D5ABBA749A6796830D891C73B707649693A8263703F |
| V | [src/model/direct-delivery.ts](../../src/model/direct-delivery.ts) | AF381F01E2AC07B563BF33B9835953848EF683A376018F116B5793A45AE7948D |
| R | [src/model/runtime.ts](../../src/model/runtime.ts) | D0CC454F22579FDDB0586FC591F70B006BEBB3A435388BDE459372DC864E1986 |
| P | [src/pipeline/orchestration/direct-delivery.ts](../../src/pipeline/orchestration/direct-delivery.ts) | 37FBB083F630A943A6AF9994BCAFFC799AB9BB70F72C236F1DB41B9C3061115A |
| P | [src/pipeline/orchestration/run-role.ts](../../src/pipeline/orchestration/run-role.ts) | 571E52F808CF75EE38E6661C526C7FA4D23B322D597AF78938E70BCCDE6783E3 |
| A3 | [src/provider/claude/session.ts](../../src/provider/claude/session.ts) | 11A2E140AD57BDE5A18C32C6745A9CBD1FD252CABEAE8E85065F6AD200FFDA8E |
| A2 | [src/provider/codex/session.ts](../../src/provider/codex/session.ts) | A323722AC44F8FA412A63B1D8D981085B279BF7F8C87F599E189B95B58FD0B9C |
| R | [src/provider/runtime/schema.ts](../../src/provider/runtime/schema.ts) | 14717B8FA2365A1CDEA1BEBDE4782754A9FB80AC3A5264D2DCE1DC50C65B4712 |
| R | [src/provider/runtime/tools.ts](../../src/provider/runtime/tools.ts) | 444DB0B4698EBEE92E7B72578DAC6B499FF402584040F64A9811F2AEAE2BFF42 |
| V | [src/service/direct-delivery/job-state.ts](../../src/service/direct-delivery/job-state.ts) | CDC6679B7C10C88EB1244F6FB2CE9403A6BDA8A55CBB6828E9BB7A50D9637093 |
| V | [src/service/direct-delivery/public.ts](../../src/service/direct-delivery/public.ts) | E809485FCA443FD21BA521AFB5A4092EC38836696B56BBAC042A33460CCCBA62 |
| V | [src/service/direct-delivery/reports.ts](../../src/service/direct-delivery/reports.ts) | 0AD50FD4061ABBD5AD74E772C375AB6D42CA615D087C3F2FDE5525434734EA85 |
| R | [src/service/runtime/session.ts](../../src/service/runtime/session.ts) | F619D5C067CC90915A85288EABC6B97FBCF1B343EF18F07C1F3B50F616D0EB89 |
| A3 | [test/claude-adapter/verifier-session.test.ts](../../test/claude-adapter/verifier-session.test.ts) | 48073F339B5228653B029F8DDD5098F131B96B2EE328F2893396DC2EA33028C5 |
| A2 | [test/codex-adapter/verifier-session.test.ts](../../test/codex-adapter/verifier-session.test.ts) | E903C3A4E55F7A9F84C81ED8915376EF4EDE66D8E0981E81C3111E5A8AEDAB25 |
| A1 | [test/pi-adapter/verifier-session.test.ts](../../test/pi-adapter/verifier-session.test.ts) | BB45C373249FE570D5080F8A665F2E97818159CCA56D42988976EFF15CD01959 |
| R | [test/runtime-core/verifier-session.test.ts](../../test/runtime-core/verifier-session.test.ts) | FA68210DD46E214A60604304AD734580AC53ABD73681B07850B2A37260CEE769 |
| F | [test/桌面应用/acceptance-dispatch.test.ts](../../test/桌面应用/acceptance-dispatch.test.ts) | 6201E1AF866A99DD92FDFD6CCCAF502FE9896BAC24D2291C3B863B16E482025F |
| V | [test/桌面应用/acceptance-evidence.test.ts](../../test/桌面应用/acceptance-evidence.test.ts) | 0AAAC05D20174618E3C40F1D05B88E1D7B6DDA03511D02EE0DC3B73B09E63E28 |
| H | [test/桌面应用/direct-delivery.test.ts](../../test/桌面应用/direct-delivery.test.ts) | 460E9429D472BB2C6D0ED74C2B4BEEC0BD5AFEA3B7E8114744AC3C9328C4ACB8 |
| H | [test/桌面应用/interface.test.ts](../../test/桌面应用/interface.test.ts) | 75C84BECB1DC2DBB464D29382E752DF818F730C37C7BBC51C3D8C212194D4F59 |
| H | [test/桌面应用/pending-card-restart.test.ts](../../test/桌面应用/pending-card-restart.test.ts) | AEF011BF8048631A633D7B778F07F08DC26AB1A7A39E2ED07CCC011DA6DD285F |
| Q | [test/测试/verifier-session-mcp.mjs](../../test/测试/verifier-session-mcp.mjs) | 0DCF354BF81BAB8066971D151A82688104F20C485585B8276DAFDC7C21188F67 |
| Q | [test/测试/verifier-session-replay.mjs](../../test/测试/verifier-session-replay.mjs) | 16D71FD54EDACD268617BF18BB01734D7516E671C6B5CAA9B22401EF57C72E63 |
| Q | [test/测试/verifier-session.test.ts](../../test/测试/verifier-session.test.ts) | 8880B0EA1FB6816D53118B853DC434D24DD5435380E310B6B449AE139026B0C9 |
| P | [test/编排/verifier-session.test.ts](../../test/编排/verifier-session.test.ts) | D08F91CBB0581E364D4301886FE4798BA0630388DABB804419CEBF29BEFD42CC |
| A3 | [角色卡/Claude适配器/api-spec.md](../../角色卡/Claude适配器/api-spec.md) | 33520A0ACFE7DE5F610AB7E4C81E13B3EF36B1C7A98008D284DBCB3304BC5DA8 |
| A3 | [角色卡/Claude适配器/docs/change/2026-12-16-verifier-session.md](../../角色卡/Claude适配器/docs/change/2026-12-16-verifier-session.md) | 097931704AD87B7219998CDC117DB49C169147DC2ECF9AD1066054A1E5A1D1A9 |
| A3 | [角色卡/Claude适配器/feature-map.md](../../角色卡/Claude适配器/feature-map.md) | 894EC8922EA530ED978B56D87AEADCFE4147475BD84461F8679B666ABF868899 |
| A3 | [角色卡/Claude适配器/memo.md](../../角色卡/Claude适配器/memo.md) | DAA32C201BC552D61A9DCFDCA694BD1D3BCB7BF918799068B5916454925AD34F |
| A2 | [角色卡/Codex适配器/api-spec.md](../../角色卡/Codex适配器/api-spec.md) | 5EFD5025EA23DEA9530DF67A897642185AB59E74812E8E873B2CFF1CA685D2C1 |
| A2 | [角色卡/Codex适配器/docs/change/2026-12-16-verifier-session.md](../../角色卡/Codex适配器/docs/change/2026-12-16-verifier-session.md) | CA8197F5EB85415C3A8304158E3A7260ECD35FDD149C95728C6A4301A162A17C |
| A2 | [角色卡/Codex适配器/docs/feature/direct-role-capabilities.md](../../角色卡/Codex适配器/docs/feature/direct-role-capabilities.md) | DC8305EA4414EEF9AB1D86DB8939C8BBE0EB076CB1E5AB42253D96E26EAD65D7 |
| A2 | [角色卡/Codex适配器/feature-map.md](../../角色卡/Codex适配器/feature-map.md) | 8A7A011D3F76D2DAB3019DA7B2037D3675BC4A48DD986041755B11C23EC1C2DD |
| A2 | [角色卡/Codex适配器/memo.md](../../角色卡/Codex适配器/memo.md) | 62CE83CFAB89EDB8BB7085E3871A20FC70A1A4EED074BB08C15BA72A50136133 |
| A1 | [角色卡/Pi适配器/api-spec.md](../../角色卡/Pi适配器/api-spec.md) | 7C3191FDBFFA9B374EA94057C86FF979A9787BCFE455B35F6A6E03766ECA1DB2 |
| A1 | [角色卡/Pi适配器/docs/change/2026-12-16-verifier-session.md](../../角色卡/Pi适配器/docs/change/2026-12-16-verifier-session.md) | 9385EA12C5C6E9AB8B072E833FA75A94254D115559EB57E17BEBA73237FB10F6 |
| H | [角色卡/桌面窗口/api-spec.md](../../角色卡/桌面窗口/api-spec.md) | BA7C04253CD14C7EF4120647E7219DC5CD8FD1B5608067A90B51919B6CEE5335 |
| 人事 | [角色卡/桌面窗口/boundary.md](../../角色卡/桌面窗口/boundary.md) | D10DF0444719C0A1DB1B57B8D17465CB2EE28A13C8060304DA387CA38102161B |
| 人事 | [角色卡/桌面窗口/boundary.yaml](../../角色卡/桌面窗口/boundary.yaml) | 5D3740CB78F35062B475C3CBD1A9A3E2CD82378B9BAFC2414A660574635213DE |
| 人事 | [角色卡/桌面窗口/changelog.md](../../角色卡/桌面窗口/changelog.md) | 2A6B860C6EE859F3D230E730FCC008B03E7A746A7972A1B00CCBD07D775C5DCA |
| H | [角色卡/桌面窗口/docs/change/2026-12-16-verifier-session.md](../../角色卡/桌面窗口/docs/change/2026-12-16-verifier-session.md) | 6382E060A7932826F115B97DBB8CE713F4D15596A067644DAD9B07D7FA5180F6 |
| H | [角色卡/桌面窗口/docs/feature/direct-role-capabilities.md](../../角色卡/桌面窗口/docs/feature/direct-role-capabilities.md) | 9E5E620BF03C4C0EA00C42B88E50B5ECF63913E3EAECB94EE79368339009ECBE |
| H | [角色卡/桌面窗口/feature-map.md](../../角色卡/桌面窗口/feature-map.md) | 5A7F3865D4AB27EDE82880094F47E5E074924DB46D61BE3A31823BBC89CBB9C6 |
| H | [角色卡/桌面窗口/memo.md](../../角色卡/桌面窗口/memo.md) | 7C90AF4254C8038165B7810C84115A2A3CA97706D4B43A03DC87AE13CF4F3263 |
| 人事 | [角色卡/桌面窗口/role-card.md](../../角色卡/桌面窗口/role-card.md) | 340E138EAC2BD6A24FF651C8D461EADB7844CC64BB1E4F5863512B9C7B6DDB63 |
| Q | [角色卡/测试/docs/change/2026-12-16-verifier-session.md](../../角色卡/测试/docs/change/2026-12-16-verifier-session.md) | 64160FB7115704F4F7986F7E65A82630590142BB93DD8BC5DD5F5A1494EE66B0 |
| 人事 | [角色卡/编排/boundary.md](../../角色卡/编排/boundary.md) | 0FBB81D12FCED5D4A667CF6B7A8980345242A9B964B7BF3BC3A91D125337847B |
| 人事 | [角色卡/编排/boundary.yaml](../../角色卡/编排/boundary.yaml) | 952E6314A1C065ACED32A6DCB2711C00F602EB0DCB9620C1E438A504AE9C2B8E |
| 人事 | [角色卡/编排/changelog.md](../../角色卡/编排/changelog.md) | 8690B1C83B5124EB62EC36D5C80BA5327218F2F7529DC5A555ED1FD69AF04CCB |
| P | [角色卡/编排/docs/change/2026-12-16-verifier-session.md](../../角色卡/编排/docs/change/2026-12-16-verifier-session.md) | 4A500EBCCB48E9FD947C6DE0621F52415FD880D414C017363BFCE7395AABED4A |
| P | [角色卡/编排/docs/feature/direct-role-capabilities.md](../../角色卡/编排/docs/feature/direct-role-capabilities.md) | C3471C477519CD2BE24C1DC7BB86C1A6B9A589AA5B0A95C3CA718A03B3781476 |
| P | [角色卡/编排/feature-map.md](../../角色卡/编排/feature-map.md) | 9211FD12E17D526D270E2FD03D653D2BBE72605273A43A5AAF5FECD728679C2A |
| 人事 | [角色卡/编排/role-card.md](../../角色卡/编排/role-card.md) | E3B9909D0963A4E4020FB6FE929CB43CAE31496303B3DDBB3244F7044C8517E9 |
| R | [角色卡/运行时核心/api-spec.md](../../角色卡/运行时核心/api-spec.md) | 6D57CA78B13BC9D058E680098ED0647D9D418567D1EA71D64D9CBCBAD13E1B2E |
| R | [角色卡/运行时核心/docs/change/2026-12-16-verifier-session.md](../../角色卡/运行时核心/docs/change/2026-12-16-verifier-session.md) | 83E48730F76E1A17EEE71282478D27994B82AA05C1E9D7C97BAFF955DB050754 |
| R | [角色卡/运行时核心/docs/feature/direct-role-capabilities.md](../../角色卡/运行时核心/docs/feature/direct-role-capabilities.md) | 89838955AAC9DE865E1FF3345F21BE0CF2342F5FA6DBF7809801F0188A8C77D3 |
| R | [角色卡/运行时核心/feature-map.md](../../角色卡/运行时核心/feature-map.md) | 1130F52BF933C10A6E364948F328441950459982EC88CFAFBFE26EE3897097DC |
| R | [角色卡/运行时核心/memo.md](../../角色卡/运行时核心/memo.md) | AA6F152BD2DBAF841C2CEBBFDBCD0BF13446C31AFF1492640873ABC6D4513212 |
