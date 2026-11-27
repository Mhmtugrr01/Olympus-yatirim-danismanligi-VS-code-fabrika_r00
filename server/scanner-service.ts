import { Response } from 'express';
import { ASSET_UNIVERSE, getAssetUniverse, getMacroSnapshot, resolveAssetType } from './market-data';
import { analyzeAssetOrchestrated, buildAssetCandleBundle } from './agents/orchestrator';
import { executeCanonicalScanPipeline, canonicalOpportunityToSignalOpportunity, AssetCandleBundle } from './geometry/canonical-scan-pipeline';
import { clusterAndRankOpportunities } from './agents/cluster-engine';
import { curateOpportunitiesDualLayer, DualLayerCurationResult } from './agents/curator-engine';
import { saveSignals, updateFunnelStats, getSignalsStore, getFunnelStats, addRotationEvents, saveRejectedOrNearMissSignal } from './signal-db';
import { determineCapitalAllocation } from './agents/portfolio-manager';
import { runLongTermScan } from './agents/long-term-agent';
import { SignalOpportunity, AssetCluster, ScanStreamEvent, FunnelStatistics, CapitalAllocationReport } from './types';
import { sendTelegramNotification, sendTelegramPortfolioRotation } from './telegram';
import { clearAllCheckpoints, clearCheckpointsForSymbol, getCheckpoint, saveCheckpoint } from './checkpoint-db';

// Concurrency Lock (Section 8.3)
let isScanning = false;
let lastScanTime = 0;
let lastOpportunities: SignalOpportunity[] = [];
let lastClusters: AssetCluster[] = [];
let lastAllocationReport: CapitalAllocationReport | null = null;

// Active SSE client listeners
const sseListeners: Set<Response> = new Set();

export function registerSSEClient(res: Response) {
  sseListeners.add(res);
  res.on('close', () => {
    sseListeners.delete(res);
  });
}

export function broadcastScanEvent(event: ScanStreamEvent) {
  const payload = `data: ${JSON.stringify(event)}\n\n`;
  for (const client of sseListeners) {
    try {
      client.write(payload);
    } catch {
      sseListeners.delete(client);
    }
  }
}

/**
 * Main Full-Universe Scanning Pipeline
 * Adheres to Section 8 (Sequential processing, memory safety, concurrency lock, macro single-fetch)
 */
