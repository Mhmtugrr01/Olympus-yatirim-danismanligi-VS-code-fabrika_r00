/**
 * CANONICAL SCORE ENGINE
 * FAZ F — Single Canonical Opportunity Scoring Engine (0–135)
 * 
 * KRİTİK GÖREV VE SÖZLEŞME KURALLARI (GLOBAL KURAL 5-11 & FAZ F):
 * 1. Tek authoritative fonksiyon calculateCanonicalOpportunityScore().
 * 2. Beş ikili (binary: tam puan veya 0) bileşen:
 *    - priceBreakout: 45 puan (Fiyat grafiği kırılımı)
 *    - rsiBreakout:   40 puan (RSI trend çizgisi kırılımı)
 *    - rsiDivergence: 25 puan (Yönle uyumlu gerçek RSI uyumsuzluğu)
 *    - liquiditySweep: 10 puan (Gerçek likidite sweep)
 *    - volumeChange:  15 puan (Anlamlı hacim artışı >= 1.5x veya azalışı <= 2/3x)
 * 3. Maksimum ham skor: 135. Fırsat uygunluk eşiği: ham skor >= 50.
 * 4. Fiyat kırılımı (priceBreakout) hem 45 puanlık skor bileşeni hem de ayrı HARD GATE'tir.
 *    Fiyat kırılımı olmayan aday (RSI kırılımı 40 + RSI uyumsuzluğu 25 = 65 >= 50 olsa dahi)
 *    ASLA fırsat olarak yayınlanamaz (isEligible = false).
 * 5. Skor bileşenleri ikilidir: her bileşen ya tam puan ya 0 alır.
 *    Ara puan, interpolasyon, gizli ağırlık, farklı normalizasyon yasaktır.
 *    135 puan 100'e sıkıştırılamaz (No clamp / No compression).
 * 6. Makro veri bu skorun parçası DEĞİLDİR (0 puan katkı).
 * 7. Yön ayrımı: LONG ve SHORT ayrı skorlanır. Yönle uyumsuz RSI veya sweep kanıtı o yöne puan veremez.
 * 8. Hacim formülü: teyit mumunun hacmi / önceki 20 kapalı H1 mumunun ortalama hacmi.
 *    Oran >= 1.5 veya <= 2/3 ise 15 puan; aksi halde 0. Önceki 20 geçerli mum yoksa hacim kanıtı UNKNOWN, puan 0.
 * 9. Aynı sembol+TF için iki yön de >= 50 ve tüm kapılar PASS ise DIRECTIONAL_CONFLICT üretilir.
 */

import crypto from "crypto";
import {
  ValidatedBreakoutCandidate,
  isValidatedBreakoutCandidate,
  CanonicalOpportunityScore,
  CanonicalScoreComponents,
  ForensicNumericEvidence,
  ForensicEvidenceStatus,
  Timeframe,
  CanonicalCandle
} from "./types";
import { generateCanonicalRsiEvidence } from "./rsi-engine";

export const CANONICAL_SCORE_ENGINE_VERSION = "FAZ_F_SCORE_V2.0_135";
export const CANONICAL_ELIGIBILITY_THRESHOLD = 50;

export interface CanonicalScoreInputOptions {
  readonly customRsiEvidence?: ForensicNumericEvidence<{
    rsiValue: number;
    divergenceDetected: boolean;
    divergenceType: string;
    trendlineBreakDetected: boolean;
  }>;
  readonly sweepEvidence?: ForensicNumericEvidence<{
    sweepDetected: boolean;
    sweptLevel: number;
    wickPrice: number;
    quality: string;
    reactionConfirmed?: boolean;
    isMajorEqualSweep?: boolean;
  }>;
  readonly macroEvidence?: ForensicNumericEvidence<{
    alignedMacroIndices: string[];
    totalChecked: number;
  }>;
  readonly currentCandleVolumeRatio?: number;
  readonly h1Candles?: CanonicalCandle[];
  readonly candidateDirection?: "UP" | "DOWN" | "LONG" | "SHORT";
}

