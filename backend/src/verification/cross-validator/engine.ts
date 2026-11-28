/**
 * Cross-Validator Engine
 *
 * Pure, synchronous, stateless. No I/O. No side effects.
 * Takes front + back extraction results and produces a CrossValidationResult
 * with per-field breakdown and overall weighted score.
 */

import type { FrontExtractionResult, BackExtractionResult, CrossValidationResult } from '@idswyft/shared';
import { FIELD_WEIGHTS, THRESHOLD_PASS, THRESHOLD_REVIEW, CRITICAL_NEARMISS_FLOOR } from './config.js';
import { compareIdNumber, compareName, compareDate, compareNationality, compareAddress } from './comparators.js';
import { normalizeDate } from './normalizers.js';
import { validateDlNumber } from './dlNumberValidator.js';
import type { DlValidationResult } from './dlNumberValidator.js';

/** Map field names to their comparator functions */
const COMPARATORS: Record<string, (front: string, back: string) => number> = {
  id_number: compareIdNumber,
  full_name: compareName,
  date_of_birth: compareDate,
  expiry_date: compareDate,
  nationality: compareNationality,
};

/**
 * Extract a field value from OCR data, trying multiple possible key names.
 */
function extractFrontField(ocr: Record<string, unknown>, field: string): string {
  if (field === 'full_name') {
    // Try full_name, then construct from first + last
    const full = ocr.full_name || ocr.name;
    if (full) return String(full);
    const first = ocr.first_name || ocr.firstName || ocr.given_name;
    const last = ocr.last_name || ocr.lastName || ocr.family_name || ocr.surname;
    return [first, last].filter(Boolean).map(String).join(' ');
  }
  const value = ocr[field];
  return value != null ? String(value) : '';
}

/**
 * Extract a field value from barcode/QR payload, trying multiple possible key names.
 */
function extractBackField(payload: Record<string, unknown>, field: string): string {
  if (field === 'full_name') {
    // Try full_name, then construct from first + last
    const full = payload.full_name || payload.name;
    if (full) return String(full);
    const first = payload.first_name || payload.firstName;
    const last = payload.last_name || payload.lastName;
    return [first, last].filter(Boolean).map(String).join(' ');
  }
  const value = payload[field];
  return value != null ? String(value) : '';
}

/**
 * Describe a field value for debug logging without exposing raw PII.
 * Never return the raw value — only presence/length so logs stay audit-safe.
 */
function describeFieldForLog(field: string, value: string): string {
  const trimmed = value?.trim() ?? '';
  return trimmed ? `present=true, length=${trimmed.length}` : 'present=false, length=0';
}

/**
 * Check if a document expiry date is in the past.
 */
function isExpired(frontExpiry: string, backExpiry: string): boolean {
  // Try to parse from either source
  const normalized = normalizeDate(frontExpiry) || normalizeDate(backExpiry);
  if (!normalized) return false; // Can't determine, don't flag

  const expiry = new Date(normalized);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return expiry < today;
}

/**
 * Cross-validate front and back extraction results.
 * Returns a CrossValidationResult with per-field scores, overall weighted score, and verdict.
 */
