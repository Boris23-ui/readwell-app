import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Image } from 'expo-image';
import { Feather } from '@expo/vector-icons';
import { PAPER_PALETTES, type PaperTheme } from './BookPageView';
import { useLanguage } from '@/context/LanguageContext';
import { resolveStorageUrl } from '@/utils/api';
import { sanitizeHtmlForPreview } from '@/utils/content';
import type { OriginalFileFormat } from '@/types';

export interface OriginalDocumentViewProps {
  format: OriginalFileFormat;
  fileName?: string;
  rawContent?: string;
  originalHtml?: string;
  originalFileUrl?: string;
  segmentIndex: number;
  totalSegments: number;
  fontSize: number;
  lineHeight: number;
  paperTheme: PaperTheme;
  coverColor: string;
}

interface ZoomImagePayload {
  uri: string;
  alt?: string;
  aspect?: number;
}

// ─── Image URL Safety & Resolution ───────────────────────────────────────────

function isSafeImageUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  const lower = trimmed.toLowerCase();
  if (
    lower.startsWith('javascript:') ||
    lower.startsWith('vbscript:') ||
    lower.startsWith('data:text/html')
  ) {
    return false;
  }
  if (lower.startsWith('data:')) {
    return lower.startsWith('data:image/');
  }
  return (
    trimmed.startsWith('/objects/') ||
    lower.startsWith('https://') ||
    lower.startsWith('http://') ||
    lower.startsWith('blob:')
  );
}

function resolveContentImageUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!isSafeImageUrl(trimmed)) return '';
  if (trimmed.startsWith('/objects/')) {
    return resolveStorageUrl(trimmed);
  }
  return trimmed;
}

function clampAspect(rawAspect: number): number {
  if (!Number.isFinite(rawAspect) || rawAspect <= 0) return 1.5;
  return Math.max(0.35, Math.min(4.0, rawAspect));
}

// ─── Fullscreen Image Zoom Modal (1x / 2x toggle + scrollable pan) ───────────

function ImageZoomModal({
  payload,
  onClose,
}: {
  payload: ZoomImagePayload | null;
  onClose: () => void;
}) {
  const [zoomed, setZoomed] = useState(false);
  const [naturalAspect, setNaturalAspect] = useState<number>(payload?.aspect || 1.33);
  const [viewport, setViewport] = useState<{ width: number; height: number }>({
    width: 360,
    height: 600,
  });

  useEffect(() => {
    setZoomed(false);
    setNaturalAspect(payload?.aspect || 1.33);
  }, [payload?.uri, payload?.aspect]);

  const handleClose = useCallback(() => {
    setZoomed(false);
    onClose();
  }, [onClose]);

  const effectiveAspect = clampAspect(payload?.aspect || naturalAspect);
  const maxFitWidth = Math.max(240, viewport.width - 24);
  const maxFitHeight = Math.max(240, viewport.height - 24);

  let fitWidth = maxFitWidth;
  let fitHeight = fitWidth / effectiveAspect;
  if (fitHeight > maxFitHeight) {
    fitHeight = maxFitHeight;
    fitWidth = fitHeight * effectiveAspect;
  }

  const displayWidth = Math.round(zoomed ? fitWidth * 2 : fitWidth);
  const displayHeight = Math.round(zoomed ? fitHeight * 2 : fitHeight);

  return (
    <Modal
      visible={Boolean(payload)}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={handleClose}
    >
      <View style={styles.zoomOverlay}>
        <View style={styles.zoomTopBar}>
          <Text style={styles.zoomCaption} numberOfLines={1}>
            {payload?.alt || 'Original Image'}
          </Text>
          <View style={styles.zoomControls}>
            <TouchableOpacity
              testID="image-zoom-toggle"
              onPress={() => setZoomed((z) => !z)}
              style={styles.zoomControlBtn}
              accessibilityRole="button"
              accessibilityLabel={zoomed ? 'Zoom out to 1x' : 'Zoom in to 2x'}
            >
              <Feather name={zoomed ? 'zoom-out' : 'zoom-in'} size={15} color="#FFFFFF" />
              <Text style={styles.zoomControlLabel}>{zoomed ? '2x' : '1x'}</Text>
            </TouchableOpacity>
            <TouchableOpacity
              testID="image-zoom-close"
              onPress={handleClose}
              style={styles.zoomCloseBtn}
              accessibilityRole="button"
              accessibilityLabel="Close image preview"
            >
              <Feather name="x" size={18} color="#FFFFFF" />
            </TouchableOpacity>
          </View>
        </View>

        <View
          style={styles.zoomViewport}
          onLayout={(e) => {
            const { width, height } = e.nativeEvent.layout;
            if (width > 0 && height > 0) {
              setViewport({ width, height });
            }
          }}
        >
          {payload ? (
            <ScrollView
              style={{ flex: 1, width: '100%' }}
              contentContainerStyle={styles.zoomScrollOuter}
              maximumZoomScale={3}
              minimumZoomScale={1}
              showsVerticalScrollIndicator={zoomed}
              showsHorizontalScrollIndicator={false}
              bouncesZoom
            >
              <ScrollView
                horizontal
                scrollEnabled={zoomed}
                contentContainerStyle={styles.zoomScrollInner}
                showsHorizontalScrollIndicator={zoomed}
              >
                <TouchableOpacity
                  activeOpacity={0.96}
                  onPress={() => setZoomed((z) => !z)}
                  accessibilityLabel={zoomed ? 'Tap to reset zoom' : 'Tap to zoom in'}
                >
                  <Image
                    source={{ uri: payload.uri }}
                    style={{ width: displayWidth, height: displayHeight }}
                    contentFit="contain"
                    cachePolicy="disk"
                    onLoad={(e) => {
                      const w = e.source?.width;
                      const h = e.source?.height;
                      if (w && h) {
                        setNaturalAspect(clampAspect(w / h));
                      }
                    }}
                  />
                </TouchableOpacity>
              </ScrollView>
            </ScrollView>
          ) : null}
        </View>
      </View>
    </Modal>
  );
}

// ─── Paper-Framed Responsive Image (tracks natural aspect ratio) ─────────────