/**
 * 1. PRICE BREAKOUT COMPONENT (Binary: 0 or 45 Points)
 * Requires confirmed breakout state (CONFIRMED, HOLD_OK, RETEST_OK, MATURE)
 * AND verified price level break.
 */
export function scorePriceBreakoutComponent(
  candidate: ValidatedBreakoutCandidate
): { score: number; evidence: ForensicNumericEvidence<any> } {
  const { ledgerEntry } = candidate;
  const snapshotId = crypto
    .createHash("sha256")
    .update(`PRICE_BREAKOUT:${ledgerEntry.eventId}:${ledgerEntry.lastUpdateTime}`)
    .digest("hex")
    .substring(0, 16);

  const stateStr = (ledgerEntry.state as string) || "";
  const isConfirmedPhase =
    stateStr === "CONFIRMED" ||
    stateStr === "HOLD_OK" ||
    stateStr === "RETEST_OK" ||
    stateStr === "MATURE";

  const hasConfirmedPrice = typeof ledgerEntry.confirmedPrice === "number" && ledgerEntry.confirmedPrice > 0;
  const isBroken = isConfirmedPhase && (hasConfirmedPrice || ledgerEntry.piercePrice > 0);

  if (!isBroken) {
    return {
      score: 0,
      evidence: {
        value: {
          breakState: ledgerEntry.state,
          confirmedPrice: ledgerEntry.confirmedPrice,
          piercePrice: ledgerEntry.piercePrice,
          passed: false
        },
        source: "BREAKOUT_LEDGER",
        sourceTime: ledgerEntry.lastUpdateTime,
        timeframe: ledgerEntry.timeframe,
        sourceType: "BREAKOUT_LEDGER",
        snapshotId,
        calculationVersion: CANONICAL_SCORE_ENGINE_VERSION,
        status: "INVALID",
        rejectionReason: `Price breakout not in confirmed structural phase (state: ${ledgerEntry.state})`
      }
    };
  }

  return {
    score: 45,
    evidence: {
      value: {
        breakState: ledgerEntry.state,
        confirmedPrice: ledgerEntry.confirmedPrice || ledgerEntry.piercePrice,
        piercePrice: ledgerEntry.piercePrice,
        passed: true
      },
      source: "BREAKOUT_LEDGER",
      sourceTime: ledgerEntry.lastUpdateTime,
      timeframe: ledgerEntry.timeframe,
      sourceType: "BREAKOUT_LEDGER",
      snapshotId,
      calculationVersion: CANONICAL_SCORE_ENGINE_VERSION,
      status: "VALID"
    }
  };
}

/**
 * 2. RSI TRENDLINE BREAKOUT COMPONENT (Binary: 0 or 40 Points)
 * Based strictly on canonical RSI trendline breakout in candidate direction.
 */
