import React, { useMemo, useRef, useState } from 'react';
import {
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

// ─── Inline Markdown Formatter (bold, italic, code, strikethrough, links) ────

function renderInlineMarkdown(
  text: string,
  baseStyle: any,
  colors: { ink: string; accent: string; codeBg: string; border: string },
): React.ReactNode[] {
  const tokenRegex =
    /(`[^`]+`|\*\*[^*]+\*\*|__[^_]+__|~~[^~]+~~|\*[^*\n]+\*|_[^_\n]+_|\[[^\]]+\]\([^)]+\))/g;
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

// ─── Structured Markdown Block Parser (lossless: keeps every line & construct) ─

type MdBlock =
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'code'; lang: string; code: string }
  | { kind: 'table'; headers: string[]; rows: string[][] }
  | { kind: 'quote'; lines: string[] }
  | { kind: 'list'; items: Array<{ marker: string; indent: number; checked?: boolean; text: string }> }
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

    // 2. Heading (# .. ######)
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

    // 3. Horizontal rule
    if (/^\s*(?:[-*_]\s*){3,}$/.test(line)) {
      blocks.push({ kind: 'hr' });
      i += 1;
      continue;
    }

    // 4. Markdown pipe table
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

    // 5. Blockquote
    if (/^\s*>\s?/.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^\s*>\s?/, ''));
        i += 1;
      }
      blocks.push({ kind: 'quote', lines: quoteLines });
      continue;
    }

    // 6. List (ordered, unordered, or task list)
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

    // 7. Paragraph — collect contiguous prose lines until blank line or structural marker
    const paraLines: string[] = [line];
    i += 1;
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !/^\s*(?:```|~~~|#{1,6}\s|>\s?|(?:[-*_]\s*){3,}$)/.test(lines[i]) &&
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

// ─── Sandboxed HTML Document Frame (Web) ─────────────────────────────────────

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
    const cleaned = sanitizeHtmlForPreview(rawHtml);
    const cspMeta = `<meta http-equiv="Content-Security-Policy" content="script-src 'none'; object-src 'none'; base-uri 'none';">`;
    const baseStyle = `<style>html,body{margin:0;padding:24px 28px;box-sizing:border-box;overflow-wrap:anywhere;word-break:normal;}img,table,pre,svg{max-width:100%;height:auto;}</style>`;
    if (/<html[\s>]/i.test(cleaned)) {
      if (/<head[\s>]/i.test(cleaned)) {
        return cleaned.replace(/<head([^>]*)>/i, `<head$1>${cspMeta}`);
      }
      return cleaned.replace(/<html([^>]*)>/i, `<html$1><head>${cspMeta}</head>`);
    }
    return `<!doctype html><html><head><meta charset="utf-8">${cspMeta}${baseStyle}</head><body>${cleaned}</body></html>`;
  }, [rawHtml]);

  const measureFrame = () => {
    try {
      const doc = iframeRef.current?.contentDocument;
      if (!doc) return;
      const bodyH = doc.body?.scrollHeight || 0;
      const docH = doc.documentElement?.scrollHeight || 0;
      const next = Math.max(360, Math.min(8000, Math.max(bodyH, docH) + 32));
      setFrameHeight(next);
    } catch {
      // Keep default comfortable height if cross-origin restricted
    }
  };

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
          onLoad={measureFrame}
          style={{
            width: '100%',
            height: frameHeight,
            border: 'none',
            backgroundColor: '#FFFFFF',
            display: 'block',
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
  const [monoText, setMonoText] = useState(false);

  const mdBlocks = useMemo(
    () => (format === 'markdown' ? parseMarkdownBlocks(rawContent) : []),
    [format, rawContent],
  );

  // 1. Original HTML File (Web: sandboxed full-fidelity HTML frame)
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

  // 2. Original Image File
  if (format === 'image' && originalFileUrl) {
    const uri = resolveStorageUrl(originalFileUrl);
    return (
      <View style={styles.docOuterWrap} testID="original-image-viewer">
        <View style={[styles.sheetCard, { backgroundColor: '#FFFFFF', borderColor: palette.border }]}>
          <View style={[styles.docMetaStrip, { borderBottomColor: palette.border }]}>
            <Feather name="image" size={13} color={palette.mutedInk} />
            <Text style={[styles.docMetaText, { color: palette.mutedInk }]} numberOfLines={1}>
              {fileName || 'Original Image'}
            </Text>
          </View>
          <View style={{ padding: 12, alignItems: 'center' }}>
            <Image
              source={{ uri }}
              style={{ width: '100%', height: 520, borderRadius: 4 }}
              contentFit="contain"
            />
          </View>
        </View>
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
                      {renderInlineMarkdown(block.text, headingStyle, inlineColors)}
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
                      {renderInlineMarkdown(block.lines.join('\n'), quoteStyle, inlineColors)}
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
                          {renderInlineMarkdown(item.text, itemStyle, inlineColors)}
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
                  {renderInlineMarkdown(block.text, paraStyle, inlineColors)}
                </Text>
              );
            })}
          </View>
        </View>
      </View>
    );
  }

  // 4. Original Plain Text (and native HTML text fallback) — exact verbatim lines & spacing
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
