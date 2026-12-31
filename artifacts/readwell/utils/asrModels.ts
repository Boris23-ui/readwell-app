import type { AppLanguageCode } from '@/i18n';
import type { TinyAsrModelArchiveSpec } from '@/modules/readwell-tinyasr';

export const TINYASR_HF_REVISION = '0b8ad96c026b90e3d47e20fa2b3d7b0c87a68239';
export const TINYASR_MODELS_BASE_URL =
  `https://huggingface.co/TelegramMessenger/TinyASR/resolve/${TINYASR_HF_REVISION}/models`;

export type TinyAsrArchiveId =
  | 'en-ru-uk'
  | 'en-es-it-pt'
  | 'fr-de'
  | 'ar'
  | 'zh'
  | 'ja';

export interface AsrModelCatalogEntry extends TinyAsrModelArchiveSpec {
  gzFileName: string;
}

export const SILERO_VAD_ARCHIVE: AsrModelCatalogEntry = {
  id: 'silero_vad',
  fileName: 'silero_vad.onnx',
  gzFileName: 'silero_vad.onnx.gz',
  url: `${TINYASR_MODELS_BASE_URL}/silero_vad.onnx.gz`,
  compressedBytes: 1_936_861,
  sha256: '4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13',
};

export const TINYASR_MODEL_ARCHIVES: Record<TinyAsrArchiveId, AsrModelCatalogEntry> = {
  'en-ru-uk': {
    id: 'en-ru-uk',
    fileName: 'en-ru-uk.tzf',
    gzFileName: 'en-ru-uk.tzf.gz',
    url: `${TINYASR_MODELS_BASE_URL}/en-ru-uk.tzf.gz`,
    compressedBytes: 33_400_935,
    sha256: '5215d4e6c90b9c119f1267862d83833ba5b6ea9c28c5df4ebefe4265e26f2f53',
  },
  'en-es-it-pt': {
    id: 'en-es-it-pt',
    fileName: 'en-es-it-pt.tzf',
    gzFileName: 'en-es-it-pt.tzf.gz',
    url: `${TINYASR_MODELS_BASE_URL}/en-es-it-pt.tzf.gz`,
    compressedBytes: 32_201_841,
    sha256: '7f2dcfcf16abd076769291aff538afa48ae08697c1ec69b90c7b9896f28b2e20',
  },
  'fr-de': {
    id: 'fr-de',
    fileName: 'fr-de.tzf',
    gzFileName: 'fr-de.tzf.gz',
    url: `${TINYASR_MODELS_BASE_URL}/fr-de.tzf.gz`,
    compressedBytes: 32_274_593,
    sha256: 'bad824503ae2250abab9004e36e863746e540209e01200a2294314e185a6b226',
  },
  ar: {
    id: 'ar',
    fileName: 'ar.tzf',
    gzFileName: 'ar.tzf.gz',
    url: `${TINYASR_MODELS_BASE_URL}/ar.tzf.gz`,
    compressedBytes: 31_288_180,
    sha256: 'ab77dcb6a17fd2b4b0d0ecf1534f6b1147ab28dbabcd6e5a4c4340bdd5eeb4e3',
  },
  zh: {
    id: 'zh',
    fileName: 'zh.tzf',
    gzFileName: 'zh.tzf.gz',
    url: `${TINYASR_MODELS_BASE_URL}/zh.tzf.gz`,
    compressedBytes: 37_248_428,
    sha256: '533cd1ccf30fc6f4e0308dfa81f80f0323bacc51a927c1850a24e7a8e176bb59',
  },
  ja: {
    id: 'ja',
    fileName: 'ja.tzf',
    gzFileName: 'ja.tzf.gz',
    url: `${TINYASR_MODELS_BASE_URL}/ja.tzf.gz`,
    compressedBytes: 38_764_152,
    sha256: 'a45ae9ceefd835f445129186d305162ee40a2c7603b2c8bd762e4a51cbb303d7',
  },
};