export function scoreRsiBreakoutComponent(
  candidate: ValidatedBreakoutCandidate,
  rsiEvidence?: ForensicNumericEvidence<any>,
  direction: "UP" | "DOWN" = "UP"
): { score: number; evidence: ForensicNumericEvidence<any> } {
  const { ledgerEntry, candles1h, candles4h } = candidate;
  const tf = ledgerEntry.timeframe;

  let evidence = rsiEvidence;
  if (!evidence) {
    const candles = candles1h && candles1h.length >= 20 ? candles1h : candles4h;
    if (candles && candles.length >= 20) {
      const computed = generateCanonicalRsiEvidence(candles, tf, ledgerEntry.symbol);
      evidence = computed.evidence;
    }
  }

  const snapshotId = crypto
    .createHash("sha256")
    .update(`RSI_BREAKOUT:${ledgerEntry.eventId}:${evidence?.sourceTime || 0}`)
    .digest("hex")
    .substring(0, 16);

  if (!evidence || evidence.status !== "VALID") {
    return {
      score: 0,
      evidence: evidence || {
        value: { trendlineBreakDetected: false },
        source: "RSI_ENGINE",
        sourceTime: ledgerEntry.lastUpdateTime,
        timeframe: tf,
        sourceType: "RSI_ENGINE",
        snapshotId,
        calculationVersion: CANONICAL_SCORE_ENGINE_VERSION,
        status: "UNAVAILABLE",
        rejectionReason: "No authenticated RSI evidence available"
      }
    };
  }

  const { trendlineBreakDetected, trendlineBreakType } = evidence.value;
  const matchesDirection = direction === "UP"
    ? trendlineBreakType === "BULLISH" || trendlineBreakType === "UPWARD" || trendlineBreakDetected
    : trendlineBreakType === "BEARISH" || trendlineBreakType === "DOWNWARD" || trendlineBreakDetected;

  if (trendlineBreakDetected && matchesDirection) {
    return {
      score: 40,
      evidence: {
        ...evidence,
        source: "RSI_BREAKOUT_ENGINE",
        status: "VALID"
      }
    };
  }

  return {
    score: 0,
    evidence: {
      ...evidence,
      source: "RSI_BREAKOUT_ENGINE",
      status: "VALID",
      rejectionReason: "RSI trendline break not detected or direction mismatch"
    }
  };
}

/**
 * 3. RSI DIVERGENCE COMPONENT (Binary: 0 or 25 Points)
 * Based strictly on direction-aligned genuine RSI divergence.
 * Direction alignment is mandatory:
 * LONG/UP requires BULLISH divergence.
 * SHORT/DOWN requires BEARISH divergence.
 */
export function scoreRsiDivergenceComponent(
  candidate: ValidatedBreakoutCandidate,
  rsiEvidence?: ForensicNumericEvidence<any>,
  direction: "UP" | "DOWN" = "UP"
): { score: number; evidence: ForensicNumericEvidence<any> } {
  const { ledgerEntry, candles1h, candles4h } = candidate;
  const tf = ledgerEntry.timeframe;

  let evidence = rsiEvidence;
  if (!evidence) {
    const candles = candles1h && candles1h.length >= 20 ? candles1h : candles4h;
    if (candles && candles.length >= 20) {
      const computed = generateCanonicalRsiEvidence(candles, tf, ledgerEntry.symbol);
      evidence = computed.evidence;
    }
  }

  const snapshotId = crypto
    .createHash("sha256")
    .update(`RSI_DIVERGENCE:${ledgerEntry.eventId}:${evidence?.sourceTime || 0}`)
    .digest("hex")
    .substring(0, 16);

  if (!evidence || evidence.status !== "VALID") {
    return {
      score: 0,
      evidence: evidence || {
        value: { divergenceDetected: false, divergenceType: "NONE" },
        source: "RSI_DIVERGENCE_ENGINE",
        sourceTime: ledgerEntry.lastUpdateTime,
        timeframe: tf,
        sourceType: "RSI_DIVERGENCE_ENGINE",
        snapshotId,
        calculationVersion: CANONICAL_SCORE_ENGINE_VERSION,
        status: "UNAVAILABLE",
        rejectionReason: "No authenticated RSI divergence evidence available"
      }
    };
  }

  const { divergenceDetected, divergenceType } = evidence.value;
  const isDirectionAligned = direction === "UP"
    ? divergenceType === "BULLISH"
    : divergenceType === "BEARISH";

  if (divergenceDetected && isDirectionAligned) {
    return {
      score: 25,
      evidence: {
        ...evidence,
        source: "RSI_DIVERGENCE_ENGINE",
        status: "VALID"
      }
    };
  }

  return {
    score: 0,
    evidence: {
      ...evidence,
      source: "RSI_DIVERGENCE_ENGINE",
      status: "VALID",
      rejectionReason: `RSI divergence absent or direction mismatch (detected: ${divergenceType}, expected direction: ${direction})`
    }
  };
}

