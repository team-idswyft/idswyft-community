/**
 * Regression tests for the French 2021 CNI verso MRZ path on the back document.
 *
 * Context: a French 2021 CNI carries its machine-readable zone (TD1) as printed
 * text on the verso, not as a barcode. Before the PaddleOCR-on-back fix the engine
 * read the verso with Tesseract, whose character whitelist omits the MRZ filler
 * '<', so the MRZ never parsed. Worse, Tesseract grabbed the word "IDENTITE" from
 * "CARTE NATIONALE D'IDENTITE" and the back scanner reported it as an id_number,
 * faking a PDF417 barcode. That phantom id reached cross-validation and mismatched
 * the recto's real number, hard-rejecting genuine users.
 *
 * These tests pin the cross-validation behaviour, using the real identity captured
 * from the staging engine (LEFEBVRE / 4LPARD0AP). The pure cross-validator and the
 * gates run without the ML stack, so they are the regression surface for the fix.
 * The engine OCR change itself is validated on staging (re-probe + benchmark).
 */
import { describe, it, expect } from 'vitest';
import { crossValidate } from '../cross-validator/engine.js';
import { evaluateGate2 } from '../gates/gate2-backDocument.js';
import { evaluateGate3 } from '../gates/gate3-crossValidation.js';
import type { FrontExtractionResult, BackExtractionResult } from '@idswyft/shared';

// Recto (photo side) of a genuine 2021 CNI as the engine's PaddleOCR reads it:
// printed identity fields, no MRZ on the recto.
function recto(overrides: Partial<Record<string, unknown>> = {}): FrontExtractionResult {
  return {
    ocr: {
      full_name: 'JEAN PIERRE LEFEBVRE',
      date_of_birth: '1952-01-08',
      id_number: '4LPARD0AP',
      expiry_date: '2033-06-16',
      nationality: 'FRA',
      issuing_country: 'FR',
      ...overrides,
    },
    face_embedding: null,
    face_confidence: 0.9,
    ocr_confidence: 0.94,
    mrz_from_front: null,
  } as unknown as FrontExtractionResult;
}

// Verso as the engine returns it TODAY: Tesseract fabricates id_number "IDENTITE"
// and fakes a PDF417 barcode; the TD1 MRZ never parses.
function versoTodayPhantom(): BackExtractionResult {
  return {
    qr_payload: {
      first_name: '', last_name: '', full_name: '',
      date_of_birth: '', id_number: 'IDENTITE', expiry_date: '',
      nationality: '', address: '',
    },
    mrz_result: null,
    barcode_format: 'PDF417',
    raw_barcode_data: 'REPUBLIQUE FRANCAISE ... IDENTITE',
  } as unknown as BackExtractionResult;
}

// Verso as the engine returns it AFTER the fix: PaddleOCR reads the TD1 MRZ, check
// digits validate, fields come from the MRZ, and the source is marked french-mrz.
function versoFixed(fieldOverrides: Record<string, string> = {}): BackExtractionResult {
  const fields: Record<string, string> = {
    document_number: '4LPARD0AP',
    last_name: 'LEFEBVRE',
    first_name: 'JEAN PIERRE',
    full_name: 'JEAN PIERRE LEFEBVRE',
    date_of_birth: '1952-01-08',
    expiry_date: '2033-06-16',
    nationality: 'FRA',
    issuing_country: 'FRA',
    ...fieldOverrides,
  };
  return {
    qr_payload: {
      first_name: fields.first_name, last_name: fields.last_name,
      full_name: fields.full_name, date_of_birth: fields.date_of_birth,
      id_number: fields.document_number, expiry_date: fields.expiry_date,
      nationality: fields.nationality, address: '',
    },
    mrz_result: {
      raw_lines: [
        'IDFRA4LPARD0AP5<<<<<<<<<<<<<<<',
        '5201086M3306161FRA<<<<<<<<<<<0',
        'LEFEBVRE<<JEAN<PIERRE<<<<<<<<<',
      ],
      fields,
      checksums_valid: true,
      source: 'french-mrz',
    },
    barcode_format: 'MRZ_TD1',
    raw_barcode_data: null,
  } as unknown as BackExtractionResult;
}

