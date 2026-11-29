// Logger
export { logger, configureSharedLogger } from './utils/logger.js';
export type { SharedLogger } from './utils/logger.js';

// Encryption
export { encryptSecret, decryptSecret, maskApiKey } from './utils/encryption.js';

// Sentry scrubbing — used by both backend and engine instrument.ts
export { scrubSentryEvent, redactPII, scrubText, PII_FIELDS } from './utils/sentryScrub.js';

// Core types
export type { OCRData, DocumentType } from './types/index.js';

// Face recognition types
export type { FaceBufferDetectionResult } from './types/faceRecognition.js';

// Provider types
export type { OCRProvider, FaceMatchingProvider, LivenessProvider, ProviderConfig } from './providers/types.js';

// Liveness
export { EnhancedHeuristicProvider } from './providers/liveness/EnhancedHeuristicProvider.js';
export { verifyHeadTurnLiveness } from './providers/liveness/HeadTurnVerifier.js';
export type { HeadTurnLivenessResult, FaceDetectionService } from './providers/liveness/HeadTurnVerifier.js';
export { createLivenessProvider } from './providers/liveness/index.js';

// Tampering
export { SharpTamperDetector } from './providers/tampering/SharpTamperDetector.js';
export type { TamperDetectionResult, TamperDetectionDetails } from './providers/tampering/SharpTamperDetector.js';
export { FrequencyAnalyzer } from './providers/tampering/FrequencyAnalyzer.js';
export type { FrequencyAnalysisResult } from './providers/tampering/FrequencyAnalyzer.js';
export { DocumentZoneValidator, DOCUMENT_LAYOUTS } from './providers/tampering/DocumentZoneValidator.js';
export type { BoundingBox as ZoneBoundingBox, ZoneValidationResult } from './providers/tampering/DocumentZoneValidator.js';

// Deepfake
export { OnnxDeepfakeDetector } from './providers/deepfake/OnnxDeepfakeDetector.js';
export type { DeepfakeDetectionResult } from './providers/deepfake/OnnxDeepfakeDetector.js';
export { createDeepfakeDetector } from './providers/deepfake/index.js';

// OCR — Document classification
export { classifyDocument } from './providers/ocr/DocumentClassifier.js';
export type { ClassificationResult } from './providers/ocr/DocumentClassifier.js';

// OCR
export { STATE_DL_FORMATS } from './providers/ocr/dlFormats.js';
export {
  INTERNATIONAL_ID_FORMATS,
  INTERNATIONAL_HEADER_NOISE,
  GENERIC_EU_FORMATS,
  getCountryFormat,
  getGenericEUFormat,
  validateIdNumber,
} from './providers/ocr/internationalIdFormats.js';
export { decodeUkDlNumber, applyUkDlCrossCheck, findUkDlNumber, normalizeUkDlNumber, isLikelyUkDl, findDatesInText, UK_DL_NUMBER_RE } from './providers/ocr/ukDlNumber.js';
export { findSpacedDmyDates, normalizeCommaSeparatedNames, isFrenchIdDocument } from './providers/ocr/frenchParsing.js';
export { readMrzFromText, normalizeMrzLine, fitLineVariants, cleanNameLine, MAX_PARSES_PER_CALL } from './providers/ocr/mrzReader.js';
export type { MrzReading, MrzFieldReading, FieldCheck, ParseBudget } from './providers/ocr/mrzReader.js';
export { mergeMrzIntoOcr, capUncheckedConfidences, readPrintedZone, normalizeName, SURE_CONFIDENCE, UNCHECKED_CONFIDENCE } from './providers/ocr/mrzMerge.js';
export type { MergedField, MergedFields, PrintedZone } from './providers/ocr/mrzMerge.js';
export type { UkDlDecoded } from './providers/ocr/ukDlNumber.js';
export type { CountryDocFormat, CountryIdFormat } from './providers/ocr/internationalIdFormats.js';
export {
  extractFieldsWithLLM,
  findLowConfidenceFields,
  mergeLLMResults,
} from './providers/ocr/LLMFieldExtractor.js';
export type { LLMProviderConfig, LLMExtractionRequest } from './providers/ocr/LLMFieldExtractor.js';
export { OpenAIProvider } from './providers/ocr/OpenAIProvider.js';

// Verification models
export {
  RejectionReason,
  VerificationStatus,
  FrontExtractionResultSchema,
  BackExtractionResultSchema,
  CrossValidationResultSchema,
  LiveCaptureResultSchema,
  FaceMatchResultSchema,
  VoiceMatchResultSchema,
  GateResultSchema,
  FLOW_PRESETS,
  applyPassportOverride,
} from './verification/models/schemas.js';
export type {
  FrontExtractionResult,
  BackExtractionResult,
  CrossValidationResult,
  LiveCaptureResult,
  FaceMatchResult,
  VoiceMatchResult,
  GateResult,
  SessionState,
  AgeEstimationResult,
  VelocityAnalysisResult,
  VelocityFlag,
  GeoAnalysisResult,
  GeoRiskFlag,
  VerificationStatusType,
  RejectionReasonType,
  AMLScreeningSessionResult,
  FlowConfig,
  VerificationMode,
} from './verification/models/schemas.js';

export { HeadTurnLivenessMetadataSchema, AnalysisFrameSchema } from './verification/models/headTurnLivenessSchema.js';
export type { HeadTurnLivenessMetadata, AnalysisFrame } from './verification/models/headTurnLivenessSchema.js';
