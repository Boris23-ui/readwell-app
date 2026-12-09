import { Book, PdfPage, Segment } from '@/types';

export type BookBlockType =
  | 'heading'
  | 'subheading'
  | 'callout'
  | 'quote'
  | 'list-item'
  | 'divider'
  | 'paragraph';

export type CalloutKind = 'definition' | 'theorem' | 'example' | 'note';

export interface BookBlock {
  id: string;
  type: BookBlockType;
  text: string;
  /** Label for callouts, e.g. "DEFINITION 1", "THEOREM", "EXAMPLE 2" */
  label?: string;
  calloutKind?: CalloutKind;
  /** Bullet or number marker for list items, e.g. "1.", "•", "(a)" */
  marker?: string;
  /** Optional quote attribution */
  attribution?: string;
  /** True for the first body paragraph of a section or right after a heading */
  isOpeningParagraph?: boolean;
  /** 1-based sequential paragraph index among prose paragraphs in the section */
  paragraphNumber?: number;
}

const ABBREVIATIONS_REGEX = /\b(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|Fig|Figs|Eq|Eqs|Ch|Sec|Vol|No|vs|etc|al|e\.g|i\.e|U\.S|D\.C)\.$/i;

const SCENE_BREAK_REGEX = /^\s*(?:\*\s*\*\s*\*+|-{3,}|—{2,}|•\s*•\s*•+|❖+|❦+|✦(?:\s*✦)*)\s*$/;

const MARKDOWN_HEADING_REGEX = /^(#{1,6})\s+(.+?)\s*#*$/;

const MAJOR_HEADING_REGEX =
  /^(?:(?:CHAPTER|PART|UNIT|MODULE|APPENDIX|BOOK|SECTION)\s+(?:[IVXLCDM]+|\d+|[A-Z])(?:\s*[:.—–-]\s*|\s+).{0,95}|(?:CHAPTER|PART|PROLOGUE|EPILOGUE|INTRODUCTION|PREFACE|FOREWORD|AFTERWORD|ABSTRACT|EXECUTIVE\s+SUMMARY|SUMMARY|CONCLUSION|CONCLUSIONS|RECOMMENDATIONS|REFERENCES|BIBLIOGRAPHY|ACKNOWLEDGEMENTS|ACKNOWLEDGMENTS|GLOSSARY|INDEX|CONTENTS|TABLE\s+OF\s+CONTENTS)(?:\s+[IVXLCDM\d]+)?(?:\s*[:—–-]\s*[A-Z0-9][^.!?]{1,95})?)$/i;

const ALL_CAPS_HEADING_REGEX =
  /^[A-Z0-9][A-Z0-9\s:&/,'’—–()-]{4,95}$/;

const NUMBERED_SUBHEADING_REGEX =
  /^(\d{1,2}(?:\.\d{1,2}){1,3}|\d{1,2}\.)\s+([A-Z][A-Za-z0-9\s,&/():'’—–-]{2,88})$/;

const CALLOUT_PREFIX_REGEX =
  /^((?:DEFINITION|THEOREM|LEMMA|COROLLARY|PROPOSITION|AXIOM|EXAMPLE|EXERCISE|PROOF|REMARK|NOTE|KEY\s+CONCEPT|KEY\s+TAKEAWAY|KEY\s+FINDING|PRINCIPLE)(?:(?:\s+\d+(?:\.\d+)*(?:\s*\([^)]{1,45}\))?\s*(?:[:.—–-]\s*|\s+))|(?:\s*\([^)]{1,45}\))?\s*[:.—–-]\s*))(.+)$/i;

const LIST_ITEM_PREFIX_REGEX =
  /^(?:([•●▪▸*-]|\d{1,2}\.|[a-z]\)|\([a-z0-9]{1,3}\)|[ivx]{1,4}\.)\s+)(.+)$/i;

const VALID_LOWER_ROMAN_FOLIO_REGEX =
  /^(?:x{0,3}(?:ix|iv|v?i{1,3})|x{1,3}(?:v|ix|iv)?)$/;

const STANDALONE_PAGE_NUMBER_REGEX =
  /^\s*(?:page\s+\d+(?:\s+of\s+\d+)?|[-–—]?\s*\d{1,4}\s*[-–—]?)\s*$/i;

const RUNNING_HEADER_TRAILING_FOLIO_REGEX =
  /^.{5,120}?(?:\s*(?:\.\s*){2,}|\s*…+\s*|\s{3,})(\d{1,4}|[ivxlcdm]{1,8})\s*$/i;

const RUNNING_HEADER_LEADING_FOLIO_REGEX =
  /^(\d{1,4}|[ivxlc]{1,7})(?:\s{2,}|\s+[|•—–]\s+)[A-Z][^.!?]{4,100}$/;

function isStandalonePageFolio(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed) return false;
  if (STANDALONE_PAGE_NUMBER_REGEX.test(trimmed)) return true;
  // Lowercase Roman numeral page folios (i, ii, iii, iv, v, vi, vii, viii, ix, x, xii...)
  if (/^[ivxlc]{1,7}$/.test(trimmed) && VALID_LOWER_ROMAN_FOLIO_REGEX.test(trimmed)) {
    return true;
  }
  return false;
}

function isRunningHeaderCandidate(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed || trimmed.length > 130) return false;
  const trailing = trimmed.match(RUNNING_HEADER_TRAILING_FOLIO_REGEX);
  if (trailing) {
    const folio = trailing[1];
    if (/^\d+$/.test(folio) || VALID_LOWER_ROMAN_FOLIO_REGEX.test(folio.toLowerCase())) {
      return true;
    }
  }
  const leading = trimmed.match(RUNNING_HEADER_LEADING_FOLIO_REGEX);
  if (leading) {
    const folio = leading[1];
    if (/^\d+$/.test(folio) || VALID_LOWER_ROMAN_FOLIO_REGEX.test(folio.toLowerCase())) {
      return true;
    }
  }
  return false;
}

function isAllCapsHeading(line: string): boolean {
  const trimmed = line.trim();
  if (!ALL_CAPS_HEADING_REGEX.test(trimmed)) return false;
  if (/[a-z]/.test(trimmed) || /[.!?]$/.test(trimmed)) return false;
  const letters = trimmed.match(/[A-Z]/g);
  const words = trimmed.split(/\s+/).filter(Boolean);
  return Boolean(letters && letters.length >= 4 && words.length >= 1 && words.length <= 14);
}

function isNumberedSubheading(line: string): boolean {
  const trimmed = line.trim();
  if (/[.!?]$/.test(trimmed)) return false;
  const match = trimmed.match(NUMBERED_SUBHEADING_REGEX);
  if (!match) return false;
  const marker = match[1];
  const rest = match[2].trim();
  // Multi-level numbering (1.1, 2.3.1) is always a section subheading when lacking a trailing period
  if (marker.includes('.') && !marker.endsWith('.')) return true;
  // Single-level "1. Heading Title": treat as heading when concise (<= 10 words) and lacking finite verb clause punctuation
  const words = rest.split(/\s+/).filter(Boolean);
  return words.length >= 1 && words.length <= 10 && !/[,;]$/.test(rest);
}