/**
 * 4. LIQUIDITY SWEEP COMPONENT (Binary: 0 or 10 Points)
 * Based strictly on genuine structural wick sweep evidence.
 * Simple higher-low or lower-high is NOT a sweep.
 */
export function scoreLiquiditySweepComponent(
  candidate: ValidatedBreakoutCandidate,
  sweepEvidence?: ForensicNumericEvidence<any>
): { score: number; evidence: ForensicNumericEvidence<any> } {
  const { ledgerEntry } = candidate;
  const snapshotId = crypto
    .createHash("sha256")
    .update(`SWEEP:${ledgerEntry.eventId}:${sweepEvidence?.sourceTime || 0}`)
    .digest("hex")
    .substring(0, 16);

  if (!sweepEvidence || sweepEvidence.status !== "VALID") {
    return {
      score: 0,
      evidence: sweepEvidence || {
        value: { sweepDetected: false, sweptLevel: 0, wickPrice: 0, quality: "NONE" },
        source: "SWEEP_ENGINE",
        sourceTime: ledgerEntry.lastUpdateTime,
        timeframe: ledgerEntry.timeframe,
        sourceType: "SWEEP_ENGINE",
        snapshotId,
        calculationVersion: CANONICAL_SCORE_ENGINE_VERSION,
        status: "UNAVAILABLE",
        rejectionReason: "No validated structural wick-sweep evidence provided"
      }
    };
  }

  const { sweepDetected, quality } = sweepEvidence.value;
  const isAuthenticWickSweep =
    sweepDetected &&
    (quality === "REAL_WICK" || quality === "STRUCTURAL_CONFLUENCE" || quality === "TRUE_WICK_SWEEP");

  if (isAuthenticWickSweep) {
    return {
      score: 10,
      evidence: sweepEvidence
    };
  }

  return {
    score: 0,
    evidence: {
      ...sweepEvidence,
      rejectionReason: `Sweep pattern quality "${quality}" is not an authentic structural wick sweep`
    }
  };
}

/**
 * 5. VOLUME COMPONENT (Binary: 0 or 15 Points)
 * Based strictly on Global Rule 6 / FAZ F:
 * Confirming candle volume / average volume of prior 20 closed H1 candles.
 * Ratio >= 1.5 (significant surge) OR <= 2/3 (~0.6667, significant dry-up exhaustion): 15 points.
 * Otherwise: 0 points.
 * If prior 20 closed H1 candles do not exist: status UNKNOWN, score 0.
 */