export async function executeFullScan(forceRefresh: boolean = false, includeBist: boolean = false): Promise<{
  success: boolean;
  message: string;
  opportunities?: SignalOpportunity[];
  curationResult?: DualLayerCurationResult;
  clusters?: AssetCluster[];
  funnelStats?: FunnelStatistics;
  allocationReport?: CapitalAllocationReport;
}> {
  // Concurrency Lock Check (Section 8.3)
  if (isScanning) {
    return {
      success: false,
      message: 'Sistem meşgul: Zaten aktif bir piyasa taraması yürütülüyor. Lütfen mevcut taramanın tamamlanmasını bekleyin.'
    };
  }
  isScanning = true;
  const startTime = Date.now();

  // Dynamically ensure asset universe is fully populated from live exchanges
  let universe = await getAssetUniverse();
  
  if (!includeBist) {
    universe = universe.filter(asset => asset.assetType !== 'bist');
  }

  broadcastScanEvent({
    stepId: 'init',
    agentName: 'Orchestrator (CEO Ajanı)',
    agentRole: 'Sistem Başlatıcı & Koordinatör',
    status: 'START',
    message: `OLYMPUS Çok Ajanlı Tarama Motoru Başlatıldı. Toplam ${universe.length} dinamik varlık taranacak. Eşzamanlılık kilidi devrede.`,
    timestamp: new Date().toLocaleTimeString('tr-TR')
  });

  const opportunities: SignalOpportunity[] = [];
  const funnelStats: FunnelStatistics = {
    totalAssetsScreened: universe.length,
    droppedAtVolumeThreshold: 0,
    droppedAtMtfMismatch: 0,
    droppedAtMissingMandatoryCriteria: 0,
    droppedAtFundamentalVeto: 0,
    droppedAtLowPotentialReturn: 0,
    qualifiedOpportunitiesCount: 0,
    clusteredThemesCount: 0,
    eliminatedAssets: []
  };

  try {
    // Stage 1: Macro Cross-Market Agent (Single fetch cached - Section 8.2)
    broadcastScanEvent({
      stepId: 'macro',
      agentName: 'Makro / Çapraz Piyasa Ajanı',
      agentRole: 'Global Likidite & Risk Radar',
      status: 'PROGRESS',
      message: 'Makro göstergeler (DXY, USDT.D, BTC.D, VIX, US10Y) tekil önbelleğe çekiliyor...',
      timestamp: new Date().toLocaleTimeString('tr-TR')
    });

    const macro = await getMacroSnapshot(forceRefresh);

    broadcastScanEvent({
      stepId: 'macro-done',
      agentName: 'Makro / Çapraz Piyasa Ajanı',
      agentRole: 'Global Likidite & Risk Radar',
      status: 'DATA',
      message: `Makro radar tamamlandı: DXY (${macro.dxy.value}, %${macro.dxy.change24h}), USDT.D (%${macro.usdtD.value}), VIX (${macro.vix.value}). ${macro.summaryEvaluation}`,
      timestamp: new Date().toLocaleTimeString('tr-TR'),
      dataPayload: macro
    });

    // Stage 2: Concurrency-Optimized Memory-Safe Asset Processing (Section 8.1)
    let processedCount = 0;
    const CONCURRENCY = 4;
    
    // Clear all previous checkpoints at the start of a new full scan cycle (Eliminates permanent blacklist)
    await clearAllCheckpoints();

    const bundles: AssetCandleBundle[] = [];

    for (let i = 0; i < universe.length; i += CONCURRENCY) {
      const batch = universe.slice(i, i + CONCURRENCY);
      
      await new Promise(r => setTimeout(r, 60)); // Non-blocking yield
      await Promise.all(batch.map(async (asset) => {
        processedCount++;
        const currentIdx = processedCount;

        broadcastScanEvent({
          stepId: `asset-${asset.symbol}`,
          agentName: 'Teknik / Quant Ajanı',
          agentRole: 'Deterministik SMC Hesaplayıcı',
          status: 'PROGRESS',
          message: `[${currentIdx}/${universe.length}] ${asset.name} (${asset.symbol}) veri paketi hazırlanıyor...`,
          timestamp: new Date().toLocaleTimeString('tr-TR')
        });

        try {
          const bundle = await buildAssetCandleBundle(asset);
          if (bundle) {
            bundles.push(bundle);
          } else {
            funnelStats.droppedAtVolumeThreshold++;
            funnelStats.eliminatedAssets?.push({
              symbol: asset.symbol,
              name: asset.name,
              assetType: asset.assetType,
              stage: 'VOLUME_THRESHOLD',
              stageTitle: 'Likidite / Hacim Eşiği Altında',
              exactReason: `Günlük işlem hacmi ($${asset.dailyVolumeMillions}M) minimum $10M likidite eşiğinin altında.`,
              metrics: {
                volumeSurge: asset.dailyVolumeMillions
              }
            });
          }
          await saveCheckpoint(asset.symbol, 'scan_loop', 'COMPLETED');
        } catch (err: any) {
          console.error(`[Scanner] ${asset.symbol} veri paketi hazırlanırken hata:`, err?.message || err);
          funnelStats.droppedAtMissingMandatoryCriteria++;
          funnelStats.eliminatedAssets?.push({
            symbol: asset.symbol,
            name: asset.name,
            assetType: asset.assetType,
            stage: 'MANDATORY_CRITERIA_UNMET',
            stageTitle: 'Analiz İstisnası',
            exactReason: `Veri akış hatası: ${err?.message || 'Bağlantı zaman aşımı'}`,
            metrics: {
              volumeSurge: asset.dailyVolumeMillions
            }
          });
          await saveCheckpoint(asset.symbol, 'scan_loop', 'FAILED');
        }
      }));
    }

    // Stage 2.5: Single Full-Universe Canonical Pipeline Execution (FAZ H)
    broadcastScanEvent({
      stepId: 'canonical-pipeline',
      agentName: 'Kanonik Tarama Motoru',
      agentRole: 'Full-Universe Single Authority',
      status: 'PROGRESS',
      message: `${bundles.length} varlık için tekil full-universe kanonik tarama hattı çalıştırılıyor...`,
      timestamp: new Date().toLocaleTimeString('tr-TR')
    });

    const fullPipelineResult = await executeCanonicalScanPipeline(bundles, {
      environment: "production",
      scanType: "PRODUCTION"
    });

    for (const opp of fullPipelineResult.eligibleCandidates) {
      const asset = universe.find(a => a.symbol === opp.symbol);
      const signalOpp = canonicalOpportunityToSignalOpportunity(opp, asset?.assetType || 'crypto');
      opportunities.push(signalOpp);
      funnelStats.qualifiedOpportunitiesCount++;

      broadcastScanEvent({
        stepId: `asset-qualified-${opp.symbol}`,
        agentName: 'Orchestrator (CEO Ajanı)',
        agentRole: 'Sinyal Onaylayıcı',
        status: 'SUCCESS',
        message: `🎯 A+ KURULUM ONAYLANDI: ${opp.symbol} ${opp.timeframe} Fiyat Kırılımı + H1 Teyit + FVG. Skor: %${opp.overallScore}`,
        timestamp: new Date().toLocaleTimeString('tr-TR'),
        dataPayload: signalOpp
      });
    }

    // Populate stage rejections from canonical pipeline audit trail
    for (const record of fullPipelineResult.stageAuditTrail) {
      if (record.status === "REJECTED" && record.reason) {
        const asset = universe.find(a => a.symbol === record.symbol);
        let stageType: 'VOLUME_THRESHOLD' | 'MTF_MISMATCH' | 'MANDATORY_CRITERIA_UNMET' | 'FUNDAMENTAL_VETO' | 'LOW_POTENTIAL_RETURN' = 'MANDATORY_CRITERIA_UNMET';
        if (record.stage === 'DATA_READY' || record.stage === 'TF_ANALYZED') {
          funnelStats.droppedAtMissingMandatoryCriteria++;
          stageType = 'MANDATORY_CRITERIA_UNMET';
        } else if (record.stage === 'MTF_APPROVED') {
          funnelStats.droppedAtMtfMismatch++;
          stageType = 'MTF_MISMATCH';
        } else if (record.stage === 'T2_REMAINING_POTENTIAL_GTE_10' || record.stage === 'T2_RR_GTE_1_5') {
          funnelStats.droppedAtLowPotentialReturn++;
          stageType = 'LOW_POTENTIAL_RETURN';
        } else {
          funnelStats.droppedAtMissingMandatoryCriteria++;
          stageType = 'MANDATORY_CRITERIA_UNMET';
        }

        funnelStats.eliminatedAssets?.push({
          symbol: record.symbol,
          name: asset?.name || record.symbol,
          assetType: asset?.assetType || 'crypto',
          stage: stageType,
          stageTitle: `Aşama: ${record.stage}`,
          exactReason: record.reason,
          metrics: {}
        });
      }
    }

    // Stage 3: Opportunity Clustering & Ranking (Section 5)
    broadcastScanEvent({
      stepId: 'clustering',
      agentName: 'Kümeleme & Sıralama Motoru',
      agentRole: 'Korelasyon & Relative Strength Analisti',
      status: 'PROGRESS',
      message: `Nitelikli ${opportunities.length} fırsat pairwise korelasyon matrisine sokuluyor...`,
      timestamp: new Date().toLocaleTimeString('tr-TR')
    });

    const clusters = clusterAndRankOpportunities(opportunities);
    funnelStats.clusteredThemesCount = clusters.length;

    // Stage 3.5: Dual-Layer Curator Motor (Section 28, Section 5.1 & Section 10)
    const currentActiveSignals = getSignalsStore().filter(s => ['ACTIVE', 'PENDING', 'HIT_T1', 'HIT_T2', 'HIT_T3'].includes(s.status));
    const curationResult = curateOpportunitiesDualLayer(opportunities, currentActiveSignals);
    if (curationResult.rotationEvents && curationResult.rotationEvents.length > 0) {
      addRotationEvents(curationResult.rotationEvents);
      // GÖREV 4.2: Telegram Rotasyon Bildirimi Tetikle
      for (const rot of curationResult.rotationEvents) {
        const outOp = currentActiveSignals.find(s => s.symbol === rot.evictedSymbol) || { symbol: rot.evictedSymbol, curatorScore: rot.evictedScore } as any;
        const inOp = curationResult.curatedList.find(s => s.symbol === rot.newSymbol) || { symbol: rot.newSymbol, curatorScore: rot.newScore } as any;
        const netAlpha = +(rot.scoreDelta / 10).toFixed(2);
        sendTelegramPortfolioRotation(outOp, inOp, rot.reason, netAlpha);
      }
    }

    const enrichedOpportunities = [
      ...curationResult.curatedList,
      ...curationResult.archivedList
    ];

    // Stage 4: Capital Allocation & Portfolio Management
    broadcastScanEvent({
      stepId: 'portfolio-allocation',
      agentName: 'Portföy Yönetim Ajanı',
      agentRole: 'Baş Sermaye Mimarı',
      status: 'PROGRESS',
      message: 'Asimetrik getiri odaklı sermaye dağıtımı ve portföy rebalancing analizi yapılıyor...',
      timestamp: new Date().toLocaleTimeString('tr-TR')
    });
    const activeSignals = getSignalsStore().filter(s => s.status === 'ACTIVE' || s.status === 'PENDING' || s.status === 'HIT_T1' || s.status === 'HIT_T2');
    const allocationReport = await determineCapitalAllocation(enrichedOpportunities, activeSignals);

    // Stage 5: Persist Results to Tracking Database (Section 9 & Phase 4)
    await saveSignals(enrichedOpportunities);
    updateFunnelStats(funnelStats);
    // Faz 2 & Bölüm 12.1: Kokpit ve kümeleme motorunu yetkili veritabanı ile tam senkron tut
    const updatedStore = getSignalsStore();
    lastOpportunities = updatedStore.filter(s => ['ACTIVE', 'PENDING', 'HIT_T1', 'HIT_T2'].includes(s.status));
    lastClusters = clusterAndRankOpportunities(lastOpportunities);
    lastAllocationReport = allocationReport;
    // Section 16: Independent Long-Term Scan
    broadcastScanEvent({
      stepId: 'long_term_scan',
      agentName: 'Uzun Vade Ajanı',
      agentRole: 'Kanonik Aday Taraması (Bölüm 16)',
      status: 'PROGRESS',
      message: 'Kısa/orta vade motorundan bağımsız olarak, 26 haftalık taban kırılımı ve sektörel güç arayan uzun vadeli aday listesi hesaplanıyor...',
      timestamp: new Date().toLocaleTimeString('tr-TR')
    });
    
    // Execute isolated scan
    await runLongTermScan(universe);

    lastScanTime = Date.now();

    const durationSeconds = +((Date.now() - startTime) / 1000).toFixed(1);

    broadcastScanEvent({
      stepId: 'complete',
      agentName: 'Orchestrator (CEO Ajanı)',
      agentRole: 'Tarama Koordinatörü',
      status: 'COMPLETE',
      message: `✅ PİYASA TARAMASI TAMAMLANDI (${durationSeconds}s). ${ASSET_UNIVERSE.length} varlıktan ${enrichedOpportunities.length} adet A/A+ fırsat (${curationResult.curatedList.length} Öne Çıkan Küratör Lideri, ${curationResult.archivedList.length} Arşiv Takibi) konsolide edildi.`,
      timestamp: new Date().toLocaleTimeString('tr-TR'),
      dataPayload: {
        opportunitiesCount: enrichedOpportunities.length,
        curatedCount: curationResult.curatedList.length,
        archivedCount: curationResult.archivedList.length,
        clustersCount: clusters.length,
        durationSeconds,
        funnelStats,
        allocationReport
      }
    });

    return {
      success: true,
      message: `Tarama başarıyla tamamlandı. Toplam ${enrichedOpportunities.length} adet fırsat belirlendi (${curationResult.curatedList.length} küratör lideri).`,
      opportunities: enrichedOpportunities,
      curationResult,
      clusters,
      funnelStats,
      allocationReport
    };
  } catch (error: any) {
    broadcastScanEvent({
      stepId: 'error',
      agentName: 'Orchestrator',
      agentRole: 'Hata Yöneticisi',
      status: 'ERROR',
      message: `Tarama hatası: ${error.message || error}`,
      timestamp: new Date().toLocaleTimeString('tr-TR')
    });

    return {
      success: false,
      message: `Tarama sırasında beklenmeyen hata oluştu: ${error.message}`
    };
  } finally {
    isScanning = false;
  }
}