function isStandaloneTitleHeading(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed || trimmed.length > 88) return false;
  if (/[.!?,;:)”"’'\]]$/.test(trimmed) || /[.!?]/.test(trimmed) || /["“”]/.test(trimmed)) {
    return false;
  }
  if (!/^[A-Z0-9]/.test(trimmed)) return false;
  const words = trimmed.split(/\s+/).filter(Boolean);
  if (words.length < 1 || words.length > 12) return false;
  const contentWords = words.filter(w => w.length > 3);
  const capitalizedContent = contentWords.filter(w => /^[A-Z0-9]/.test(w));
  if (words.length <= 6) {
    // Avoid treating a short lowercase sentence fragment ("form a systemic vision of") as a title
    return contentWords.length === 0 || capitalizedContent.length >= Math.ceil(contentWords.length * 0.5);
  }
  return contentWords.length > 0 && capitalizedContent.length >= Math.ceil(contentWords.length * 0.6);
}

function isStructuralHeadingOrBreak(line: string): boolean {
  const trimmed = line.trim();
  return (
    SCENE_BREAK_REGEX.test(trimmed) ||
    MARKDOWN_HEADING_REGEX.test(trimmed) ||
    MAJOR_HEADING_REGEX.test(trimmed) ||
    isAllCapsHeading(trimmed) ||
    isNumberedSubheading(trimmed) ||
    isStandaloneTitleHeading(trimmed) ||
    CALLOUT_PREFIX_REGEX.test(trimmed) ||
    LIST_ITEM_PREFIX_REGEX.test(trimmed)
  );
}

/**
 * Removes isolated PDF running headers/footers (e.g. "Introduction—Big Data... vii")
 * while keeping actual Table of Contents sections intact (where 3+ lines carry leader folios).
 */
export function stripIsolatedRunningHeaders(units: string[]): string[] {
  const candidateIndices: number[] = [];
  for (let i = 0; i < units.length; i++) {
    if (isRunningHeaderCandidate(units[i])) {
      candidateIndices.push(i);
    }
  }
  if (candidateIndices.length === 0 || candidateIndices.length >= 3) {
    return units;
  }
  const dropSet = new Set(candidateIndices);
  return units.filter((_, idx) => !dropSet.has(idx));
}

/**
 * Rejoins sentences and paragraphs that were split across PDF page boundaries
 * (e.g. "...in decision-making automation" + "in the smart economy, using examples...").
 */
export function stitchBrokenParagraphs(units: string[]): string[] {
  if (units.length <= 1) return units;
  const stitched: string[] = [];

  for (const rawUnit of units) {
    const unit = rawUnit.trim();
    if (!unit) continue;

    if (stitched.length === 0) {
      stitched.push(unit);
      continue;
    }

    const prev = stitched[stitched.length - 1];
    const prevIsStructural = isStructuralHeadingOrBreak(prev) || prev.startsWith('>');
    const currIsStructural = isStructuralHeadingOrBreak(unit) || unit.startsWith('>');

    if (!prevIsStructural && !currIsStructural) {
      const prevEndsWithHyphen = /[a-zA-Z]-$/.test(prev);
      const prevLacksTerminalPunct =
        !/[.!?:;”"’')\]]$/.test(prev) || ABBREVIATIONS_REGEX.test(prev);
      const currStartsLower = /^[a-z]/.test(unit);
      const prevLooksLikeProseSentence =
        prev.split(/\s+/).length >= 10 || /[.!?]/.test(prev);

      if (prevEndsWithHyphen && currStartsLower) {
        stitched[stitched.length - 1] = `${prev.slice(0, -1)}${unit}`;
        continue;
      }
      if (
        prevLacksTerminalPunct &&
        (currStartsLower || /[,—–-]$/.test(prev) || prevLooksLikeProseSentence)
      ) {
        stitched[stitched.length - 1] = `${prev} ${unit}`;
        continue;
      }
    }

    stitched.push(unit);
  }

  return stitched;
}

/**
 * Cleans raw PDF/OCR text artifacts: normalizes newlines, heals hyphenated line wraps,
 * and removes isolated running page number lines.
 */
export function cleanRawBookText(text: string): string {
  return text
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\f/g, '\n\n')
    // Heal word hyphenation across line wraps (e.g. "compre-\nhension" -> "comprehension")
    .replace(/([a-zA-Z]{2,})-[ \t]*\n[ \t]*([a-z]{2,})/g, '$1$2')
    .split('\n')
    .filter(line => !isStandalonePageFolio(line))
    .join('\n')
    .trim();
}

/**
 * Splits a block of prose into individual sentences while respecting common abbreviations
 * and decimal numbers.
 */
export function splitIntoSentences(text: string): string[] {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (!normalized) return [];

  const rawParts = normalized.split(/(?<=[.!?]["”’)]?)\s+(?=[A-Z0-9"“‘(])/);
  const sentences: string[] = [];

  for (const part of rawParts) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    if (
      sentences.length > 0 &&
      ABBREVIATIONS_REGEX.test(sentences[sentences.length - 1])
    ) {
      sentences[sentences.length - 1] = `${sentences[sentences.length - 1]} ${trimmed}`;
    } else {
      sentences.push(trimmed);
    }
  }

  return sentences;
}

/**
 * Breaks a single flattened string (such as a full PDF page where single newlines
 * were previously collapsed into spaces) into distinct structural lines and
 * human-sized prose paragraphs (~45-80 words, 2-3 sentences each).
 */