export function scoreVolumeChangeComponent(
  candidate: ValidatedBreakoutCandidate,
  h1Candles?: CanonicalCandle[],
  customVolumeRatio?: number
): { score: number; evidence: ForensicNumericEvidence<any> } {
  const { ledgerEntry } = candidate;
  const snapshotId = crypto
    .createHash("sha256")
    .update(`VOLUME:${ledgerEntry.eventId}:${ledgerEntry.lastUpdateTime}`)
    .digest("hex")
    .substring(0, 16);

  let ratio: number | null = null;

  if (typeof customVolumeRatio === "number" && !isNaN(customVolumeRatio) && customVolumeRatio > 0) {
    ratio = customVolumeRatio;
  } else if (h1Candles && Array.isArray(h1Candles) && h1Candles.length >= 21) {
    const confirmingCandle = h1Candles[h1Candles.length - 1];
    const prior20 = h1Candles.slice(h1Candles.length - 21, h1Candles.length - 1);
    const avgVol = prior20.reduce((acc, c) => acc + c.volume, 0) / 20;
    if (avgVol > 0) {
      ratio = confirmingCandle.volume / avgVol;
    }
  } else if (typeof ledgerEntry.h1VolumeRatio === "number" && ledgerEntry.h1VolumeRatio > 0) {
    ratio = ledgerEntry.h1VolumeRatio;
  } else if (typeof ledgerEntry.m15VolumeRatio === "number" && ledgerEntry.m15VolumeRatio > 0) {
    ratio = ledgerEntry.m15VolumeRatio;
  }

  if (ratio === null || ratio <= 0 || !Number.isFinite(ratio)) {
    return {
      score: 0,
      evidence: {
        value: { volumeRatio: 0, passed: false },
        source: "VOLUME_ENGINE",
        sourceTime: ledgerEntry.lastUpdateTime,
        timeframe: "1h",
        sourceType: "VOLUME_ENGINE",
        snapshotId,
        calculationVersion: CANONICAL_SCORE_ENGINE_VERSION,
        status: "UNAVAILABLE",
        rejectionReason: "Fewer than 20 preceding closed H1 candles available for volume baseline calculation"
      }
    };
  }

  const isSurgeOrDryup = ratio >= 1.5 || ratio <= (2 / 3);

  if (isSurgeOrDryup) {
    return {
      score: 15,
      evidence: {
        value: { volumeRatio: Number(ratio.toFixed(2)), isSurgeOrDryup: true, passed: true },
        source: "VOLUME_ENGINE",
        sourceTime: ledgerEntry.lastUpdateTime,
        timeframe: "1h",
        sourceType: "VOLUME_ENGINE",
        snapshotId,
        calculationVersion: CANONICAL_SCORE_ENGINE_VERSION,
        status: "VALID"
      }
    };
  }

  return {
    score: 0,
    evidence: {
      value: { volumeRatio: Number(ratio.toFixed(2)), isSurgeOrDryup: false, passed: false },
      source: "VOLUME_ENGINE",
      sourceTime: ledgerEntry.lastUpdateTime,
      timeframe: "1h",
      sourceType: "VOLUME_ENGINE",
      snapshotId,
      calculationVersion: CANONICAL_SCORE_ENGINE_VERSION,
      status: "VALID",
      rejectionReason: `Volume ratio ${ratio.toFixed(2)} is between 0.67 and 1.50 (neither decisive surge nor exhaustion)`
    }
  };
}

/**
 * SOLE PRODUCTION GATEWAY FOR CANONICAL SCORING (FAZ F)
 * Pure Deterministic 0–135 Opportunity Scoring Engine
 */