function FramedContentImage({
  uri,
  alt,
  caption,
  borderColor,
  mutedInk,
  frameBg,
  onPressZoom,
  minHeight = 160,
  maxHeight = 680,
}: {
  uri: string;
  alt?: string;
  caption?: string;
  borderColor: string;
  mutedInk: string;
  frameBg: string;
  onPressZoom: (payload: ZoomImagePayload) => void;
  minHeight?: number;
  maxHeight?: number;
}) {
  const [frameWidth, setFrameWidth] = useState(0);
  const [aspect, setAspect] = useState<number>(1.5);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);

  const computedHeight = useMemo(() => {
    if (frameWidth <= 0) return Math.min(340, maxHeight);
    const naturalH = frameWidth / clampAspect(aspect);
    return Math.round(Math.max(minHeight, Math.min(maxHeight, naturalH)));
  }, [frameWidth, aspect, minHeight, maxHeight]);

  if (!uri) return null;

  if (failed) {
    return (
      <View
        style={[
          styles.imageFallbackBox,
          { backgroundColor: frameBg, borderColor },
        ]}
      >
        <Feather name="image" size={18} color={mutedInk} />
        <Text style={[styles.imageFallbackText, { color: mutedInk }]} numberOfLines={2}>
          {caption || alt || 'Image unavailable'}
        </Text>
      </View>
    );
  }

  const label = (caption || alt || '').trim();

  return (
    <View style={styles.framedImageWrap}>
      <TouchableOpacity
        activeOpacity={0.92}
        onPress={() => onPressZoom({ uri, alt: label || undefined, aspect: loaded ? aspect : undefined })}
        style={[
          styles.framedImageCard,
          { backgroundColor: frameBg, borderColor },
        ]}
        accessibilityRole="button"
        accessibilityLabel={label ? `View image fullscreen: ${label}` : 'View image fullscreen'}
      >
        <View
          style={{ width: '100%' }}
          onLayout={(e) => {
            const w = e.nativeEvent.layout.width;
            if (w > 0 && Math.abs(w - frameWidth) > 1) {
              setFrameWidth(w);
            }
          }}
        >
          <Image
            source={{ uri }}
            style={{
              width: '100%',
              height: computedHeight,
              borderRadius: 6,
            }}
            contentFit="contain"
            cachePolicy="disk"
            transition={150}
            onLoad={(e) => {
              const w = e.source?.width;
              const h = e.source?.height;
              if (w && h) {
                setAspect(clampAspect(w / h));
              }
              setLoaded(true);
            }}
            onError={() => setFailed(true)}
          />
        </View>
        <View style={styles.imageZoomHint} pointerEvents="none">
          <Feather name="maximize-2" size={12} color="#FFFFFF" />
        </View>
      </TouchableOpacity>
      {label ? (
        <Text style={[styles.imageCaption, { color: mutedInk }]} numberOfLines={3}>
          {label}
        </Text>
      ) : null}
    </View>
  );
}

// ─── Inline Markdown Formatter (images, code, bold, strike, italic, links) ──

function renderInlineMarkdown(
  text: string,
  baseStyle: any,
  colors: { ink: string; accent: string; codeBg: string; border: string },
  onPressImage?: (payload: ZoomImagePayload) => void,
): React.ReactNode[] {
  // Match ![alt](url) strictly BEFORE [text](url) so inline images are never mangled
  const tokenRegex =
    /(`[^`]+`|\*\*[^*]+\*\*|__[^_]+__|~~[^~]+~~|\*[^*\n]+\*|_[^_\n]+_|!\[[^\]]*\]\([^)]+\)|\[[^\]]+\]\([^)]+\))/g;
  const parts: React.ReactNode[] = [];
  let lastIdx = 0;
  let match: RegExpExecArray | null;
  let keyIdx = 0;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIdx) {
      parts.push(text.slice(lastIdx, match.index));
    }
    const token = match[0];
    keyIdx += 1;

    if (token.startsWith('`') && token.endsWith('`')) {
      parts.push(
        <Text
          key={`md-code-${keyIdx}`}
          style={[
            baseStyle,
            {
              fontFamily: Platform.OS === 'web' ? 'monospace' : 'Courier',
              fontSize: Math.max(12, Math.round((baseStyle.fontSize || 16) * 0.88)),
              backgroundColor: colors.codeBg,
              color: colors.ink,
            },
          ]}
        >
          {' '}
          {token.slice(1, -1)}{' '}
        </Text>,
      );
    } else if (
      (token.startsWith('**') && token.endsWith('**')) ||
      (token.startsWith('__') && token.endsWith('__'))
    ) {
      parts.push(
        <Text key={`md-b-${keyIdx}`} style={[baseStyle, { fontWeight: '700' }]}>
          {token.slice(2, -2)}
        </Text>,
      );
    } else if (token.startsWith('~~') && token.endsWith('~~')) {
      parts.push(
        <Text
          key={`md-s-${keyIdx}`}
          style={[baseStyle, { textDecorationLine: 'line-through', opacity: 0.72 }]}
        >
          {token.slice(2, -2)}
        </Text>,
      );
    } else if (
      (token.startsWith('*') && token.endsWith('*')) ||
      (token.startsWith('_') && token.endsWith('_'))
    ) {
      parts.push(
        <Text key={`md-i-${keyIdx}`} style={[baseStyle, { fontStyle: 'italic' }]}>
          {token.slice(1, -1)}
        </Text>,
      );
    } else if (token.startsWith('![')) {
      const imgMatch = token.match(/^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)$/);
      if (imgMatch) {
        const alt = (imgMatch[1] || imgMatch[3] || 'Image').trim();
        const resolvedUri = resolveContentImageUrl(imgMatch[2]);
        parts.push(
          <Text
            key={`md-img-${keyIdx}`}
            onPress={
              resolvedUri && onPressImage
                ? () => onPressImage({ uri: resolvedUri, alt })
                : undefined
            }
            style={[
              baseStyle,
              {
                backgroundColor: colors.codeBg,
                color: resolvedUri ? colors.accent : colors.ink,
                fontFamily: 'Inter_500Medium',
                fontSize: Math.max(12, Math.round((baseStyle.fontSize || 16) * 0.9)),
              },
            ]}
          >
            {` [${alt}] `}
          </Text>,
        );
      } else {
        parts.push(token);
      }
    } else if (token.startsWith('[')) {
      const linkMatch = token.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
      if (linkMatch) {
        parts.push(
          <Text
            key={`md-a-${keyIdx}`}
            style={[baseStyle, { color: colors.accent, textDecorationLine: 'underline' }]}
          >
            {linkMatch[1]}
          </Text>,
        );
      } else {
        parts.push(token);
      }
    } else {
      parts.push(token);
    }

    lastIdx = match.index + token.length;
  }

  if (lastIdx < text.length) {
    parts.push(text.slice(lastIdx));
  }
  return parts;
}

// ─── Structured Markdown Block Parser (lossless: keeps every line & image) ───

const STANDALONE_MD_IMAGE_RE = /^\s*!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)\s*$/;

type MdBlock =
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'code'; lang: string; code: string }
  | { kind: 'table'; headers: string[]; rows: string[][] }
  | { kind: 'quote'; lines: string[] }
  | { kind: 'list'; items: Array<{ marker: string; indent: number; checked?: boolean; text: string }> }
  | { kind: 'image'; alt: string; url: string; title?: string }
  | { kind: 'hr' }
  | { kind: 'paragraph'; text: string };

function isTableSeparatorLine(line: string): boolean {
  const trimmed = line.trim();
  return /^\|?(?:\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?$/.test(trimmed);
}

function splitTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim());
}

function parseMarkdownBlocks(raw: string): MdBlock[] {
  const lines = raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const blocks: MdBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // 1. Fenced code block
    const fenceMatch = line.match(/^\s*(?:```|~~~)\s*([^\s]*)/);
    if (fenceMatch) {
      const lang = fenceMatch[1] || '';
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !/^\s*(?:```|~~~)\s*$/.test(lines[i])) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1; // consume closing fence
      blocks.push({ kind: 'code', lang, code: codeLines.join('\n') });
      continue;
    }

    // 2. Standalone image block (![alt](url "title"))
    const imageMatch = line.match(STANDALONE_MD_IMAGE_RE);
    if (imageMatch) {
      blocks.push({
        kind: 'image',
        alt: imageMatch[1] || '',
        url: imageMatch[2],
        ...(imageMatch[3] ? { title: imageMatch[3] } : {}),
      });
      i += 1;
      continue;
    }

    // 3. Heading (# .. ######)
    const headingMatch = line.match(/^\s*(#{1,6})\s+(.+?)\s*#*$/);
    if (headingMatch) {
      blocks.push({
        kind: 'heading',
        level: headingMatch[1].length,
        text: headingMatch[2],
      });
      i += 1;
      continue;
    }

    // 4. Horizontal rule
    if (/^\s*(?:[-*_]\s*){3,}$/.test(line)) {
      blocks.push({ kind: 'hr' });
      i += 1;
      continue;
    }

    // 5. Markdown pipe table
    if (
      line.includes('|') &&
      i + 1 < lines.length &&
      isTableSeparatorLine(lines[i + 1])
    ) {
      const headers = splitTableRow(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
        rows.push(splitTableRow(lines[i]));
        i += 1;
      }
      blocks.push({ kind: 'table', headers, rows });
      continue;
    }

    // 6. Blockquote
    if (/^\s*>\s?/.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^\s*>\s?/, ''));
        i += 1;
      }
      blocks.push({ kind: 'quote', lines: quoteLines });
      continue;
    }

    // 7. List (ordered, unordered, or task list)
    const listLineRegex = /^(\s*)([-*+]|\d+\.)\s+(?:\[([ xX])\]\s+)?(.+)$/;
    if (listLineRegex.test(line)) {
      const items: Array<{ marker: string; indent: number; checked?: boolean; text: string }> = [];
      while (i < lines.length) {
        const m = lines[i].match(listLineRegex);
        if (!m) break;
        const indent = Math.min(3, Math.floor(m[1].length / 2));
        const marker = m[2];
        const checked = m[3] !== undefined ? m[3].toLowerCase() === 'x' : undefined;
        items.push({ marker, indent, checked, text: m[4] });
        i += 1;
      }
      blocks.push({ kind: 'list', items });
      continue;
    }

    // 8. Paragraph — collect contiguous prose lines until blank line or structural marker
    const paraLines: string[] = [line];
    i += 1;
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !/^\s*(?:```|~~~|#{1,6}\s|>\s?|(?:[-*_]\s*){3,}$)/.test(lines[i]) &&
      !STANDALONE_MD_IMAGE_RE.test(lines[i]) &&
      !listLineRegex.test(lines[i]) &&
      !(lines[i].includes('|') && i + 1 < lines.length && isTableSeparatorLine(lines[i + 1]))
    ) {
      paraLines.push(lines[i]);
      i += 1;
    }
    blocks.push({ kind: 'paragraph', text: paraLines.join('\n') });
  }

  return blocks;
}

