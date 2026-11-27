# OLYMPUS INVARIANTS

Generated: 2026-11-27T08:14:23.032Z
Spec hash: df805272a97f09459d68e616f03fe62e65d2853e67e3d242a6216a20921cf68d

PASS 12 · FAIL 19 · SKIP 1 · WARN 3 · UNRESOLVED 0

| ID | Invariant | Durum | Kanıt |
|---|---|---|---|
| SPEC-LOCK | Spec-lock bütünlüğü | **PASS** | hash=df805272a97f0945… |
| FUNNEL-MONOTONIC | Huni monotonluğu (varlık düzeyi) | **PASS** | 12 varlık, 12 bundle; geçen sayıları monoton. |
| PIPELINE-REAL-DATA | Gerçek veri pipeline | **PASS** | 12 varlık, 12 bundle, 1 eligible, 1 curated; COMPLETED_WITH_OPPORTUNITIES. |
| DIRECTION-CONSISTENCY | Yön tutarlılığı | **PASS** | Tüm adaylarda stop doğru tarafta. |
| RISK-POSITIVE-STRUCTURAL | Risk pozitif / yapısal stop | **PASS** | Stop>0, 3 hedef var, T2>=%10, RR>=1.5. |
| DETERMINISM | Determinizm (aynı veri → aynı çıktı) | **PASS** | 1 aday imzası birebir aynı. |
| ZERO-OPPORTUNITY-EXPLAIN | 0-fırsat açıklanabilirliği | **PASS** | 0 eligible; 4 gerekçeli ret; histogram 1. |
| AST-INDEX-DISCIPLINE | Lokal/global indeks disiplini | **PASS** | 0 sliced-pivot kullanımı (legacy olabilir); kanonik hatta findCanonicalPivots kullanılmalı. |
| AST-FALLBACK-SCAN | Literal fallback / Math.random AST taraması | **FAIL** | 114 numeric fallback, 3 Math.random, 0 sliced-pivot şüphesi. Tüm bulgular: spec/ast-findings.json |
| AST-FB-1 | Literal numeric fallback | **FAIL** | item.targets.t2.percentage // 0 (server\agents\cluster-engine.ts:82) |
| AST-FB-2 | Literal numeric fallback | **FAIL** | op.targets?.t2?.rr ?? op.riskRewardRatio ?? 0 (server\agents\curator-engine.ts:112) |
| AST-FB-3 | Literal numeric fallback | **FAIL** | b.curatorScore // 0 (server\agents\curator-engine.ts:185) |
| AST-FB-4 | Literal numeric fallback | **FAIL** | a.curatorScore // 0 (server\agents\curator-engine.ts:185) |
| AST-FB-5 | Literal numeric fallback | **FAIL** | b.curatorScore // 0 (server\agents\curator-engine.ts:186) |
| AST-FB-6 | Literal numeric fallback | **FAIL** | a.curatorScore // 0 (server\agents\curator-engine.ts:186) |
| AST-FB-7 | Literal numeric fallback | **FAIL** | b.curatorScore // 0 (server\agents\curator-engine.ts:187) |
| AST-FB-8 | Literal numeric fallback | **FAIL** | a.curatorScore // 0 (server\agents\curator-engine.ts:187) |
| AST-FB-9 | Literal numeric fallback | **FAIL** | curated[i].curatorScore // 0 (server\agents\curator-engine.ts:237) |
| AST-FB-10 | Literal numeric fallback | **FAIL** | item.curatorScore // 0 (server\agents\curator-engine.ts:247) |
| AST-FB-11 | Literal numeric fallback | **FAIL** | item.targets?.t2?.rr // item.targets?.t1?.rr // (item as any).riskRewardRatio // 2.0 (server\agents\curator-engine.ts:251) |
| AST-FB-12 | Literal numeric fallback | **FAIL** | weakestMember.targets?.t2?.rr // weakestMember.targets?.t1?.rr // (weakestMember as any).riskRewardRatio // 2.0 (server\agents\curator-engine.ts:252) |
| AST-FB-13 | Literal numeric fallback | **FAIL** | b.curatorScore // 0 (server\agents\curator-engine.ts:319) |
| AST-FB-14 | Literal numeric fallback | **FAIL** | a.curatorScore // 0 (server\agents\curator-engine.ts:319) |
| AST-FB-15 | Literal numeric fallback | **FAIL** | s.overallScore // 0 (server\agents\curator-engine.ts:411) |
| AST-RND-1 | Math.random in product code | **WARN** | Deterministik çekirdek dışı olabilir; bağlam denetlenmeli. (server\agents\curator-engine.ts:427) |
| AST-FB-16 | Literal numeric fallback | **FAIL** | rsiArr[rsiArr.length - 1] // 50 (server\agents\market-regime-agent.ts:129) |
| AST-FB-17 | Literal numeric fallback | **FAIL** | b.curatorScore // b.overallScore // 0 (server\agents\portfolio-manager.ts:100) |
| AST-FB-18 | Literal numeric fallback | **FAIL** | a.curatorScore // a.overallScore // 0 (server\agents\portfolio-manager.ts:100) |
| AST-RND-2 | Math.random in product code | **WARN** | Deterministik çekirdek dışı olabilir; bağlam denetlenmeli. (server\backtest\canonical-backtest-engine.ts:422) |
| AST-RND-3 | Math.random in product code | **WARN** | Deterministik çekirdek dışı olabilir; bağlam denetlenmeli. (server\geometry\canonical-scan-pipeline.ts:184) |
| CALIBRATION-LIVE | Kalibrasyon canlılığı | **PASS** | resolved=1, brier=0.09, directional=100 |
| LEDGER-INTEGRITY | Ledger bütünlüğü | **PASS** | 1164 olay; 0 duplicate eventId. |
| DIST-ENDPOINT | Dist + endpoint smoke | **PASS** | health=ok; factoryStatus=true. |
| CHART-SIGNAL-EQUALITY | Grafik ↔ sinyal eşitliği | **PASS** | AAPL: BOS/sweep/FVG birebir aynı. |
| FUNNEL-FULL-UNIVERSE | Tam evren taraması | **SKIP** | Sandbox: tam evren makro/Binance TLS nedeniyle çalıştırılamadı; 12 likit ABD hissesiyle gerçek pipeline doğrulandı. Üretimde --full ile çalıştır. |