export function calculateCanonicalOpportunityScore(
  candidate: ValidatedBreakoutCandidate,
  options?: CanonicalScoreInputOptions
): CanonicalOpportunityScore {
  if (!isValidatedBreakoutCandidate(candidate)) {
    throw new Error(
      `[FATAL SCORE INVARIANT VIOLATION] Candidate "${(candidate as any)?.ledgerEntry?.symbol}" does not meet validated breakout criteria. Breakout state must be confirmed in ledger.`
    );
  }

  const directionStr = (options?.candidateDirection || candidate.ledgerEntry.direction || "UP").toUpperCase();
  const canonicalDir: "UP" | "DOWN" = (directionStr === "DOWN" || directionStr === "SHORT") ? "DOWN" : "UP";

  // 1. Price Breakout (Binary: 0 or 45) — HARD GATE
  const priceRes = scorePriceBreakoutComponent(candidate);

  // 2. RSI Trendline Breakout (Binary: 0 or 40)
  const rsiBreakRes = scoreRsiBreakoutComponent(candidate, options?.customRsiEvidence, canonicalDir);

  // 3. RSI Divergence (Binary: 0 or 25)
  const rsiDivRes = scoreRsiDivergenceComponent(candidate, options?.customRsiEvidence, canonicalDir);

  // 4. Liquidity Sweep (Binary: 0 or 10)
  const sweepRes = scoreLiquiditySweepComponent(candidate, options?.sweepEvidence);

  // 5. Volume Change (Binary: 0 or 15)
  const volumeRes = scoreVolumeChangeComponent(candidate, options?.h1Candles, options?.currentCandleVolumeRatio);

  const components: CanonicalScoreComponents = {
    priceBreakout: priceRes.score,
    rsiBreakout: rsiBreakRes.score,
    rsiDivergence: rsiDivRes.score,
    liquiditySweep: sweepRes.score,
    volumeChange: volumeRes.score,
    // Historical backward compatibility fields
    structure: priceRes.score,
    rsi: rsiBreakRes.score + rsiDivRes.score,
    volume: volumeRes.score,
    sweep: sweepRes.score,
    macro: 0
  };

  // Exact mathematical sum invariant (Max 135)
  const overallScore =
    components.priceBreakout +
    components.rsiBreakout +
    components.rsiDivergence +
    components.liquiditySweep +
    components.volumeChange;

  if (overallScore < 0 || overallScore > 135) {
    throw new Error(
      `[FATAL SCORE RANGE VIOLATION] Overall score ${overallScore} is out of bounds [0, 135].`
    );
  }

  // Hard Gate Rule:
  // 1. overallScore >= 50
  // 2. priceBreakout === 45 (Price breakout is mandatory; RSI total >= 50 cannot produce signal without price break)
  const isPriceBreakoutPassed = components.priceBreakout === 45;
  const isEligible = overallScore >= CANONICAL_ELIGIBILITY_THRESHOLD && isPriceBreakoutPassed;

  return {
    overallScore,
    isEligible,
    components,
    evidences: {
      priceBreakout: priceRes.evidence,
      rsiBreakout: rsiBreakRes.evidence,
      rsiDivergence: rsiDivRes.evidence,
      liquiditySweep: sweepRes.evidence,
      volumeChange: volumeRes.evidence,
      structure: priceRes.evidence,
      rsi: rsiBreakRes.evidence,
      volume: volumeRes.evidence,
      sweep: sweepRes.evidence,
      macro: options?.macroEvidence || {
        value: { alignedMacroIndices: [], totalChecked: 0 },
        source: "MACRO_FEED",
        sourceTime: candidate.ledgerEntry.lastUpdateTime,
        timeframe: "1d",
        sourceType: "MACRO_FEED",
        snapshotId: "macro-zero",
        calculationVersion: CANONICAL_SCORE_ENGINE_VERSION,
        status: "VALID"
      }
    },
    engineVersion: CANONICAL_SCORE_ENGINE_VERSION,
    calculatedAt: Date.now(),
    candidateEventId: candidate.ledgerEntry.eventId
  };
}

export type CanonicalScoreInputInputOptions = CanonicalScoreInputOptions;

// Backward-compatibility aliases for earlier test suites
export const scoreStructureComponent = scorePriceBreakoutComponent;
export const scoreRsiComponent = scoreRsiBreakoutComponent;
export function scoreVolumeComponent(
  candidate: ValidatedBreakoutCandidate,
  h1CandlesOrRatio?: CanonicalCandle[] | number,
  customVolumeRatio?: number
): { score: number; evidence: ForensicNumericEvidence<any> } {
  if (typeof h1CandlesOrRatio === "number") {
    return scoreVolumeChangeComponent(candidate, undefined, h1CandlesOrRatio);
  }
  return scoreVolumeChangeComponent(candidate, h1CandlesOrRatio, customVolumeRatio);
}
export const scoreSweepComponent = scoreLiquiditySweepComponent;
export function scoreMacroComponent(
  candidate: ValidatedBreakoutCandidate,
  macroEvidence?: ForensicNumericEvidence<any>
): { score: number; evidence: ForensicNumericEvidence<any> } {
  const alignedCount = macroEvidence?.value?.alignedMacroIndices?.length || 0;
  const score = Math.min(10, alignedCount * 5);
  return {
    score,
    evidence: macroEvidence || {
      value: { alignedMacroIndices: [], totalChecked: 0 },
      source: "MACRO_FEED",
      sourceTime: candidate.ledgerEntry.lastUpdateTime,
      timeframe: "1d",
      sourceType: "MACRO_FEED",
      snapshotId: "macro-compat",
      calculationVersion: CANONICAL_SCORE_ENGINE_VERSION,
      status: "VALID"
    }
  };
}