// ─── Lightweight Pure-TS HTML Block + Image Extractor (Native Mobile) ────────

type HtmlDocBlock =
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'paragraph'; text: string }
  | { kind: 'quote'; text: string }
  | { kind: 'list-item'; text: string }
  | { kind: 'image'; src: string; alt?: string; caption?: string }
  | { kind: 'code'; code: string }
  | { kind: 'hr' };

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;|&#39;/gi, "'")
    .replace(/&mdash;/gi, '—')
    .replace(/&ndash;/gi, '–')
    .replace(/&hellip;/gi, '…')
    .replace(/&lsquo;/gi, '‘')
    .replace(/&rsquo;/gi, '’')
    .replace(/&ldquo;/gi, '“')
    .replace(/&rdquo;/gi, '”')
    .replace(/&#(\d+);/g, (_, code) => {
      const n = Number(code);
      return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const n = parseInt(hex, 16);
      return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
    });
}

function getHtmlAttr(attrs: string, name: string): string | undefined {
  const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
  const m = attrs.match(re);
  if (!m) return undefined;
  return decodeHtmlEntities((m[1] ?? m[2] ?? m[3] ?? '').trim());
}

function stripTagsToText(fragment: string, preserveNewlines = false): string {
  let out = fragment.replace(/<br\s*\/?>/gi, preserveNewlines ? '\n' : ' ');
  out = out.replace(/<[^>]+>/g, '');
  out = decodeHtmlEntities(out);
  if (preserveNewlines) {
    return out.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trimEnd();
  }
  return out.replace(/\s+/g, ' ').trim();
}

function extractFirstSrcFromSrcset(srcset: string): string | undefined {
  const firstCandidate = srcset.split(',')[0]?.trim();
  if (!firstCandidate) return undefined;
  const url = firstCandidate.split(/\s+/)[0]?.trim();
  return url || undefined;
}

function parseImgTag(attrs: string): { src: string; alt?: string } | null {
  const rawSrc =
    getHtmlAttr(attrs, 'src') ||
    getHtmlAttr(attrs, 'data-src') ||
    (() => {
      const srcset = getHtmlAttr(attrs, 'srcset');
      return srcset ? extractFirstSrcFromSrcset(srcset) : undefined;
    })();
  if (!rawSrc) return null;
  const resolved = resolveContentImageUrl(rawSrc);
  if (!resolved) return null;
  const alt = getHtmlAttr(attrs, 'alt') || getHtmlAttr(attrs, 'title') || undefined;
  return { src: resolved, alt };
}

