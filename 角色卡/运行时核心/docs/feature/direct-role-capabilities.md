# 角色直接能力共享契约

产品升级、策划整单修正沿现有 `submit_version_change`，应用可返回整单直接结果；新主干与旧冻结 run 分开。当前 Model、五窄工具/schema与Service独立chief模式已实施；身份鉴真、存储和宿主业务接线由后继实施，尚未独立验收。

```mermaid
flowchart TD
  A[可信会话注入窄能力] --> B[模型仅给业务参数]
  B --> C[运行层核真实身份/依据/全部hash]
  C -->|失败| R[rejected或blocked]
  C -->|无变化| N[no-op不升版]
  C -->|完整目标与CAS成功| D[applied / 提交后故障待恢复]
  D --> E[role-direct物证与完整快照引用]
  E --> F[旧run继续同pin解引用全部冻结证据]
  F -->|缺损| X[阻塞，不回落live]
  F -->|显式策划择时| G[continue / 停稳后restart / stop]
  H[保留业务卡] --> I[客户真实决定或有界真实chief上下文]
  I --> J[提交前重核request/basis/revision并单次结算]
```

来源分别为 `customer-decision`、`role-direct`、`chief-delegated`，不能补假客户批准。纯结构检查不鉴真身份、不计算字节哈希，也不执行 I/O。完整快照带原字节 base64；冻结 run 的八项物证必须齐全并来自同快照。chief 的独立有界执行上下文只允许决定工具且无生产写权，实际限制由宿主强制，避免主回合忙等待同一 chief。

契约见 [api-spec](../../api-spec.md)。演变与验证见 [M1-R1](../change/2026-11-05_change_direct-role-capabilities.md)；P3.1、C0、调用者限制均在该记录追踪。

## 直交工单的独立验收

验收可以在同一内存会话里查冻结证据、逐项提交和交总结。会话只服务一次尝试。桌面通过治理入口负责发放编号、保存、重核和恢复。

```mermaid
flowchart TD
  A[打开验收 snapshot] --> B{绑定本次尝试}
  B -->|未绑定| U[空工具]
  B -->|身份不符| X[拒绝启动]
  B -->|有效| C[装配七个验收工具]
  C --> D{调用号与参数合法}
  D -->|否| E[退回修正]
  D -->|是| F[发出 request 事件]
  F --> G{宿主核对并应答}
  G -->|拒绝| E
  G -->|取消或过期| K[结束等待，忽略迟到答复]
  G -->|成功| H[适配器发送结果]
  H --> I{本轮原调用的结果确已送达}
  I -->|是| J[发出 delivered，宿主重核后激活引用]
  I -->|否| L[引用不可用，重取]
  E --> D
  L --> D
  J -->|继续查证或交项| D
  J -->|总结已收| M[结束，允许无正文]
```

例如调用 `verify_list({"id":"index","items":[]})` 获取索引。再以发放的文档编号和条目调用 `verify_read`。目录或搜索命中只能帮助定位。宿主在引用生效前要有实际送达确认。重启后由宿主重核已存进度，核心不保存会话正文或重放未决答复。

演变见 [2026-12-16 连续验收](../change/2026-12-16-verifier-session.md)。运行时核心已通过隔离替身验证。