export function expandFlattenedBlock(rawBlock: string): string[] {
  let block = rawBlock.replace(/\s+/g, ' ').trim();
  if (!block) return [];

  // 1. Separate leading CHAPTER / PART heading glued to a section heading or opening sentence
  // e.g. "CHAPTER 1 The Foundations: Logic and Proofs 1.1 Propositional Logic The rules..."
  block = block.replace(
    /^((?:CHAPTER|PART|UNIT|MODULE)\s+(?:[IVXLCDM]+|\d+)\s+[A-Z][^.!?\n]{2,60}?)\s+(?=\d{1,2}\.\d{1,2}\s+[A-Z])/i,
    '$1\n',
  );

  // 2. Separate leading numbered section subheading glued to the first prose sentence
  // e.g. "1.1 Propositional Logic The rules of logic give..."
  block = block.replace(
    /(^|\n)(\d{1,2}(?:\.\d{1,2}){1,2}\s+[A-Z][A-Za-z0-9\s,&/-]{2,48}?)\s+(?=(?:The|A|An|In|We|To|For|When|If|Let|Suppose|Consider|Because|Since|Every|All|Many|Most|This|These|It|As|By|From|On|With|One|Two|Recall|Note|Here|There|Although|While|However|Modern|Psychologists)\b)/g,
    '$1$2\n',
  );

  // 3. Separate embedded mid-block numbered section headings after a period
  block = block.replace(
    /(?<=[.!?])\s+(?=\d{1,2}\.\d{1,2}(?:\.\d{1,2})?\s+[A-Z][a-z]+)/g,
    '\n',
  );

  // 4. Separate embedded CALLOUT headers (DEFINITION 1, Theorem 2:, Example 1.1, Proof:, etc.)
  block = block.replace(
    /(?<=[.!?])\s+(?=(?:DEFINITION|THEOREM|LEMMA|COROLLARY|PROPOSITION|AXIOM|EXAMPLE|EXERCISE|PROOF|REMARK|Definition|Theorem|Lemma|Corollary|Proposition|Axiom|Example|Exercise|Proof|Remark)(?:\s+\d+(?:\.\d+)*|\s*:))/g,
    '\n',
  );

  // 5. Separate inline numbered or bulleted list items following sentence punctuation
  // e.g. "...are propositions. 1. Washington, D.C., is... 2. Toronto is..."
  block = block.replace(
    /(?<=[.!?:])\s+(?=(?:\d{1,2}\.\s+[A-Z0-9(]|\([a-z0-9]\)\s+[A-Z0-9]|[•●▪]\s+))/g,
    '\n',
  );

  const subLines = block
    .split('\n')
    .map(s => s.trim())
    .filter(Boolean);

  const output: string[] = [];

  for (const line of subLines) {
    // Keep headings, scene breaks, and list items intact as their own units
    if (
      SCENE_BREAK_REGEX.test(line) ||
      MARKDOWN_HEADING_REGEX.test(line) ||
      MAJOR_HEADING_REGEX.test(line) ||
      isAllCapsHeading(line) ||
      isNumberedSubheading(line) ||
      LIST_ITEM_PREFIX_REGEX.test(line)
    ) {
      output.push(line);
      continue;
    }

    // If a line starts with a callout (DEFINITION 1, THEOREM 2, EXAMPLE 1, NOTE:, etc.)
    // and has trailing body prose attached from a flattened PDF page, separate the
    // concise callout statement from the subsequent explanatory prose paragraphs.
    const words = line.split(/\s+/).filter(Boolean);
    if (CALLOUT_PREFIX_REGEX.test(line)) {
      const calloutSentences = splitIntoSentences(line);
      if (calloutSentences.length >= 2 && words.length > 32) {
        const firstSentenceWords = calloutSentences[0].split(/\s+/).length;
        const calloutSentenceCount = firstSentenceWords < 14 && calloutSentences.length >= 3 ? 2 : 1;
        const calloutUnit = calloutSentences.slice(0, calloutSentenceCount).join(' ');
        const trailingProse = calloutSentences.slice(calloutSentenceCount).join(' ');
        output.push(calloutUnit);
        if (trailingProse.trim()) {
          output.push(...expandFlattenedBlock(trailingProse));
        }
        continue;
      }
      output.push(line);
      continue;
    }

    // Preserve real author paragraphs up to 320 words without artificial mid-paragraph chopping.
    // Only split genuine multi-hundred-word unformatted OCR walls.
    if (words.length <= 320) {
      output.push(line);
      continue;
    }

    const sentences = splitIntoSentences(line);
    if (sentences.length < 2) {
      output.push(line);
      continue;
    }

    const targetPerPara = Math.max(3, Math.min(5, Math.ceil(sentences.length / Math.ceil(words.length / 160))));
    let current: string[] = [];
    let currentWords = 0;

    for (const sentence of sentences) {
      current.push(sentence);
      currentWords += sentence.split(/\s+/).length;
      if (current.length >= targetPerPara || currentWords >= 160) {
        output.push(current.join(' '));
        current = [];
        currentWords = 0;
      }
    }

    if (current.length > 0) {
      if (output.length > 0 && currentWords < 15 && !MAJOR_HEADING_REGEX.test(output[output.length - 1])) {
        output[output.length - 1] = `${output[output.length - 1]} ${current.join(' ')}`;
      } else {
        output.push(current.join(' '));
      }
    }
  }

  return output;
}

/**
 * Parses lines within a blank-line-separated chunk so that PDF pages containing
 * single-newline paragraph breaks, headings, definitions, or lists are not
 * flattened into a single run-on wall of text.
 */
function extractParagraphsFromChunk(chunk: string): string[] {
  const lines = chunk
    .split(/\n+/)
    .map(l => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  if (lines.length === 0) return [];
  if (lines.length === 1) {
    return expandFlattenedBlock(lines[0]);
  }

  // Check if the non-structural lines in the chunk are already distinct full-sentence
  // paragraphs separated by single newlines (even if the chunk starts with a short heading).
  const isStructuralUnit = (l: string) => isStructuralHeadingOrBreak(l);

  const proseLines = lines.filter(l => !isStructuralUnit(l));
  const longProseLines = proseLines.filter(l => l.split(/\s+/).length >= 8);
  const terminalProseLines = longProseLines.filter(l => /[.!?”’"')]$/.test(l));
  const hasUnwrappedLineWidth = proseLines.some(l => l.length >= 75);

  if (
    proseLines.length >= 2 &&
    longProseLines.length === proseLines.length &&
    terminalProseLines.length >= Math.ceil(proseLines.length * 0.7) &&
    (hasUnwrappedLineWidth || terminalProseLines.length === proseLines.length)
  ) {
    return lines.flatMap(l => expandFlattenedBlock(l));
  }

  // Otherwise, reconstruct paragraphs from hard-wrapped PDF lines while respecting
  // headings, callouts, list items, and sentence-ending paragraph breaks.
  const paragraphs: string[] = [];
  let buffer: string[] = [];
  let bufferWords = 0;

  const flushBuffer = () => {
    if (buffer.length > 0) {
      const joined = buffer.join(' ').replace(/\s+/g, ' ').trim();
      if (joined) {
        paragraphs.push(...expandFlattenedBlock(joined));
      }
      buffer = [];
      bufferWords = 0;
    }
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineWords = line.split(/\s+/).length;
    const isStructuralLine = isStructuralHeadingOrBreak(line);

    if (isStructuralLine) {
      flushBuffer();
      if (
        MARKDOWN_HEADING_REGEX.test(line) ||
        MAJOR_HEADING_REGEX.test(line) ||
        isAllCapsHeading(line) ||
        isNumberedSubheading(line) ||
        SCENE_BREAK_REGEX.test(line)
      ) {
        paragraphs.push(line);
      } else {
        buffer.push(line);
        bufferWords += lineWords;
      }
      continue;
    }

    buffer.push(line);
    bufferWords += lineWords;

    const endsWithSentence = /[.!?]["”’)]?$/.test(line);
    const nextLine = lines[i + 1];
    const nextStartsNewSentence = nextLine ? /^[A-Z0-9"“‘(]/.test(nextLine) : false;
    const isShortEndingLine = line.length < 58 && endsWithSentence;
    const isUnwrappedCompleteParagraphLine = line.length >= 80 && lineWords >= 12 && endsWithSentence;

    if (
      endsWithSentence &&
      nextStartsNewSentence &&
      (bufferWords >= 45 || isShortEndingLine || isUnwrappedCompleteParagraphLine)
    ) {
      flushBuffer();
    }
  }

  flushBuffer();
  return paragraphs;
}

export function splitIntoParagraphs(text: string): string[] {
  const normalized = cleanRawBookText(text);
  if (!normalized) return [];

  // 1. Split by blank lines first, then intelligently unpack any multi-paragraph PDF page chunks
  const rawChunks = normalized.split(/\n{2,}/).map(c => c.trim()).filter(Boolean);

  const isHeadingCandidate = (p: string) =>
    MARKDOWN_HEADING_REGEX.test(p) ||
    MAJOR_HEADING_REGEX.test(p) ||
    isAllCapsHeading(p) ||
    isNumberedSubheading(p);

  if (rawChunks.length >= 2) {
    const unpacked = stitchBrokenParagraphs(
      stripIsolatedRunningHeaders(rawChunks.flatMap(chunk => extractParagraphsFromChunk(chunk))),
    ).filter(p => p.split(/\s+/).length >= 4 || isHeadingCandidate(p));

    if (unpacked.length >= 2) {
      return unpacked;
    }
  }

  // 2. Fallback: single-newline separated lines or single multi-line chunk
  if (rawChunks.length === 1) {
    const fromSingleChunk = stitchBrokenParagraphs(
      stripIsolatedRunningHeaders(extractParagraphsFromChunk(rawChunks[0])),
    ).filter(p => p.split(/\s+/).length >= 4 || isHeadingCandidate(p));
    if (fromSingleChunk.length >= 2) {
      return fromSingleChunk;
    }
  }

  const bySingleLines = normalized
    .split(/\n+/)
    .map(p => p.replace(/\s+/g, ' ').trim())
    .filter(p => p.split(/\s+/).length >= 8);

  if (bySingleLines.length >= 2) {
    return bySingleLines.flatMap(line => expandFlattenedBlock(line));
  }

  // 3. Fallback: single long wall of prose — split cleanly at sentence boundaries
  const singleBlock = normalized.replace(/\s+/g, ' ').trim();
  const totalWords = singleBlock.split(/\s+/).filter(Boolean).length;
  if (totalWords >= 50) {
    const expanded = expandFlattenedBlock(singleBlock);
    if (expanded.length >= 2) {
      return expanded;
    }

    const sentences = splitIntoSentences(singleBlock);
    if (sentences.length >= 2) {
      const targetPerPara = Math.max(2, Math.min(4, Math.ceil(sentences.length / 3)));
      const chunks: string[] = [];
      let current: string[] = [];
      let currentWords = 0;

      for (const sentence of sentences) {
        current.push(sentence);
        currentWords += sentence.split(/\s+/).length;
        if (current.length >= targetPerPara || currentWords >= 75) {
          chunks.push(current.join(' '));
          current = [];
          currentWords = 0;
        }
      }
      if (current.length > 0) {
        if (chunks.length > 0 && currentWords < 15) {
          chunks[chunks.length - 1] = `${chunks[chunks.length - 1]} ${current.join(' ')}`;
        } else {
          chunks.push(current.join(' '));
        }
      }

      if (chunks.length >= 2) {
        return chunks;
      }
    }
  }

  const byBlankLines = rawChunks
    .map(p => p.replace(/\n+/g, ' ').replace(/\s+/g, ' ').trim())
    .filter(p => p.split(/\s+/).length >= 8);

  return byBlankLines.length > 0 ? byBlankLines : bySingleLines;
}

/**
 * Extracts a classic book Drop Cap letter and opening 2-3 lead-in words
 * from the first paragraph of a section.
 */
export function extractParagraphLeadIn(text: string): {
  dropCap: string;
  leadWords: string;
  rest: string;
} {
  const trimmed = text.trim();
  // Match optional opening quote + first alphanumeric letter + rest of text
  const match = trimmed.match(/^([“"‘'()]?[A-Za-z])(.*)$/s);
  if (!match) {
    return { dropCap: '', leadWords: '', rest: trimmed };
  }

  const dropCap = match[1];
  const remainder = match[2];
  const hasLeadingSpace = /^\s/.test(remainder);
  const tokens = remainder.trim().split(/\s+/).filter(Boolean);

  if (tokens.length === 0) {
    return { dropCap, leadWords: '', rest: '' };
  }

  const leadWordCount = Math.min(3, tokens.length);
  const leadWords = `${hasLeadingSpace ? ' ' : ''}${tokens.slice(0, leadWordCount).join(' ')}`;
  const restTokens = tokens.slice(leadWordCount);
  const rest = restTokens.length > 0 ? ` ${restTokens.join(' ')}` : '';

  return {
    dropCap,
    leadWords,
    rest,
  };
}

function classifyCalloutKind(rawType: string): CalloutKind {
  const upper = rawType.toUpperCase();
  if (upper.startsWith('DEF') || upper.startsWith('AXIOM') || upper.startsWith('PRINCIPLE')) {
    return 'definition';
  }
  if (
    upper.startsWith('THEOREM') ||
    upper.startsWith('LEMMA') ||
    upper.startsWith('COROLLARY') ||
    upper.startsWith('PROPOSITION') ||
    upper.startsWith('PROOF')
  ) {
    return 'theorem';
  }
  if (upper.startsWith('EXAMPLE') || upper.startsWith('EXERCISE')) {
    return 'example';
  }
  return 'note';
}

/**
 * Converts a segment's raw paragraph strings into structured, book-like blocks
 * (headings, subheadings, callouts, quotes, list items, section dividers, and
 * numbered/indented paragraphs).
 *
 * Works seamlessly on both newly imported books AND legacy saved books whose
 * segments contain unsplit PDF page walls.
 */
export function formatSegmentForBookReader(rawParagraphs: string[]): BookBlock[] {
  if (!Array.isArray(rawParagraphs) || rawParagraphs.length === 0) return [];

  // Step 1: Expand any flattened / oversized blocks into clean logical units
  const expandedUnits: string[] = [];
  for (const raw of rawParagraphs) {
    if (typeof raw !== 'string') continue;
    const cleaned = cleanRawBookText(raw);
    if (!cleaned) continue;

    // If the string contains newlines, process chunk-by-chunk
    const subChunks = cleaned.split(/\n{2,}/).map(c => c.trim()).filter(Boolean);
    for (const chunk of subChunks) {
      expandedUnits.push(...extractParagraphsFromChunk(chunk));
    }
  }

  if (expandedUnits.length === 0) return [];

  // Strip isolated running page headers (e.g. "Introduction—Big Data... vii") and
  // rejoin sentences broken across PDF page boundaries — even on already-saved books!
  const normalizedUnits = stitchBrokenParagraphs(stripIsolatedRunningHeaders(expandedUnits));
  if (normalizedUnits.length === 0) return [];

  // Step 2: Classify each unit faithfully according to the original text's headings & paragraphs
  const preliminaryBlocks: Omit<BookBlock, 'id'>[] = [];

  for (const unit of normalizedUnits) {
    const trimmed = unit.trim();
    if (!trimmed) continue;

    // 1. Explicit scene break (only when present in the original text)
    if (SCENE_BREAK_REGEX.test(trimmed)) {
      preliminaryBlocks.push({ type: 'divider', text: '*   *   *' });
      continue;
    }

    // 2. Markdown heading (# Heading / ## Subheading)
    const mdHeading = trimmed.match(MARKDOWN_HEADING_REGEX);
    if (mdHeading) {
      const level = mdHeading[1].length;
      preliminaryBlocks.push({
        type: level <= 2 ? 'heading' : 'subheading',
        text: mdHeading[2].trim(),
      });
      continue;
    }

    // 3. Major Chapter / Part / Front-matter / All-Caps Title
    if (MAJOR_HEADING_REGEX.test(trimmed) || isAllCapsHeading(trimmed)) {
      preliminaryBlocks.push({ type: 'heading', text: trimmed });
      continue;
    }

    // 4. Numbered section subheading (e.g. "1.1 Propositional Logic", "2. Designing Sustainable Reading Habits")
    if (isNumberedSubheading(trimmed)) {
      preliminaryBlocks.push({ type: 'subheading', text: trimmed });
      continue;
    }

    // 5. Academic / Non-fiction Callout (Definition, Theorem, Example, Proof, Note, etc.)
    const calloutMatch = trimmed.match(CALLOUT_PREFIX_REGEX);
    if (calloutMatch) {
      const rawLabel = calloutMatch[1]
        .replace(/\s*[:.—–-]+\s*$/, '')
        .toUpperCase()
        .replace(/\s+/g, ' ')
        .trim();
      const bodyText = calloutMatch[2].trim();
      preliminaryBlocks.push({
        type: 'callout',
        label: rawLabel,
        calloutKind: classifyCalloutKind(rawLabel),
        text: bodyText,
      });
      continue;
    }

    // 6. List item (numbered, lettered, or bulleted)
    const listMatch = trimmed.match(LIST_ITEM_PREFIX_REGEX);
    if (listMatch) {
      preliminaryBlocks.push({
        type: 'list-item',
        marker: listMatch[1],
        text: listMatch[2].trim(),
      });
      continue;
    }

    // 7. Blockquote (starts with ">" or wrapped entirely in quotes with attribution)
    if (trimmed.startsWith('>')) {
      const quoteBody = trimmed.replace(/^>\s*/, '').trim();
      preliminaryBlocks.push({
        type: 'quote',
        text: quoteBody,
      });
      continue;
    }
    const quoteWithAttribution = trimmed.match(/^[“"](.+)[”"]\s*(?:[—–-]{1,2}\s*(.+))$/);
    if (quoteWithAttribution) {
      preliminaryBlocks.push({
        type: 'quote',
        text: quoteWithAttribution[1].trim(),
        attribution: quoteWithAttribution[2].trim(),
      });
      continue;
    }

    // 8. Standalone title-like heading without sentence punctuation or dialogue quotes
    const words = trimmed.split(/\s+/).filter(Boolean);
    const wordCount = words.length;
    if (
      wordCount >= 1 &&
      wordCount <= 12 &&
      trimmed.length <= 88 &&
      !/[.!?,;:)”"’'\]]$/.test(trimmed) &&
      !/[.!?]/.test(trimmed) &&
      !/["“”]/.test(trimmed) &&
      /^[A-Z0-9]/.test(trimmed)
    ) {
      // Require either concise length (<= 8 words) or Title-Case capitalization on content words
      const contentWords = words.filter(w => w.length > 3);
      const capitalizedContent = contentWords.filter(w => /^[A-Z0-9]/.test(w));
      if (
        wordCount <= 8 ||
        (contentWords.length > 0 && capitalizedContent.length >= Math.ceil(contentWords.length * 0.6))
      ) {
        preliminaryBlocks.push({ type: 'subheading', text: trimmed });
        continue;
      }
    }

    // 9. Standard book paragraph (verbatim as in original text)
    preliminaryBlocks.push({
      type: 'paragraph',
      text: trimmed,
    });
  }

  // Step 3: Assign sequential block IDs and metadata WITHOUT injecting artificial dividers
  const finalBlocks: BookBlock[] = [];
  let proseCount = 0;
  let expectOpeningParagraph = true;

  for (let i = 0; i < preliminaryBlocks.length; i++) {
    const block = preliminaryBlocks[i];

    if (block.type === 'heading' || block.type === 'subheading' || block.type === 'divider') {
      if (block.type === 'heading' || block.type === 'subheading') {
        expectOpeningParagraph = true;
      }
      finalBlocks.push({
        ...block,
        id: `block-${finalBlocks.length}`,
      });
      continue;
    }

    if (block.type === 'paragraph') {
      proseCount += 1;
      const isOpening = expectOpeningParagraph;
      expectOpeningParagraph = false;

      finalBlocks.push({
        ...block,
        id: `block-${finalBlocks.length}`,
        isOpeningParagraph: isOpening,
        paragraphNumber: proseCount,
      });
      continue;
    }

    finalBlocks.push({
      ...block,
      id: `block-${finalBlocks.length}`,
    });
  }

  return finalBlocks;
}

export const STARTER_BOOK_ID = 'starter-art-of-deep-reading';

const STARTER_PARAGRAPHS = [
  'Modern feeds train our brains to expect a small burst of novelty every few seconds. When we sit down with a long article or a book, that same restless rhythm makes our eyes glide across lines without registering what they mean. Deep reading is not a talent reserved for scholars; it is a skill that comes back quickly once you give your attention a clear cadence.',
  'Psychologists studying memory have found a consistent pattern called the testing effect. Simply rereading a highlighted page feels productive because the sentences look familiar, yet familiarity fades within hours. Pausing after a short passage to retrieve an idea in your own words forces the brain to rebuild the pathway, which anchors the concept far more reliably.',
  'The secret to making retrieval feel rewarding rather than stressful is chunk size. If you wait until the end of a forty-page chapter to check whether you followed the argument, small misunderstandings compound into frustration. Checking in after five paragraphs turns comprehension into a series of light checkpoints that keep momentum alive.',
  'Context also transforms how we absorb unfamiliar vocabulary. Looking up a word in isolation rarely sticks, because the mind stores meaning through associations and contrast. Noticing how an author uses a word to shift the tone of a sentence lets you infer its nuance and recall it the next time you encounter it.',
  'Consistency beats marathon sessions almost every time. Reading attentively for fifteen minutes every evening builds over ninety hours of focused reading across a year—enough to finish a dozen substantial books. Start small, protect the streak, and let curiosity pull you into the next page.',
  'Great readers also treat a book as a conversation rather than a monologue. When a claim surprises you, pause and ask what assumption sits beneath it, or how it connects to something you observed in your own life. That brief habit of questioning shifts you from passive consumption into active synthesis.',
  'When you notice your mind drifting—thinking about messages, errands, or tomorrow’s schedule—resist the urge to judge yourself harshly. Gently mark the last sentence you truly understood, take a single slow breath, and re-enter the paragraph from there. Calm redirection builds far stronger focus than willpower alone.',
  'Over time, small daily sessions reshape how you approach difficult texts. Dense technical guides, classic novels, and long essays stop feeling like walls to climb all at once and start looking like paths made of manageable steps. Every segment you finish and reflect on compounds into lasting knowledge.',
];

export function createStarterBook(): Book {
  const rawSegments = groupIntoSegments(STARTER_PARAGRAPHS, 5);
  const segments: Segment[] = rawSegments.map((paragraphs, index) => ({
    index,
    paragraphs,
  }));
  const content = STARTER_PARAGRAPHS.join('\n\n');
  return {
    id: STARTER_BOOK_ID,
    title: 'The Art of Deep Reading',
    author: 'ReadWell Starter Guide',
    content,
    segments,
    status: 'in_progress',
    createdAt: new Date().toISOString(),
    wordCount: countWords(content),
    currentSegmentIndex: 0,
    coverColor: '#CF6D4D',
    sourceType: 'text',
  };
}

export function groupIntoSegments(paragraphs: string[], size = 5): string[][] {
  const segments: string[][] = [];
  for (let i = 0; i < paragraphs.length; i += size) {
    segments.push(paragraphs.slice(i, i + size));
  }
  // Merge last segment into previous if it has fewer than 2 paragraphs
  if (segments.length > 1 && segments[segments.length - 1].length < 2) {
    const last = segments.pop()!;
    segments[segments.length - 1].push(...last);
  }
  return segments;
}

// Groups PDF pages into reading sections mapped to page ranges. Each section's
// paragraphs hold the combined page text so the quiz generator keeps working.
export function buildPdfSegments(pages: PdfPage[], pagesPerSegment = 3): Segment[] {
  const segments: Segment[] = [];
  for (let i = 0; i < pages.length; i += pagesPerSegment) {
    const group = pages.slice(i, i + pagesPerSegment);
    const combinedText = group
      .map(p => p.text)
      .filter(t => t && t.trim().length > 0)
      .join('\n\n');
    const smartParagraphs = splitIntoParagraphs(combinedText);
    const paragraphs =
      smartParagraphs.length > 0
        ? smartParagraphs
        : combinedText
            .split(/\n{2,}/)
            .map(p => p.replace(/\n/g, ' ').trim())
            .filter(p => p.length > 0);
    segments.push({
      index: segments.length,
      paragraphs: paragraphs.length > 0 ? paragraphs : [' '],
      pageStart: group[0].pageNumber,
      pageEnd: group[group.length - 1].pageNumber,
    });
  }
  return segments;
}

export interface PdfQualityWarning {
  lowConfidencePageCount: number;
  pageCount: number;
}

/** The fraction of blurry pages that triggers an advisory import warning. */
export const LOW_CONFIDENCE_WARNING_FRACTION = 0.3;

/**
 * Returns an import-time warning when low-confidence pages are common enough
 * that quiz sections may be affected.
 */
export function getPdfQualityWarning(
  pages: Array<Pick<PdfPage, 'lowConfidence'>>,
): PdfQualityWarning | null {
  const pageCount = pages.length;
  const lowConfidencePageCount = pages.filter(page => page.lowConfidence === true).length;

  if (
    pageCount === 0 ||
    lowConfidencePageCount / pageCount <= LOW_CONFIDENCE_WARNING_FRACTION
  ) {
    return null;
  }
  return { lowConfidencePageCount, pageCount };
}

export function countWords(text: string): number {
  return text.trim().split(/\s+/).filter(w => w.length > 0).length;
}

export const COVER_COLORS = [
  '#E07B39', '#3B82F6', '#22C55E', '#8B5CF6',
  '#EF4444', '#F59E0B', '#06B6D4', '#EC4899',
];

export function randomCoverColor(): string {
  return COVER_COLORS[Math.floor(Math.random() * COVER_COLORS.length)];
}

export function estimateReadMinutes(wordCount: number): number {
  return Math.max(1, Math.ceil(wordCount / 200));
}

/**
 * Checks whether segment text has sufficient quality for quiz generation.
 * Returns true when the text is too garbled or blurry to produce a useful quiz.
 *
 * Signals checked:
 * 1. Word count — OCR noise often yields very few meaningful tokens.
 * 2. Alphabetic-character ratio — garbled text is full of symbols / numbers.
 * 3. Legible words with vowels — blurry OCR produces vowel-less strings.
 * 4. Vocabulary diversity — detects repetitive OCR hallucination loops.
 */
export function isTextQualityTooLow(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed.length === 0) return true;

  // Must have at least 30 words
  const words = trimmed.split(/\s+/).filter(w => w.length > 0);
  if (words.length < 30) return true;

  // At least 45 % of all characters must be alphabetic letters
  const alphaCount = (trimmed.match(/[a-zA-Z]/g) ?? []).length;
  const ratio = alphaCount / trimmed.length;
  if (ratio < 0.45) return true;

  // Check for legible words with vowels (guarding against gibberish OCR strings)
  const legibleWords = words.filter(w => {
    const clean = w.replace(/^[^\w]+|[^\w]+$/g, '');
    return (
      clean.length >= 2 &&
      /[a-zA-Z]{2,}/.test(clean) &&
      /[aeiouy]/i.test(clean) &&
      !/[bcdfghjklmnpqrstvwxz]{5,}/i.test(clean)
    );
  });
  if (legibleWords.length < 20) return true;

  // Vocabulary richness (guard against repetitive hallucination loops like "echo echo...")
  const uniqueWords = new Set(legibleWords.map(w => w.toLowerCase()));
  if (uniqueWords.size < 6) return true;

  return false;
}

// ── Table of Contents Extraction ─────────────────────────────────────────────

export interface TocEntry {
  segmentIndex: number;
  title: string;
  preview: string;
  pageStart?: number;
  pageEnd?: number;
  wordCount: number;
  estMinutes: number;
}

export function extractBookToc(book: Book): TocEntry[] {
  const segments = Array.isArray(book.segments) ? book.segments : [];
  return segments.map((seg, idx) => {
    const paragraphs = Array.isArray(seg.paragraphs) ? seg.paragraphs : [];
    const blocks = formatSegmentForBookReader(paragraphs);
    const headingBlock = blocks.find(b => b.type === 'heading' || b.type === 'subheading');
    const firstProse = blocks.find(b => b.type === 'paragraph' || b.type === 'callout' || b.type === 'quote');

    const title = headingBlock
      ? headingBlock.text
      : seg.pageStart && seg.pageEnd
      ? `Pages ${seg.pageStart}–${seg.pageEnd}`
      : `Section ${idx + 1}`;

    const rawPreview = (firstProse?.text || paragraphs.find(p => p.trim().length > 0) || '').replace(/\s+/g, ' ').trim();
    const preview = rawPreview.length > 96 ? `${rawPreview.slice(0, 93).trim()}…` : rawPreview;
    const wordCount = countWords(paragraphs.join(' '));
    const estMinutes = estimateReadMinutes(wordCount);

    return {
      segmentIndex: idx,
      title,
      preview,
      pageStart: seg.pageStart,
      pageEnd: seg.pageEnd,
      wordCount,
      estMinutes,
    };
  });
}

// ── Interest-Seeded Starter Shelf Catalog ────────────────────────────────────

export interface StarterShelfItem {
  id: string;
  interest: string;
  title: string;
  author: string;
  coverColor: string;
  summary: string;
  paragraphs: string[];
}

export const STARTER_SHELF_CATALOG: StarterShelfItem[] = [
  {
    id: 'starter-science-curiosity',
    interest: 'Science',
    title: 'How Curiosity Wires Memory',
    author: 'ReadWell Science Desk',
    coverColor: '#52789F',
    summary: 'Why asking a question before reading doubles retention.',
    paragraphs: [
      'Neuroscientists have long observed that the brain does not record facts like a passive camera. Instead, memory behaves more like a weaver: new ideas stick only when existing threads of curiosity reach out to catch them.',
      'In controlled imaging studies, readers who paused for thirty seconds to wonder about an unexpected claim showed heightened activity in the midbrain dopamine circuit. That chemical pulse did more than sharpen attention in the moment; it primed the hippocampus to consolidate surrounding details hours later.',
      'Interestingly, curiosity also boosted recall for incidental facts encountered right after the intriguing question. When the mind enters an anticipatory state, its filter widens without losing precision.',
      'The practical takeaway is simple. Before diving into a dense chapter, skim its headings and write down one genuine question you want answered. Reading to resolve a puzzle turns effortful study into magnetic discovery.',
      'Over weeks, this habit transforms how you read technical and scientific prose. Rather than memorizing isolated definitions, you begin tracking hypotheses, weighing evidence, and noticing where different fields converge.',
      'Each short comprehension check after a passage reinforces that same loop—rewarding active retrieval and turning fleeting interest into durable understanding.',
    ],
  },
  {
    id: 'starter-fiction-lantern',
    interest: 'Fiction',
    title: 'The Lantern Keeper’s Ledger',
    author: 'ReadWell Fiction Short',
    coverColor: '#CF6D4D',
    summary: 'A coastal short story about quiet promises and memory.',
    paragraphs: [
      'Every October before the Atlantic fog settled over Cape Brigid, Tomas climbed the spiral iron stairs to polish the brass reflector and open the leather ledger. Each page held not ships saved, but small confessions left by summer visitors who mistook the lighthouse for a postbox.',
      'Most notes asked for forgiveness from people who lived hundreds of miles inland. Tomas never mailed them; the paper was meant for the wind or the tide, not a postal clerk. Yet he read each line slowly, believing that witnessed words weighed slightly less on the sender.',
      'One Tuesday, he found an envelope tucked beneath the oil tin without a stamp or a return address, only a sketch of two oars crossed beside a heron. Inside, a single sentence read: "We fixed the dock before the storm came in."',
      'Tomas smiled at the ink, which had smudged where rain must have touched the writer’s sleeve. Thirty years earlier, he and his brother had argued over that very cedar dock and never spoken after the timber split.',
      'He set the note beside the lantern’s warm glass chimney, where the salt air could not curl its edges. For the first time in three decades, the beam sweeping across the dark harbor felt like an answer rather than a vigil.',
      'By morning, the fog lifted cleanly off the breakwater, revealing a dory moored near the pier with two fresh oars resting across its thwarts.',
    ],
  },
  {
    id: 'starter-history-printing',
    interest: 'History',
    title: 'Pocket Books That Changed Cities',
    author: 'ReadWell History Archive',
    coverColor: '#B98F2F',
    summary: 'How Renaissance pocket editions made private reading portable.',
    paragraphs: [
      'For centuries after books appeared in Europe, reading meant standing or sitting at a heavy wooden lectern. Folio volumes bound in thick oak boards were built for monastery libraries, not coat pockets or riverboats.',
      'In 1501, the Venetian printer Aldus Manutius gambled on a radical shift: shrinking classical texts into slim octavo editions small enough to carry through crowded canals. To keep the smaller pages crisp and legible, his punchcutter designed a slanted typeface modeled on humanist handwriting—the ancestor of modern italic type.',
      'Portable books transformed reading from a ceremonial duty into an everyday companion. Merchants read philosophy while waiting for cargo manifests, and students annotated margins during twilight walks along the piazza.',
      'Because readers could now carry whole arguments from house to house, debate accelerated outside university halls. A private library no longer required a grand estate; a traveler could pack twenty voices into a single satchel.',
      'Every modern pocket paperback and mobile reading app inherits Aldus’s insight: when thoughtful writing fits naturally into daily movement, deep ideas travel farther than any monument.',
      'Notice how format shapes habit—changing the size of the page quietly changed who got to participate in the conversation.',
    ],
  },
  {
    id: 'starter-selfhelp-cadence',
    interest: 'Self-help',
    title: 'The Fifteen-Minute Compound Effect',
    author: 'ReadWell Habit Lab',
    coverColor: '#6A9862',
    summary: 'Building an unbreakable daily reading cadence without burnout.',
    paragraphs: [
      'Most ambitious reading plans collapse in week two for the same reason: they depend on heroic bursts of willpower. Waiting for an uninterrupted two-hour Sunday afternoon guarantees that busy weeks win.',
      'High-consistency readers invert the rule by protecting a floor rather than chasing a ceiling. Fifteen attentive minutes—roughly six to eight book pages—is small enough to survive late meetings, travel delays, and tired evenings.',
      'What makes a tiny daily floor powerful is continuity. When you return to a book every twenty-four hours, characters, arguments, and terminology remain warm in working memory, eliminating the ten minutes of reorientation that weekly readers waste.',
      'Pairing reading with an existing anchor—morning coffee or setting your phone across the room at ten—removes the daily negotiation of when to start. Friction vanishes when the cue stays identical.',
      'Add a one-minute reflection or quick quiz at the close of a section, and your fifteen minutes deliver more lasting recall than an unfocused hour of skimming.',
      'Consistency is not glamorous on day three, yet by month six it quietly builds an entire library of finished ideas.',
    ],
  },
  {
    id: 'starter-nonfiction-maps',
    interest: 'Non-fiction',
    title: 'Why Maps Lie—and Still Guide Us',
    author: 'ReadWell Essays',
    coverColor: '#52789F',
    summary: 'How every model simplifies reality to help us navigate.',
    paragraphs: [
      'Every map begins with a deliberate omission. To fit a winding coastline, a mountain range, and a subway network onto a single sheet of paper, a cartographer must decide what to erase before drawing a single line.',
      'In 1931, Harry Beck realized that London Underground passengers did not need geographic accuracy underground; they needed topological clarity. By straightening curved tracks into forty-five-degree angles, his diagram distorted real distances while making an impossibly tangled city instantly readable.',
      'The same principle governs great non-fiction. A useful mental model never captures every exception; instead, it highlights the governing relationships clearly enough that you can act wisely under uncertainty.',
      'Trouble starts only when we forget that the map is a tool rather than the territory itself. Readers who mistake a clean framework for complete truth miss the subtle friction where real life diverges from theory.',
      'The sharpest thinkers hold two habits at once: they use clear models to move swiftly, and they stay alert to anomalies that signal when a new map is overdue.',
      'As you read complex arguments, ask what the author chose to leave off the page—and what that omission makes easier to see.',
    ],
  },
  {
    id: 'starter-biography-notebook',
    interest: 'Biography',
    title: 'Faraday’s Bound Notebooks',
    author: 'ReadWell Portraits',
    coverColor: '#8B5CF6',
    summary: 'How a bookbinder’s apprentice taught himself experimental science.',
    paragraphs: [
      'Before Michael Faraday ever stepped into the Royal Institution’s lecture hall, he spent seven years stitching leather spines in a London bookshop. While other apprentices swept floors after closing, Faraday read the scientific treatises passing across his workbench.',
      'Because he could not afford formal tutoring, he turned the craft of bookbinding into a method of self-education. He copied diagrams into blank scrap sheets, tested claims with homemade glass jars, and bound his own handwritten notes into tidy volumes.',
      'When a customer gave him tickets to Humphry Davy’s chemistry lectures, Faraday transcribed every word, added careful illustrations, and bound the manuscript in polished calfskin as proof of his seriousness.',
      'That bound notebook opened the door to an assistant’s bench—and eventually to discovering electromagnetic induction, the principle powering modern electrical grids.',
      'Faraday’s lifelong secret was never innate mathematical speed; it was his habit of writing down observations honestly enough to challenge his own assumptions the following morning.',
      'Your highlights and personal notes serve the same purpose today: they turn passing chapters into a workshop of your own.',
    ],
  },
  {
    id: 'starter-fantasy-clockwork',
    interest: 'Fantasy',
    title: 'The Glass Cartographer of Vael',
    author: 'ReadWell Speculative',
    coverColor: '#7C3AED',
    summary: 'In a city of shifting streets, memory is drawn in stained glass.',
    paragraphs: [
      'In Vael, no stone alley kept the same neighbors past midnight. Merchants hung brass chimes above their doorways not for luck, but so apprentices could recognize the pitch of home when the eastern quarter drifted toward the river.',
      'Lyra worked in the Guild of Glaziers, where mapmakers melted cobalt and amber sand into pocket lenses. Hold a finished lens to lantern light, and it projected not where a street sat yesterday, but where its cobblestones yearned to settle next.',
      'On the eve of the solstice eclipse, a courier stumbled into her workshop carrying a cracked prism from the High Observatory. Without its centerpiece, the harbor beacons would point ships straight onto the sunken bell towers.',
      'Repairing the prism required sand from the Singing Dunes—three days by barge—and a steady hand while the city’s bells tolled out of sequence around them.',
      'Lyra heated the crucible until the molten glass glowed like honey, remembering her master’s rule: "Never force a crystal to cool faster than its song."',
      'When the eclipse darkened the canals, the repaired lens split a single candle flame into seven true paths across the water.',
    ],
  },
  {
    id: 'starter-mystery-timetable',
    interest: 'Mystery',
    title: 'The Missing Timetable at Platform 4',
    author: 'ReadWell Mystery Short',
    coverColor: '#0F766E',
    summary: 'A locked-room puzzle solved by noticing one missing train.',
    paragraphs: [
      'Inspector Sato arrived at Alderwick Station twenty minutes after the express to York cleared the signal box. The stationmaster’s safe stood locked from the inside, yet the sealed payroll pouch had vanished between the 8:14 whistle and the 8:20 bell.',
      'Three clerks swore nobody had crossed the concourse. Their boots were dry, though steady drizzle had drenched the outer platform since seven o’clock.',
      'Sato ignored the safe for five full minutes and studied the chalk arrival board near the ticket window. Every regional line appeared in crisp white script—except the 8:16 milk freight, whose wooden slat had been wiped clean.',
      'He asked the junior porter why a routine dairy train had been erased before its scheduled stop. The boy blinked, glanced at the ceiling rafters, and admitted the freight had paused three yards past the office window—just close enough for a hooked parcel pole.',
      'A locked door only looks impossible when you assume the thief walked across the floor instead of using the window overlooking the siding.',
      'Good detectives—and careful readers—always check which ordinary detail someone quietly removed from the picture.',
    ],
  },
];

function starterItemToBook(item: StarterShelfItem): Book {
  const rawSegments = groupIntoSegments(item.paragraphs, 5);
  const segments: Segment[] = rawSegments.map((paragraphs, index) => ({
    index,
    paragraphs,
  }));
  const content = item.paragraphs.join('\n\n');
  return {
    id: item.id,
    title: item.title,
    author: item.author,
    content,
    segments,
    status: 'in_progress',
    createdAt: new Date().toISOString(),
    wordCount: countWords(content),
    currentSegmentIndex: 0,
    coverColor: item.coverColor,
    sourceType: 'text',
  };
}

export function getRecommendedStarterBooks(interests: string[] = [], limit = 3): Book[] {
  const normalizedInterests = interests.map(i => i.trim().toLowerCase()).filter(Boolean);
  const matched: StarterShelfItem[] = [];
  const rest: StarterShelfItem[] = [];

  for (const item of STARTER_SHELF_CATALOG) {
    if (normalizedInterests.includes(item.interest.toLowerCase())) {
      matched.push(item);
    } else {
      rest.push(item);
    }
  }

  const ordered = [...matched, ...rest].slice(0, Math.max(1, limit));
  return ordered.map(starterItemToBook);
}

export type LibrarySortMode = 'recent' | 'progress' | 'title';

function bookProgressRatio(book: Book): number {
  if (book.status === 'finished') return 1;
  const total = book.segments?.length || book.pages?.length || 1;
  const current = Math.max(0, book.currentSegmentIndex || 0);
  return Math.min(1, current / total);
}

export function sortLibraryBooks(books: Book[], sortMode: LibrarySortMode = 'recent'): Book[] {
  const list = [...books];
  if (sortMode === 'title') {
    return list.sort((a, b) => (a.title || '').localeCompare(b.title || '', undefined, { sensitivity: 'base' }));
  }
  if (sortMode === 'progress') {
    return list.sort((a, b) => {
      const diff = bookProgressRatio(b) - bookProgressRatio(a);
      if (Math.abs(diff) > 0.0001) return diff;
      return (b.createdAt || '').localeCompare(a.createdAt || '');
    });
  }
  return list.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
}

// ── Original-File Lossless Slicing & HTML Sanitization ───────────────────────

/**
 * Losslessly slices a raw TXT or Markdown file into `targetSegmentCount` sections
 * aligned on blank-line or Markdown heading boundaries, preserving every single
 * line, indentation, code block, table, and short line verbatim.
 */
export function buildRawTextSegments(rawText: string, targetSegmentCount: number): string[] {
  const normalized = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const trimmed = normalized.trim();
  if (!trimmed) return [];
  const count = Math.max(1, Math.floor(targetSegmentCount));
  if (count === 1) return [normalized.trimEnd()];

  // Split into atomic blocks while keeping fenced code blocks intact
  const lines = normalized.split('\n');
  const blocks: string[] = [];
  let currentLines: string[] = [];
  let inCodeFence = false;

  const flushBlock = () => {
    if (currentLines.length > 0) {
      blocks.push(currentLines.join('\n'));
      currentLines = [];
    }
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*(?:```|~~~)/.test(line)) {
      inCodeFence = !inCodeFence;
      currentLines.push(line);
      continue;
    }
    if (!inCodeFence && line.trim() === '') {
      flushBlock();
      continue;
    }
    if (!inCodeFence && /^#{1,6}\s+/.test(line) && currentLines.length > 0) {
      flushBlock();
    }
    currentLines.push(line);
  }
  flushBlock();

  if (blocks.length <= 1) {
    return [normalized.trimEnd()];
  }

  // Distribute blocks evenly by character length across `targetSegmentCount`
  const totalChars = blocks.reduce((acc, b) => acc + b.length, 0);
  const idealPerSegment = Math.max(1, totalChars / count);
  const result: string[] = [];
  let bucket: string[] = [];
  let bucketChars = 0;

  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];
    const remainingBlocks = blocks.length - i;
    const remainingSlots = count - result.length;

    if (
      bucket.length > 0 &&
      remainingSlots > 1 &&
      (bucketChars >= idealPerSegment || remainingBlocks <= remainingSlots - 1)
    ) {
      result.push(bucket.join('\n\n'));
      bucket = [];
      bucketChars = 0;
    }
    bucket.push(block);
    bucketChars += block.length;
  }
  if (bucket.length > 0) {
    result.push(bucket.join('\n\n'));
  }

  return result;
}

/**
 * Strips executable scripts, embeds, event handlers, and javascript: URIs from
 * imported HTML while preserving layout, styles, tables, headings, and colors.
 */
export function sanitizeHtmlForPreview(rawHtml: string): string {
  return rawHtml
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<script\b[^>]*\/?>/gi, '')
    .replace(/<(iframe|object|embed|applet|noscript)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<(iframe|object|embed|applet|base)\b[^>]*\/?>/gi, '')
    .replace(/<meta\b[^>]*http-equiv\s*=\s*["']?refresh["']?[^>]*>/gi, '')
    .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(
      /(\b(?:href|src|action|formaction)\s*=\s*["'])\s*(?:javascript:|vbscript:|data\s*:\s*text\/html)[^"']*/gi,
      '$1#',
    )
    .trim();
}