function pushTextWithInlineImages(
  blocks: HtmlDocBlock[],
  kind: 'heading' | 'paragraph' | 'quote' | 'list-item',
  innerHtml: string,
  level = 2,
): void {
  const imgRe = /<img\b([^>]*)>/gi;
  let cursor = 0;
  let match: RegExpExecArray | null;

  const pushText = (raw: string) => {
    const text = stripTagsToText(raw);
    if (!text) return;
    if (kind === 'heading') {
      blocks.push({ kind: 'heading', level, text });
    } else if (kind === 'quote') {
      blocks.push({ kind: 'quote', text });
    } else if (kind === 'list-item') {
      blocks.push({ kind: 'list-item', text });
    } else {
      blocks.push({ kind: 'paragraph', text });
    }
  };

  while ((match = imgRe.exec(innerHtml)) !== null) {
    if (match.index > cursor) {
      pushText(innerHtml.slice(cursor, match.index));
    }
    const img = parseImgTag(match[1]);
    if (img) {
      blocks.push({ kind: 'image', src: img.src, alt: img.alt });
    }
    cursor = match.index + match[0].length;
  }

  if (cursor < innerHtml.length) {
    pushText(innerHtml.slice(cursor));
  }
}

export function parseHtmlBlocksWithImages(html: string): HtmlDocBlock[] {
  let cleaned = sanitizeHtmlForPreview(html);
  // Extract <body> if full HTML document
  const bodyMatch = cleaned.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);
  if (bodyMatch) {
    cleaned = bodyMatch[1];
  }
  cleaned = cleaned
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<head\b[^>]*>[\s\S]*?<\/head>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, '');

  const blocks: HtmlDocBlock[] = [];
  // Single-pass ordered matcher preserves exact document order of text and images
  const blockRe =
    /<figure\b[^>]*>([\s\S]*?)<\/figure>|<pre\b[^>]*>([\s\S]*?)<\/pre>|<h([1-6])\b[^>]*>([\s\S]*?)<\/h\3>|<blockquote\b[^>]*>([\s\S]*?)<\/blockquote>|<li\b[^>]*>([\s\S]*?)<\/li>|<p\b[^>]*>([\s\S]*?)<\/p>|<hr\b[^>]*\/?>|<img\b([^>]*)>/gi;

  let cursor = 0;
  let match: RegExpExecArray | null;

  const flushLooseSlice = (slice: string) => {
    const trimmed = slice.trim();
    if (!trimmed) return;
    // Preserve paragraphs separated by explicit breaks or block closes
    const parts = trimmed.split(/(?:<\/(?:div|section|article|header|footer|tr|table)>|<br\s*\/?>\s*<br\s*\/?>)/i);
    for (const part of parts) {
      const text = stripTagsToText(part);
      if (text) {
        blocks.push({ kind: 'paragraph', text });
      }
    }
  };

  while ((match = blockRe.exec(cleaned)) !== null) {
    if (match.index > cursor) {
      flushLooseSlice(cleaned.slice(cursor, match.index));
    }

    if (match[1] !== undefined) {
      // <figure> ... </figure>
      const figureInner = match[1];
      const capMatch = figureInner.match(/<figcaption\b[^>]*>([\s\S]*?)<\/figcaption>/i);
      const caption = capMatch ? stripTagsToText(capMatch[1]) : undefined;
      const figImgs = [...figureInner.matchAll(/<img\b([^>]*)>/gi)];
      if (figImgs.length > 0) {
        figImgs.forEach((im, idx) => {
          const parsed = parseImgTag(im[1]);
          if (parsed) {
            blocks.push({
              kind: 'image',
              src: parsed.src,
              alt: parsed.alt,
              caption: idx === figImgs.length - 1 ? caption : undefined,
            });
          }
        });
      } else if (caption) {
        blocks.push({ kind: 'paragraph', text: caption });
      }
    } else if (match[2] !== undefined) {
      // <pre> ... </pre>
      const codeText = stripTagsToText(match[2], true);
      if (codeText.trim()) {
        blocks.push({ kind: 'code', code: codeText });
      }
    } else if (match[3] !== undefined && match[4] !== undefined) {
      // <h1>..<h6>
      pushTextWithInlineImages(blocks, 'heading', match[4], Number(match[3]));
    } else if (match[5] !== undefined) {
      // <blockquote>
      pushTextWithInlineImages(blocks, 'quote', match[5]);
    } else if (match[6] !== undefined) {
      // <li>
      pushTextWithInlineImages(blocks, 'list-item', match[6]);
    } else if (match[7] !== undefined) {
      // <p>
      pushTextWithInlineImages(blocks, 'paragraph', match[7]);
    } else if (match[8] !== undefined) {
      // standalone <img>
      const img = parseImgTag(match[8]);
      if (img) {
        blocks.push({ kind: 'image', src: img.src, alt: img.alt });
      }
    } else {
      // <hr>
      blocks.push({ kind: 'hr' });
    }

    cursor = match.index + match[0].length;
  }

  if (cursor < cleaned.length) {
    flushLooseSlice(cleaned.slice(cursor));
  }

  return blocks;
}

// ─── Sandboxed HTML Document Frame (Web) ─────────────────────────────────────

function rewriteRelativeObjectImages(html: string): string {
  return html.replace(
    /(\bsrc\s*=\s*["'])(\/objects\/[^"']+)(["'])/gi,
    (_, prefix, path, quote) => `${prefix}${resolveStorageUrl(path)}${quote}`,
  );
}