## FAIL / WARN Dosya-Satır

- server\agents\cluster-engine.ts:82 — Literal numeric fallback: item.targets.t2.percentage || 0
- server\agents\curator-engine.ts:112 — Literal numeric fallback: op.targets?.t2?.rr ?? op.riskRewardRatio ?? 0
- server\agents\curator-engine.ts:185 — Literal numeric fallback: b.curatorScore || 0
- server\agents\curator-engine.ts:185 — Literal numeric fallback: a.curatorScore || 0
- server\agents\curator-engine.ts:186 — Literal numeric fallback: b.curatorScore || 0
- server\agents\curator-engine.ts:186 — Literal numeric fallback: a.curatorScore || 0
- server\agents\curator-engine.ts:187 — Literal numeric fallback: b.curatorScore || 0
- server\agents\curator-engine.ts:187 — Literal numeric fallback: a.curatorScore || 0
- server\agents\curator-engine.ts:237 — Literal numeric fallback: curated[i].curatorScore || 0
- server\agents\curator-engine.ts:247 — Literal numeric fallback: item.curatorScore || 0
- server\agents\curator-engine.ts:251 — Literal numeric fallback: item.targets?.t2?.rr || item.targets?.t1?.rr || (item as any).riskRewardRatio || 2.0
- server\agents\curator-engine.ts:252 — Literal numeric fallback: weakestMember.targets?.t2?.rr || weakestMember.targets?.t1?.rr || (weakestMember as any).riskRewardRatio || 2.0
- server\agents\curator-engine.ts:319 — Literal numeric fallback: b.curatorScore || 0
- server\agents\curator-engine.ts:319 — Literal numeric fallback: a.curatorScore || 0
- server\agents\curator-engine.ts:411 — Literal numeric fallback: s.overallScore || 0
- server\agents\curator-engine.ts:427 — Math.random in product code: Deterministik çekirdek dışı olabilir; bağlam denetlenmeli.
- server\agents\market-regime-agent.ts:129 — Literal numeric fallback: rsiArr[rsiArr.length - 1] || 50
- server\agents\portfolio-manager.ts:100 — Literal numeric fallback: b.curatorScore || b.overallScore || 0
- server\agents\portfolio-manager.ts:100 — Literal numeric fallback: a.curatorScore || a.overallScore || 0
- server\backtest\canonical-backtest-engine.ts:422 — Math.random in product code: Deterministik çekirdek dışı olabilir; bağlam denetlenmeli.
- server\geometry\canonical-scan-pipeline.ts:184 — Math.random in product code: Deterministik çekirdek dışı olabilir; bağlam denetlenmeli.