describe('French 2021 CNI verso — cross-validation', () => {
  it('status quo: phantom "IDENTITE" back hard-rejects a genuine recto', () => {
    const xval = crossValidate(recto(), versoTodayPhantom());
    expect(xval.has_critical_failure).toBe(true);
    expect(xval.verdict).toBe('REJECT');
    expect(evaluateGate3(xval).passed).toBe(false);
  });

  it('fixed + matching MRZ: genuine user PASSES Gate 2 and cross-validation', () => {
    const back = versoFixed();
    // Non-US doc with a valid MRZ passes Gate 2 without a barcode.
    expect(evaluateGate2(back, recto(), 'FR').passed).toBe(true);
    const xval = crossValidate(recto(), back);
    expect(xval.has_critical_failure).toBe(false);
    expect(xval.verdict).toBe('PASS');
    expect(evaluateGate3(xval).passed).toBe(true);
  });

  it('French MRZ + near-miss recto id_number (OCR noise): REVIEW, not REJECT', () => {
    // Recto OCR misreads one character of the printed number (O for 0); the verso
    // MRZ is checksum-clean. compareIdNumber returns 0.5 (above the near-miss floor),
    // so this must route to REVIEW, not hard-reject a genuine user.
    const xval = crossValidate(recto({ id_number: '4LPARDOAP' }), versoFixed());
    expect(xval.field_scores.id_number.passed).toBe(false); // critical field failed to match exactly
    expect(xval.has_critical_failure).toBe(false);          // but a near-miss is not a hard failure
    expect(xval.verdict).toBe('REVIEW');
    expect(evaluateGate3(xval).passed).toBe(true);
  });

  it('SECURITY: French MRZ + wholesale different identity still hard-REJECTS', () => {
    // A valid MRZ is not authentication — a forger can print a self-consistent fake.
    // A back MRZ carrying a completely different identity than the recto must NOT be
    // downgraded to REVIEW; every critical field is a genuine mismatch (score 0).
    const xval = crossValidate(
      recto({ id_number: 'XK12', full_name: 'MARIE CURIE', date_of_birth: '1900-12-31' }),
      versoFixed(),
    );
    expect(xval.has_critical_failure).toBe(true);
    expect(xval.verdict).toBe('REJECT');
    expect(evaluateGate3(xval).passed).toBe(false);
  });

  it('SECURITY: French MRZ + missing recto id_number still hard-REJECTS', () => {
    // A critical field present on only one side is never a near-miss — it hard-rejects.
    const xval = crossValidate(recto({ id_number: '' }), versoFixed());
    expect(xval.has_critical_failure).toBe(true);
    expect(xval.verdict).toBe('REJECT');
  });

  it('French MRZ source still REJECTS an expired document', () => {
    const xval = crossValidate(
      recto({ expiry_date: '2010-01-01' }),
      versoFixed({ expiry_date: '2010-01-01' }),
    );
    expect(xval.document_expired).toBe(true);
    expect(xval.verdict).toBe('REJECT');
    expect(evaluateGate3(xval).passed).toBe(false);
  });

  it('non-French MRZ source keeps hard REJECT on a critical mismatch (unchanged)', () => {
    // Same shape but WITHOUT the french-mrz marker: behaviour must be byte-identical
    // to today — a critical mismatch hard-rejects.
    const back = versoFixed({ document_number: 'ZZZZZZZZZ' });
    (back.mrz_result as unknown as { source?: string }).source = undefined;
    const xval = crossValidate(recto(), back);
    expect(xval.has_critical_failure).toBe(true);
    expect(xval.verdict).toBe('REJECT');
  });
});