/**
 * On-Demand Single Asset Oracle Analysis (Section 2.3 / 8.4)
 * Strict requirement: Uses EXACT SAME calculation logic as automatic scan!
 */
export async function executeOracleDeepDive(rawSymbol: string): Promise<{
  success: boolean;
  symbol: string;
  opportunity?: SignalOpportunity;
  rejectionReason?: string;
  macro: any;
}> {
  const { symbol, asset } = resolveAssetType(rawSymbol);
  let macro: any = null;
  try {
    macro = await getMacroSnapshot();
  } catch (mErr: any) {
    console.warn(`[Oracle] Makro veri uyarısı: ${mErr.message}`);
  }

  const analysisResult = await analyzeAssetOrchestrated(asset);

  if (analysisResult.passed && analysisResult.opportunity) {
    return {
      success: true,
      symbol,
      opportunity: analysisResult.opportunity,
      macro
    };
  } else {
    let detailedRejection = analysisResult.rejectionReason || 'Varlık SMC ve çoklu zaman dilimi zorunlu kriterlerini karşılamadı.';
    
    const summaryEval = macro?.summaryEvaluation || 'Makro piyasa göstergeleri genel rejim izleme modundadır.';
    const usdtVal = macro?.usdtD?.value !== undefined ? `%${macro.usdtD.value}` : 'N/A';
    const usdtTrend = macro?.usdtD?.trend === 'BULLISH' ? 'Yükseliş trendinde - risk iştahı baskılanıyor' : 'Düşüş trendinde - likidite rahatlıyor';
    const vixVal = macro?.vix?.value !== undefined ? `${macro.vix.value}` : 'N/A';
    const vixStatus = macro?.vix?.status === 'ELEVATED' ? 'Yüksek belirsizlik / Korunma modu' : 'Sakin piyasa rejimi';
    const us10yVal = macro?.us10y?.value !== undefined ? `%${macro.us10y.value}` : 'N/A';

    const defaultMacroSynthesis = `Makroekonomik Bağlam & Risk Ortamı (${summaryEval}):\n` +
      `• USDT Dominansı: ${usdtVal} (${usdtTrend})\n` +
      `• Volatilite Endeksi (VIX): ${vixVal} (${vixStatus})\n` +
      `• ABD 10 Yıllık Tahvil Getirisi: ${us10yVal} (Likidite maliyeti izleniyor)\n` +
      `• Karar Özeti: Varlık kurumsal akıllı para (SMC) teyitlerini henüz tamamlamamıştır. Sermaye koruma disiplini gereğince 4H gövde kapanışlı kırılım ve likidite temizliği teyit edilene kadar yeni pozisyon açılmamalıdır.`;

    try {
      const { getGenAI } = await import('./utils/zod-helper');
      const ai = getGenAI();
      if (ai && macro) {
        const prompt = `Sen OLYMPUS çok ajanlı yatırım karar destek sisteminin Baş Ajanısın (Oracle).
Kullanıcı "${symbol}" sembolü için Derin Analiz (Deep Dive) talep etti. Sistem bu varlığı ana işlem filtresinden şu sebeple eledi: "${detailedRejection}".

Ancak sen bir ORACLE olduğun için, varlık elenmiş olsa dahi aşağıdaki makroekonomik verileri de değerlendirerek kullanıcıya tatmin edici, son derece profesyonel, keskin ve rasyonel bir pazar analizi (rejection report) sunmalısın.

Makro Veriler:
USDT.D: ${usdtVal}
BTC.D: ${macro.btcD?.value !== undefined ? `%${macro.btcD.value}` : 'N/A'}
VIX: ${vixVal}
US10Y: ${us10yVal}
Makro Özet: ${summaryEval}

Lütfen 2-3 paragraflık, varlığın neden şu an riskli olduğunu (veya neden SMC onayından geçemediğini) makro bağlamla harmanlayarak açıklayan net bir değerlendirme metni yaz.`;

        const { z } = await import('zod');
        const { generateWithRetry } = await import('./utils/zod-helper');
        
        const response = await generateWithRetry(ai, prompt, z.object({ analysis: z.string() }), 'gemini-3.7-flash');
        if (response && response.analysis) {
          detailedRejection = `TEKNİK ENGEL:\n${detailedRejection}\n\nORACLE MAKRO SENTEZİ:\n${response.analysis}`;
        } else {
          detailedRejection = `TEKNİK ENGEL:\n${detailedRejection}\n\nORACLE MAKRO SENTEZİ:\n${defaultMacroSynthesis}`;
        }
      } else {
        detailedRejection = `TEKNİK ENGEL:\n${detailedRejection}\n\nORACLE MAKRO SENTEZİ:\n${defaultMacroSynthesis}`;
      }
    } catch (e) {
      detailedRejection = `TEKNİK ENGEL:\n${detailedRejection}\n\nORACLE MAKRO SENTEZİ:\n${defaultMacroSynthesis}`;
    }

    return {
      success: false,
      symbol,
      rejectionReason: detailedRejection,
      macro
    };
  }
}