function WebOriginalHtmlFrame({
  rawHtml,
  fileName,
  segmentIndex,
  totalSegments,
  borderColor,
  mutedInk,
}: {
  rawHtml: string;
  fileName?: string;
  segmentIndex: number;
  totalSegments: number;
  borderColor: string;
  mutedInk: string;
}) {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [frameHeight, setFrameHeight] = useState(580);

  const safeDoc = useMemo(() => {
    const cleaned = rewriteRelativeObjectImages(sanitizeHtmlForPreview(rawHtml));
    const cspMeta = `<meta http-equiv="Content-Security-Policy" content="script-src 'none'; object-src 'none'; base-uri 'none'; img-src https: http: data: blob: 'self';">`;
    const baseStyle = `<style>html,body{margin:0;padding:24px 28px;box-sizing:border-box;overflow-wrap:anywhere;word-break:normal;}img,figure img,picture img{max-width:100%;height:auto;border-radius:10px;display:block;margin:16px auto;}figure{margin:18px 0;text-align:center;}figcaption{font-size:13px;opacity:0.72;margin-top:6px;}table,pre,svg{max-width:100%;height:auto;}</style>`;
    if (/<html[\s>]/i.test(cleaned)) {
      if (/<head[\s>]/i.test(cleaned)) {
        return cleaned.replace(/<head([^>]*)>/i, `<head$1>${cspMeta}${baseStyle}`);
      }
      return cleaned.replace(/<html([^>]*)>/i, `<html$1><head>${cspMeta}${baseStyle}</head>`);
    }
    return `<!doctype html><html><head><meta charset="utf-8">${cspMeta}${baseStyle}</head><body>${cleaned}</body></html>`;
  }, [rawHtml]);

  const measureFrame = useCallback(() => {
    try {
      const doc = iframeRef.current?.contentDocument;
      if (!doc) return;
      const bodyH = doc.body?.scrollHeight || 0;
      const docH = doc.documentElement?.scrollHeight || 0;
      const next = Math.max(360, Math.min(12000, Math.max(bodyH, docH) + 36));
      setFrameHeight(next);
    } catch {
      // Keep default comfortable height if cross-origin restricted
    }
  }, []);

  const handleFrameLoad = useCallback(() => {
    measureFrame();
    try {
      const doc = iframeRef.current?.contentDocument;
      if (!doc) return;
      const imgs = doc.querySelectorAll('img');
      imgs.forEach((img) => {
        if (!img.complete) {
          img.addEventListener('load', measureFrame, { once: true });
          img.addEventListener('error', measureFrame, { once: true });
        }
      });
    } catch {
      // Ignore if restricted
    }
  }, [measureFrame]);

  return (
    <View style={styles.docOuterWrap} testID="original-html-viewer">
      <View style={[styles.htmlSheet, { borderColor }]}>
        <View style={[styles.docMetaStrip, { borderBottomColor: borderColor }]}>
          <Feather name="code" size={13} color={mutedInk} />
          <Text style={[styles.docMetaText, { color: mutedInk }]} numberOfLines={1}>
            {fileName || 'Original HTML Document'} · Original Layout
            {totalSegments > 1 ? ` · Checkpoint ${segmentIndex + 1} of ${totalSegments}` : ''}
          </Text>
        </View>
        {/* @ts-ignore — sandboxed iframe without allow-scripts guarantees zero JS execution */}
        <iframe
          ref={iframeRef}
          title={fileName || 'Original HTML Document'}
          srcDoc={safeDoc}
          sandbox="allow-same-origin"
          onLoad={handleFrameLoad}
          style={{
            width: '100%',
            height: frameHeight,
            border: 'none',
            backgroundColor: '#FFFFFF',
            display: 'block',
            overflow: 'auto',
          }}
        />
      </View>
    </View>
  );
}

// ─── Main Original Document View ─────────────────────────────────────────────