export function crossValidate(
  front: FrontExtractionResult,
  back: BackExtractionResult,
): CrossValidationResult {
  const frontOcr = front.ocr as Record<string, unknown>;
  const backPayload = (back.qr_payload || {}) as Record<string, unknown>;

  // If barcode returned all-empty fields, we can't cross-validate.
  // Flag for REVIEW so a human inspects — unreadable barcode should NOT auto-pass.
  // The session still proceeds to live capture (REVIEW unlocks it), but the
  // verification will be flagged for manual review before final approval.
  const backHasData = Object.values(backPayload).some(
    v => typeof v === 'string' && v.trim().length > 0
  );
  if (!backHasData) {
    const emptyFieldScores: Record<string, { score: number; passed: boolean; weight: number }> = {};
    for (const [field, config] of Object.entries(FIELD_WEIGHTS)) {
      emptyFieldScores[field] = { score: 0, passed: false, weight: config.weight };
    }

    // Check document expiry from front OCR only
    const frontExpiry = extractFrontField(frontOcr, 'expiry_date');
    const documentExpired = frontExpiry ? isExpired(frontExpiry, '') : false;

    console.log('🔎 ── Cross-Validation: back data empty — REVIEW (barcode unreadable) ──');

    return {
      overall_score: 0.80,  // Between REVIEW (0.75) and PASS (0.92) — flags for manual review
      field_scores: emptyFieldScores,
      has_critical_failure: false,
      document_expired: documentExpired,
      verdict: documentExpired ? 'REJECT' : 'REVIEW',
    };
  }

  // Narrow relief for a checksum-verified French MRZ (Piece C): a near-miss on a
  // critical field — both sides present and still partially similar, the signature
  // of recto OCR noise — routes to REVIEW instead of a hard reject, so a human
  // adjudicates against the MRZ rather than auto-rejecting a genuine user.
  //
  // This is deliberately NOT a trust escalation. Valid MRZ check digits only prove
  // the zone transcribed self-consistently; a forger can print a self-consistent
  // fake. So the relief never applies to a genuine mismatch (score below the
  // near-miss floor), a missing critical field, or a broadly inconsistent document
  // (overall score below REVIEW) — those keep hard-rejecting exactly as before.
  const backIsFrenchMrz = !!(
    back.mrz_result &&
    (back.mrz_result as { source?: string }).source === 'french-mrz' &&
    back.mrz_result.checksums_valid
  );

  const fieldScores: Record<string, { score: number; passed: boolean; weight: number }> = {};
  let hasCriticalFailure = false;
  let frenchMrzNearMiss = false;
  let matchedWeight = 0;   // sum of weights for fields present on both sides
  let weightedScore = 0;   // sum of (score * weight) for matched fields

  console.log('🔎 ── Cross-Validation Start ──────────────────────');

  for (const [field, config] of Object.entries(FIELD_WEIGHTS)) {
    const frontValue = extractFrontField(frontOcr, field);
    const backValue = extractBackField(backPayload, field);

    const bothPresent = frontValue.trim().length > 0 && backValue.trim().length > 0;

    if (!bothPresent && !config.critical) {
      // Non-critical field missing on one side — skip, don't penalize
      fieldScores[field] = { score: 0, passed: false, weight: config.weight };
      console.log(`⏭️  ${field} (w=${config.weight}, critical=false): SKIPPED (missing on ${!frontValue.trim() ? 'front' : 'back'})`);
      console.log(`     front: ${describeFieldForLog(field, frontValue)} | back: ${describeFieldForLog(field, backValue)}`);
      continue;
    }

    // Critical fields MUST be present on both sides — missing = failure
    const comparator = COMPARATORS[field];
    const score = comparator ? comparator(frontValue, backValue) : 0;
    const passed = score >= config.passThreshold;

    fieldScores[field] = { score, passed, weight: config.weight };
    matchedWeight += config.weight;
    weightedScore += score * config.weight;

    if (config.critical && !passed) {
      // A French-MRZ near-miss (both present, still partially similar) is eligible
      // for REVIEW; anything else — a genuine mismatch, a missing field, or any
      // non-French source — is a hard critical failure, unchanged from before.
      const isNearMiss = backIsFrenchMrz && bothPresent && score >= CRITICAL_NEARMISS_FLOOR;
      if (isNearMiss) {
        frenchMrzNearMiss = true;
      } else {
        hasCriticalFailure = true;
      }
    }

    const status = passed ? '✅' : (config.critical ? '❌ CRITICAL' : '⚠️');
    console.log(`${status} ${field} (w=${config.weight}, critical=${config.critical}): score=${score.toFixed(3)}, passed=${passed}`);
    console.log(`     front: ${describeFieldForLog(field, frontValue)} | back: ${describeFieldForLog(field, backValue)}`);
  }

  // ── DL Number Format Validation (weight 0 — supplementary signal) ──
  const frontIdNumber = extractFrontField(frontOcr, 'id_number');
  const issuingCountry = (frontOcr.issuing_country as string) || null;
  // Try to detect issuing state from address or other OCR fields
  const issuingState = (frontOcr.issuing_state as string) || null;
  const dlValidation: DlValidationResult = validateDlNumber(frontIdNumber, issuingCountry, issuingState);

  if (dlValidation.verdict !== 'SKIP') {
    const dlIcon = dlValidation.verdict === 'PASS' ? '✅' : dlValidation.verdict === 'FAIL' ? '⚠️' : '🔍';
    console.log(`${dlIcon} dl_format_validation (w=0, supplementary): verdict=${dlValidation.verdict}`);
    console.log(`     id_number: present=${!!frontIdNumber}, length=${frontIdNumber?.length ?? 0} | detail: ${dlValidation.detail}`);
  }

  // ── Address Validation (weight 0 — supplementary signal) ──
  const frontAddress = extractFrontField(frontOcr, 'address');
  const backAddress = extractBackField(backPayload, 'address');
  let addressValidation: CrossValidationResult['address_validation'] = undefined;

  if (frontAddress.trim() && backAddress.trim()) {
    const addrScore = compareAddress(frontAddress, backAddress);
    const addrVerdict = addrScore >= 0.70 ? 'PASS' as const
      : addrScore >= 0.40 ? 'REVIEW' as const
      : 'FAIL' as const;
    addressValidation = {
      score: Math.round(addrScore * 100) / 100,
      verdict: addrVerdict,
      front_address: frontAddress,
      back_address: backAddress,
    };
    const addrIcon = addrVerdict === 'PASS' ? '✅' : addrVerdict === 'REVIEW' ? '🔍' : '⚠️';
    console.log(`${addrIcon} address_validation (w=0, supplementary): score=${addrScore.toFixed(3)}, verdict=${addrVerdict}`);
    console.log(`     front: ${describeFieldForLog('address', frontAddress)} | back: ${describeFieldForLog('address', backAddress)}`);
  }

  // Normalize score: only count fields that were actually compared
  const overallScore = matchedWeight > 0
    ? Math.round((weightedScore / matchedWeight) * 100) / 100
    : 0;

  // Check document expiry
  const frontExpiry = extractFrontField(frontOcr, 'expiry_date');
  const backExpiry = extractBackField(backPayload, 'expiry_date');
  const documentExpired = isExpired(frontExpiry, backExpiry);

  // Determine verdict. A hard critical failure, an expired document, or a broadly
  // inconsistent document (below REVIEW) all REJECT — unchanged, and unaffected by
  // the French-MRZ source. The near-miss relief only moves a would-be PASS to REVIEW.
  let verdict: 'PASS' | 'REVIEW' | 'REJECT';
  if (hasCriticalFailure || documentExpired || overallScore < THRESHOLD_REVIEW) {
    verdict = 'REJECT';
  } else if (overallScore >= THRESHOLD_PASS) {
    verdict = 'PASS';
  } else {
    verdict = 'REVIEW';
  }

  // A French-MRZ near-miss on a critical field (e.g. a single OCR character on the
  // recto id number) can leave the weighted score high enough to clear PASS. Route
  // it to REVIEW so a human adjudicates against the MRZ rather than auto-approving.
  if (frenchMrzNearMiss && verdict === 'PASS') {
    verdict = 'REVIEW';
  }

  // DL format nudge: if format validation FAILED and we're borderline PASS, nudge to REVIEW
  if (dlValidation.verdict === 'FAIL' && verdict === 'PASS' && overallScore < THRESHOLD_PASS + 0.05) {
    verdict = 'REVIEW';
    console.log('⚠️  DL format validation FAIL nudged verdict from PASS → REVIEW');
  }

  console.log('🔎 ── Cross-Validation Result ─────────────────────');
  console.log(`   Matched weight: ${matchedWeight.toFixed(2)} / 1.00 (${Object.keys(fieldScores).filter(f => fieldScores[f].score > 0 || FIELD_WEIGHTS[f]?.critical).length} fields compared)`);
  console.log(`   Overall score: ${overallScore} (PASS >= ${THRESHOLD_PASS}, REVIEW >= ${THRESHOLD_REVIEW})`);
  console.log(`   Critical failure: ${hasCriticalFailure}, Document expired: ${documentExpired}`);
  console.log(`   Verdict: ${verdict}`);
  console.log('🔎 ────────────────────────────────────────────────');

  return {
    overall_score: overallScore,
    field_scores: fieldScores,
    has_critical_failure: hasCriticalFailure,
    document_expired: documentExpired,
    verdict,
    dl_format_validation: dlValidation.verdict !== 'SKIP' ? dlValidation : undefined,
    address_validation: addressValidation,
  };
}