export function clearScannerMemory() {
  lastOpportunities = [];
  lastClusters = [];
  lastAllocationReport = null;
  lastScanTime = 0;
}

export function getScanStatus() {
  return {
    isScanning,
    lastScanTime,
    cachedOpportunitiesCount: lastOpportunities.length,
    cachedClustersCount: lastClusters.length,
    funnelStats: getFunnelStats(),
    hasAllocationReport: !!lastAllocationReport
  };
}

export function setLastAllocationReport(report: CapitalAllocationReport) {
  lastAllocationReport = report;
}

export function getLastAllocationReport(): CapitalAllocationReport | null {
  return lastAllocationReport;
}

export function getLastScanResults() {
  return {
    opportunities: lastOpportunities.length > 0 ? lastOpportunities : getSignalsStore().filter(s => s.status === 'ACTIVE' || s.status === 'PENDING' || s.status === 'HIT_T1' || s.status === 'HIT_T2'),
    clusters: lastClusters.length > 0 ? lastClusters : clusterAndRankOpportunities(getSignalsStore().filter(s => s.status === 'ACTIVE' || s.status === 'PENDING' || s.status === 'HIT_T1' || s.status === 'HIT_T2')),
    funnelStats: getFunnelStats(),
    allocationReport: lastAllocationReport
  };
}