export function OriginalDocumentView({
  format,
  fileName,
  rawContent = '',
  originalHtml,
  originalFileUrl,
  segmentIndex,
  totalSegments,
  fontSize,
  lineHeight,
  paperTheme,
  coverColor,
}: OriginalDocumentViewProps) {
  const palette = PAPER_PALETTES[paperTheme] ?? PAPER_PALETTES.paper;
  const { t } = useLanguage();
  const [monoText, setMonoText] = useState(false);
  const [zoomImage, setZoomImage] = useState<ZoomImagePayload | null>(null);
  const [standaloneAspect, setStandaloneAspect] = useState<number>(1.33);
  const [standaloneWidth, setStandaloneWidth] = useState<number>(0);

  const mdBlocks = useMemo(
    () => (format === 'markdown' ? parseMarkdownBlocks(rawContent) : []),
    [format, rawContent],
  );

  const htmlBlocks = useMemo(
    () =>
      format === 'html' && originalHtml && Platform.OS !== 'web'
        ? parseHtmlBlocksWithImages(originalHtml)
        : [],
    [format, originalHtml],
  );

  // 1a. Original HTML File (Web: sandboxed full-fidelity HTML frame)
  if (format === 'html' && originalHtml && Platform.OS === 'web') {
    return (
      <WebOriginalHtmlFrame
        rawHtml={originalHtml}
        fileName={fileName}
        segmentIndex={segmentIndex}
        totalSegments={totalSegments}
        borderColor={palette.border}
        mutedInk={palette.mutedInk}
      />
    );
  }

  // 1b. Original HTML File (Native Mobile: ordered blocks + inline expo-image)
  if (format === 'html' && originalHtml && Platform.OS !== 'web' && htmlBlocks.length > 0) {
    return (
      <View style={styles.docOuterWrap} testID="original-html-native-viewer">
        <View
          style={[
            styles.sheetCard,
            { backgroundColor: palette.pageBg, borderColor: palette.border },
          ]}
        >
          <View style={[styles.docMetaStrip, { borderBottomColor: palette.border }]}>
            <View style={styles.docMetaLeft}>
              <Feather name="globe" size={13} color={palette.mutedInk} />
              <Text style={[styles.docMetaText, { color: palette.mutedInk }]} numberOfLines={1}>
                {fileName || 'Original HTML Document'} · Original Layout
                {totalSegments > 1 ? ` · Section ${segmentIndex + 1} of ${totalSegments}` : ''}
              </Text>
            </View>
          </View>

          <View style={styles.sheetBody}>
            {htmlBlocks.map((block, idx) => {
              if (block.kind === 'image') {
                return (
                  <FramedContentImage
                    key={`hi-${idx}`}
                    uri={block.src}
                    alt={block.alt}
                    caption={block.caption}
                    borderColor={palette.border}
                    mutedInk={palette.mutedInk}
                    frameBg={palette.calloutBg}
                    onPressZoom={setZoomImage}
                  />
                );
              }

              if (block.kind === 'heading') {
                const scale =
                  block.level === 1
                    ? 1.5
                    : block.level === 2
                    ? 1.3
                    : block.level === 3
                    ? 1.15
                    : 1.05;
                return (
                  <View
                    key={`hh-${idx}`}
                    style={[
                      styles.mdHeadingWrap,
                      block.level <= 2 && {
                        borderBottomWidth: StyleSheet.hairlineWidth,
                        borderBottomColor: palette.rule,
                        paddingBottom: 6,
                      },
                    ]}
                  >
                    <Text
                      selectable
                      style={{
                        color: palette.ink,
                        fontSize: Math.round(fontSize * scale),
                        lineHeight: Math.round(fontSize * scale * 1.35),
                        fontFamily: block.level <= 2 ? 'Newsreader_700Bold' : 'Inter_700Bold',
                      }}
                    >
                      {block.text}
                    </Text>
                  </View>
                );
              }

              if (block.kind === 'quote') {
                return (
                  <View
                    key={`hq-${idx}`}
                    style={[
                      styles.mdQuote,
                      { borderLeftColor: coverColor, backgroundColor: palette.calloutBg },
                    ]}
                  >
                    <Text
                      selectable
                      style={{
                        color: palette.secondaryInk,
                        fontSize,
                        lineHeight,
                        fontFamily: 'Newsreader_400Regular_Italic',
                      }}
                    >
                      {block.text}
                    </Text>
                  </View>
                );
              }

              if (block.kind === 'list-item') {
                return (
                  <View key={`hl-${idx}`} style={styles.mdListItem}>
                    <Text style={[styles.mdListBullet, { color: coverColor, fontSize }]}>•</Text>
                    <Text
                      selectable
                      style={{
                        flex: 1,
                        color: palette.ink,
                        fontSize,
                        lineHeight,
                        fontFamily: 'Inter_400Regular',
                      }}
                    >
                      {block.text}
                    </Text>
                  </View>
                );
              }

              if (block.kind === 'code') {
                return (
                  <View
                    key={`hc-${idx}`}
                    style={[
                      styles.mdCodeBlock,
                      { backgroundColor: palette.calloutBg, borderColor: palette.border },
                    ]}
                  >
                    <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                      <Text
                        selectable
                        style={[
                          styles.mdCodeText,
                          {
                            color: palette.ink,
                            fontSize: Math.max(12.5, fontSize - 2),
                            lineHeight: Math.round(Math.max(12.5, fontSize - 2) * 1.55),
                          },
                        ]}
                      >
                        {block.code}
                      </Text>
                    </ScrollView>
                  </View>
                );
              }

              if (block.kind === 'hr') {
                return (
                  <View
                    key={`hhr-${idx}`}
                    style={[styles.mdHr, { backgroundColor: palette.rule }]}
                  />
                );
              }

              return (
                <Text
                  key={`hp-${idx}`}
                  selectable
                  style={[
                    styles.mdParagraph,
                    {
                      color: palette.ink,
                      fontSize,
                      lineHeight,
                      fontFamily: 'Inter_400Regular',
                    },
                  ]}
                >
                  {block.text}
                </Text>
              );
            })}
          </View>
        </View>
        <ImageZoomModal payload={zoomImage} onClose={() => setZoomImage(null)} />
      </View>
    );
  }

  // 2. Original Image File (responsive natural aspect ratio + fullscreen zoom modal)
  if (format === 'image' && originalFileUrl) {
    const uri = resolveStorageUrl(originalFileUrl);
    const computedHeight =
      standaloneWidth > 0
        ? Math.round(Math.max(220, Math.min(920, standaloneWidth / clampAspect(standaloneAspect))))
        : 420;

    return (
      <View style={styles.docOuterWrap} testID="original-image-viewer">
        <View
          style={[
            styles.sheetCard,
            { backgroundColor: palette.pageBg, borderColor: palette.border },
          ]}
        >
          <View style={[styles.docMetaStrip, { borderBottomColor: palette.border }]}>
            <View style={styles.docMetaLeft}>
              <Feather name="image" size={13} color={palette.mutedInk} />
              <Text style={[styles.docMetaText, { color: palette.mutedInk }]} numberOfLines={1}>
                {fileName || 'Original Image'}
              </Text>
            </View>
            <TouchableOpacity
              testID="original-image-zoom-btn"
              onPress={() =>
                setZoomImage({ uri, alt: fileName || 'Original Image', aspect: standaloneAspect })
              }
              style={[
                styles.monoPill,
                { backgroundColor: palette.calloutBg, borderColor: palette.border },
              ]}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                <Feather name="maximize-2" size={11} color={palette.mutedInk} />
                <Text style={[styles.monoPillText, { color: palette.mutedInk }]}>{t('reader.zoom')}</Text>
              </View>
            </TouchableOpacity>
          </View>
          <TouchableOpacity
            activeOpacity={0.94}
            onPress={() =>
              setZoomImage({ uri, alt: fileName || 'Original Image', aspect: standaloneAspect })
            }
            style={styles.standaloneImageBody}
            accessibilityRole="button"
            accessibilityLabel={t('reader.tapToZoom')}
          >
            <View
              style={{ width: '100%' }}
              onLayout={(e) => {
                const w = e.nativeEvent.layout.width;
                if (w > 0 && Math.abs(w - standaloneWidth) > 1) {
                  setStandaloneWidth(w);
                }
              }}
            >
              <Image
                source={{ uri }}
                style={{
                  width: '100%',
                  height: computedHeight,
                  borderRadius: 8,
                  backgroundColor: '#FFFFFF',
                }}
                contentFit="contain"
                cachePolicy="disk"
                transition={150}
                onLoad={(e) => {
                  const w = e.source?.width;
                  const h = e.source?.height;
                  if (w && h) {
                    setStandaloneAspect(clampAspect(w / h));
                  }
                }}
              />
            </View>
            <Text style={[styles.imageCaption, { color: palette.mutedInk }]}>
              {t('reader.tapToZoom')}
            </Text>
          </TouchableOpacity>
        </View>
        <ImageZoomModal payload={zoomImage} onClose={() => setZoomImage(null)} />
      </View>
    );
  }

  // 3. Original Markdown File
  if (format === 'markdown') {
    const inlineColors = {
      ink: palette.ink,
      accent: coverColor,
      codeBg: palette.calloutBg,
      border: palette.border,
    };

    return (
      <View style={styles.docOuterWrap} testID="original-markdown-viewer">
        <View
          style={[
            styles.sheetCard,
            { backgroundColor: palette.pageBg, borderColor: palette.border },
          ]}
        >
          <View style={[styles.docMetaStrip, { borderBottomColor: palette.border }]}>
            <Feather name="file-text" size={13} color={palette.mutedInk} />
            <Text style={[styles.docMetaText, { color: palette.mutedInk }]} numberOfLines={1}>
              {fileName || 'Original Markdown'} · Section {segmentIndex + 1} of {totalSegments}
            </Text>
          </View>

          <View style={styles.sheetBody}>
            {mdBlocks.map((block, idx) => {
              if (block.kind === 'image') {
                const resolvedUri = resolveContentImageUrl(block.url);
                if (!resolvedUri) return null;
                return (
                  <FramedContentImage
                    key={`img-${idx}`}
                    uri={resolvedUri}
                    alt={block.alt}
                    caption={block.alt || block.title}
                    borderColor={palette.border}
                    mutedInk={palette.mutedInk}
                    frameBg={palette.calloutBg}
                    onPressZoom={setZoomImage}
                  />
                );
              }

              if (block.kind === 'heading') {
                const scale =
                  block.level === 1
                    ? 1.55
                    : block.level === 2
                    ? 1.32
                    : block.level === 3
                    ? 1.15
                    : 1.05;
                const headingStyle = {
                  color: palette.ink,
                  fontSize: Math.round(fontSize * scale),
                  lineHeight: Math.round(fontSize * scale * 1.35),
                  fontFamily: block.level <= 2 ? 'Newsreader_700Bold' : 'Inter_700Bold',
                };
                return (
                  <View
                    key={`h-${idx}`}
                    style={[
                      styles.mdHeadingWrap,
                      block.level <= 2 && {
                        borderBottomWidth: StyleSheet.hairlineWidth,
                        borderBottomColor: palette.rule,
                        paddingBottom: 8,
                      },
                    ]}
                  >
                    <Text style={headingStyle}>
                      {renderInlineMarkdown(block.text, headingStyle, inlineColors, setZoomImage)}
                    </Text>
                  </View>
                );
              }

              if (block.kind === 'hr') {
                return (
                  <View
                    key={`hr-${idx}`}
                    style={[styles.mdHr, { backgroundColor: palette.rule }]}
                  />
                );
              }

              if (block.kind === 'code') {
                return (
                  <View
                    key={`code-${idx}`}
                    style={[
                      styles.mdCodeBlock,
                      { backgroundColor: palette.calloutBg, borderColor: palette.border },
                    ]}
                  >
                    {block.lang ? (
                      <Text style={[styles.mdCodeLang, { color: palette.mutedInk }]}>
                        {block.lang}
                      </Text>
                    ) : null}
                    <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                      <Text
                        selectable
                        style={[
                          styles.mdCodeText,
                          {
                            color: palette.ink,
                            fontSize: Math.max(12.5, fontSize - 2),
                            lineHeight: Math.round(Math.max(12.5, fontSize - 2) * 1.55),
                          },
                        ]}
                      >
                        {block.code}
                      </Text>
                    </ScrollView>
                  </View>
                );
              }

              if (block.kind === 'table') {
                const colWidths = block.headers.map((header, ci) => {
                  const longest = Math.max(
                    header.length,
                    ...block.rows.map((r) => (r[ci] ?? '').length),
                  );
                  return Math.max(120, Math.min(260, longest * 9 + 28));
                });
                const rawTotal = colWidths.reduce((a, b) => a + b, 0);
                const minFullWidth = 620;
                const finalWidths =
                  rawTotal < minFullWidth && colWidths.length > 0
                    ? colWidths.map((w) => Math.round((w / rawTotal) * minFullWidth))
                    : colWidths;

                return (
                  <ScrollView
                    key={`tbl-${idx}`}
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    style={{ marginVertical: 10 }}
                  >
                    <View style={[styles.mdTable, { borderColor: palette.border }]}>
                      <View
                        style={[
                          styles.mdTableRow,
                          {
                            backgroundColor: palette.calloutBg,
                            borderBottomColor: palette.border,
                          },
                        ]}
                      >
                        {block.headers.map((h, ci) => (
                          <View
                            key={`th-${ci}`}
                            style={[
                              styles.mdTableCell,
                              { width: finalWidths[ci] },
                              ci > 0 && { borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: palette.border },
                            ]}
                          >
                            <Text
                              style={[
                                styles.mdTableHeaderText,
                                { color: palette.ink, fontSize: Math.max(13, fontSize - 1) },
                              ]}
                            >
                              {renderInlineMarkdown(
                                h,
                                { color: palette.ink, fontSize: Math.max(13, fontSize - 1), fontWeight: '700' },
                                inlineColors,
                                setZoomImage,
                              )}
                            </Text>
                          </View>
                        ))}
                      </View>
                      {block.rows.map((row, ri) => (
                        <View
                          key={`tr-${ri}`}
                          style={[
                            styles.mdTableRow,
                            ri < block.rows.length - 1 && {
                              borderBottomColor: palette.border,
                            },
                          ]}
                        >
                          {block.headers.map((_, ci) => (
                            <View
                              key={`td-${ci}`}
                              style={[
                                styles.mdTableCell,
                                { width: finalWidths[ci] },
                                ci > 0 && {
                                  borderLeftWidth: StyleSheet.hairlineWidth,
                                  borderLeftColor: palette.border,
                                },
                              ]}
                            >
                              <Text
                                style={[
                                  styles.mdTableCellText,
                                  { color: palette.ink, fontSize: Math.max(13, fontSize - 1) },
                                ]}
                              >
                                {renderInlineMarkdown(
                                  row[ci] ?? '',
                                  { color: palette.ink, fontSize: Math.max(13, fontSize - 1) },
                                  inlineColors,
                                  setZoomImage,
                                )}
                              </Text>
                            </View>
                          ))}
                        </View>
                      ))}
                    </View>
                  </ScrollView>
                );
              }

              if (block.kind === 'quote') {
                const quoteStyle = {
                  color: palette.secondaryInk,
                  fontSize,
                  lineHeight,
                  fontFamily: 'Newsreader_400Regular_Italic',
                };
                return (
                  <View
                    key={`q-${idx}`}
                    style={[
                      styles.mdQuote,
                      { borderLeftColor: coverColor, backgroundColor: palette.calloutBg },
                    ]}
                  >
                    <Text selectable style={quoteStyle}>
                      {renderInlineMarkdown(block.lines.join('\n'), quoteStyle, inlineColors, setZoomImage)}
                    </Text>
                  </View>
                );
              }

              if (block.kind === 'list') {
                const itemStyle = {
                  color: palette.ink,
                  fontSize,
                  lineHeight,
                  fontFamily: 'Inter_400Regular',
                };
                return (
                  <View key={`lst-${idx}`} style={styles.mdList}>
                    {block.items.map((item, li) => (
                      <View
                        key={`li-${li}`}
                        style={[styles.mdListItem, { paddingLeft: item.indent * 18 }]}
                      >
                        <Text style={[styles.mdListBullet, { color: coverColor, fontSize }]}>
                          {item.checked !== undefined
                            ? item.checked
                              ? '☑'
                              : '☐'
                            : /^[-*+]$/.test(item.marker)
                            ? '•'
                            : item.marker}
                        </Text>
                        <Text selectable style={[itemStyle, { flex: 1 }]}>
                          {renderInlineMarkdown(item.text, itemStyle, inlineColors, setZoomImage)}
                        </Text>
                      </View>
                    ))}
                  </View>
                );
              }

              const paraStyle = {
                color: palette.ink,
                fontSize,
                lineHeight,
                fontFamily: 'Inter_400Regular',
              };
              return (
                <Text key={`p-${idx}`} selectable style={[styles.mdParagraph, paraStyle]}>
                  {renderInlineMarkdown(block.text, paraStyle, inlineColors, setZoomImage)}
                </Text>
              );
            })}
          </View>
        </View>
        <ImageZoomModal payload={zoomImage} onClose={() => setZoomImage(null)} />
      </View>
    );
  }

  // 4. Original Plain Text (and native HTML empty fallback) — exact verbatim lines & spacing
  return (
    <View style={styles.docOuterWrap} testID="original-text-viewer">
      <View
        style={[
          styles.sheetCard,
          { backgroundColor: palette.pageBg, borderColor: palette.border },
        ]}
      >
        <View style={[styles.docMetaStrip, { borderBottomColor: palette.border }]}>
          <View style={styles.docMetaLeft}>
            <Feather name="file" size={13} color={palette.mutedInk} />
            <Text style={[styles.docMetaText, { color: palette.mutedInk }]} numberOfLines={1}>
              {fileName || 'Original Document'} · Section {segmentIndex + 1} of {totalSegments}
            </Text>
          </View>
          <TouchableOpacity
            testID="original-text-mono-toggle"
            onPress={() => setMonoText((v) => !v)}
            style={[
              styles.monoPill,
              {
                backgroundColor: monoText ? `${coverColor}18` : palette.calloutBg,
                borderColor: monoText ? coverColor : palette.border,
              },
            ]}
          >
            <Text style={[styles.monoPillText, { color: monoText ? coverColor : palette.mutedInk }]}>
              {monoText ? 'Fixed-Width' : 'Preserve Spacing'}
            </Text>
          </TouchableOpacity>
        </View>

        <View style={styles.sheetBody}>
          <Text
            selectable
            style={[
              styles.verbatimText,
              {
                color: palette.ink,
                fontSize: monoText ? Math.max(13, fontSize - 2) : fontSize,
                lineHeight: monoText ? Math.round(Math.max(13, fontSize - 2) * 1.6) : lineHeight,
                fontFamily: monoText
                  ? Platform.OS === 'web'
                    ? 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'
                    : 'Courier'
                  : 'Inter_400Regular',
              },
            ]}
          >
            {rawContent}
          </Text>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  docOuterWrap: {
    width: '100%',
    maxWidth: 780,
    alignSelf: 'center',
    marginBottom: 16,
  },
  htmlSheet: {
    width: '100%',
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.08,
    shadowRadius: 14,
    elevation: 3,
  },
  sheetCard: {
    width: '100%',
    borderRadius: 12,
    borderWidth: 1,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.07,
    shadowRadius: 12,
    elevation: 3,
  },
  docMetaStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  docMetaLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    flex: 1,
    minWidth: 0,
  },
  docMetaText: {
    fontSize: 12,
    fontFamily: 'Inter_500Medium',
    flex: 1,
  },
  monoPill: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 1,
  },
  monoPillText: {
    fontSize: 11,
    fontFamily: 'Inter_600SemiBold',
  },
  sheetBody: {
    paddingHorizontal: 26,
    paddingVertical: 24,
    gap: 12,
  },
  standaloneImageBody: {
    padding: 16,
    alignItems: 'center',
    gap: 10,
  },
  framedImageWrap: {
    marginVertical: 8,
    gap: 7,
    alignItems: 'center',
  },
  framedImageCard: {
    width: '100%',
    borderRadius: 10,
    borderWidth: 1,
    padding: 8,
    overflow: 'hidden',
    position: 'relative',
  },
  imageZoomHint: {
    position: 'absolute',
    right: 14,
    bottom: 14,
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: 'rgba(20, 16, 12, 0.56)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  imageCaption: {
    fontSize: 12.5,
    fontFamily: 'Newsreader_400Regular_Italic',
    textAlign: 'center',
    paddingHorizontal: 8,
  },
  imageFallbackBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginVertical: 6,
  },
  imageFallbackText: {
    fontSize: 13,
    fontFamily: 'Inter_400Regular',
    flex: 1,
  },
  zoomOverlay: {
    flex: 1,
    backgroundColor: 'rgba(12, 10, 8, 0.94)',
  },
  zoomTopBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingTop: Platform.OS === 'web' ? 18 : 52,
    paddingHorizontal: 18,
    paddingBottom: 12,
  },
  zoomCaption: {
    flex: 1,
    color: '#F6F1EA',
    fontSize: 14,
    fontFamily: 'Inter_500Medium',
  },
  zoomControls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  zoomControlBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.16)',
  },
  zoomControlLabel: {
    color: '#FFFFFF',
    fontSize: 12.5,
    fontFamily: 'Inter_600SemiBold',
  },
  zoomCloseBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.16)',
  },
  zoomViewport: {
    flex: 1,
    width: '100%',
    justifyContent: 'center',
    alignItems: 'center',
  },
  zoomScrollOuter: {
    flexGrow: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  zoomScrollInner: {
    flexGrow: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 12,
  },
  verbatimText: {
    ...(Platform.OS === 'web' ? ({ whiteSpace: 'pre-wrap' } as any) : {}),
  },
  mdHeadingWrap: {
    marginTop: 8,
    marginBottom: 4,
  },
  mdParagraph: {
    marginBottom: 4,
  },
  mdHr: {
    height: 1,
    width: '100%',
    marginVertical: 12,
  },
  mdCodeBlock: {
    borderRadius: 10,
    borderWidth: 1,
    padding: 14,
    marginVertical: 6,
    gap: 6,
  },
  mdCodeLang: {
    fontSize: 11,
    fontFamily: 'Inter_600SemiBold',
    textTransform: 'uppercase',
    letterSpacing: 0.6,
  },
  mdCodeText: {
    fontFamily: Platform.OS === 'web' ? 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace' : 'Courier',
    ...(Platform.OS === 'web' ? ({ whiteSpace: 'pre' } as any) : {}),
  },
  mdTable: {
    borderWidth: 1,
    borderRadius: 8,
    overflow: 'hidden',
    minWidth: 320,
  },
  mdTableRow: {
    flexDirection: 'row',
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  mdTableCell: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    minWidth: 110,
    maxWidth: 260,
    flexShrink: 1,
  },
  mdTableHeaderText: {
    fontFamily: 'Inter_700Bold',
  },
  mdTableCellText: {
    fontFamily: 'Inter_400Regular',
  },
  mdQuote: {
    borderLeftWidth: 3,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 6,
    marginVertical: 4,
  },
  mdList: {
    gap: 6,
    marginVertical: 4,
  },
  mdListItem: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  mdListBullet: {
    fontFamily: 'Inter_600SemiBold',
    minWidth: 18,
  },
});