export const APP_LANG_TO_TINYASR: Record<
  AppLanguageCode,
  { archiveId: TinyAsrArchiveId; tinyasrLang: string }
> = {
  en: { archiveId: 'en-ru-uk', tinyasrLang: 'en' },
  ru: { archiveId: 'en-ru-uk', tinyasrLang: 'ru' },
  es: { archiveId: 'en-es-it-pt', tinyasrLang: 'es' },
  it: { archiveId: 'en-es-it-pt', tinyasrLang: 'it' },
  pt: { archiveId: 'en-es-it-pt', tinyasrLang: 'pt' },
  fr: { archiveId: 'fr-de', tinyasrLang: 'fr' },
  de: { archiveId: 'fr-de', tinyasrLang: 'de' },
  ar: { archiveId: 'ar', tinyasrLang: 'ar' },
  zh: { archiveId: 'zh', tinyasrLang: 'zh-Hans' },
  ja: { archiveId: 'ja', tinyasrLang: 'ja' },
};

export interface ResolvedAsrModel {
  appLanguage: AppLanguageCode;
  tinyasrLang: string;
  model: AsrModelCatalogEntry;
  vad: AsrModelCatalogEntry;
  totalDownloadBytes: number;
}

export function resolveAsrModelForLanguage(lang: AppLanguageCode): ResolvedAsrModel {
  const mapping = APP_LANG_TO_TINYASR[lang] ?? APP_LANG_TO_TINYASR.en;
  const model = TINYASR_MODEL_ARCHIVES[mapping.archiveId];
  return {
    appLanguage: lang in APP_LANG_TO_TINYASR ? lang : 'en',
    tinyasrLang: mapping.tinyasrLang,
    model,
    vad: SILERO_VAD_ARCHIVE,
    totalDownloadBytes: model.compressedBytes + SILERO_VAD_ARCHIVE.compressedBytes,
  };
}

export function formatMegabytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0.0';
  return (bytes / 1_000_000).toFixed(1);
}

/**
 * Lightweight script-based detector for choosing the right TinyASR language
 * on a reading passage. Falls back to the reader's active UI language for
 * Latin-script text (en/es/fr/de/it/pt).
 */
export function detectPassageLanguage(
  text: string,
  fallback: AppLanguageCode,
): AppLanguageCode {
  if (!text || !text.trim()) return fallback;
  let kanaCount = 0;
  let hanCount = 0;
  let arabicCount = 0;
  let cyrillicCount = 0;
  let latinCount = 0;

  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    if ((code >= 0x3040 && code <= 0x309f) || (code >= 0x30a0 && code <= 0x30ff)) {
      kanaCount += 1;
    } else if (code >= 0x4e00 && code <= 0x9fff) {
      hanCount += 1;
    } else if (code >= 0x0600 && code <= 0x06ff) {
      arabicCount += 1;
    } else if (code >= 0x0400 && code <= 0x04ff) {
      cyrillicCount += 1;
    } else if (
      (code >= 0x0041 && code <= 0x005a) ||
      (code >= 0x0061 && code <= 0x007a) ||
      (code >= 0x00c0 && code <= 0x024f)
    ) {
      latinCount += 1;
    }
  }

  const cjkTotal = kanaCount + hanCount;
  const maxScript = Math.max(cjkTotal, arabicCount, cyrillicCount, latinCount);
  if (maxScript === 0) return fallback;

  if (kanaCount >= 2 || (cjkTotal === maxScript && kanaCount > 0)) {
    return 'ja';
  }
  if (cjkTotal === maxScript && hanCount >= 2) {
    return 'zh';
  }
  if (arabicCount === maxScript && arabicCount >= 2) {
    return 'ar';
  }
  if (cyrillicCount === maxScript && cyrillicCount >= 2) {
    return 'ru';
  }
  return fallback;
}
