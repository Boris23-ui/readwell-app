import React, { useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Pressable,
  TouchableOpacity,
  Platform,
} from 'react-native';
import { Feather } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import {
  BookBlock,
  CalloutKind,
  formatSegmentForBookReader,
} from '@/utils/content';
import { useLanguage } from '@/context/LanguageContext';
import {
  containsRTLScript,
  ensureReadableAccent,
  extractDefineableWords,
} from '@/utils/colorContrast';
import type { Highlight } from '@/types';

export type PaperTheme = 'paper' | 'sepia' | 'night';
export type BookLayoutMode = 'classic' | 'separated';

export interface PaperPalette {
  id: PaperTheme;
  label: string;
  canvasBg: string;
  pageBg: string;
  pageStack1: string;
  pageStack2: string;
  ink: string;
  secondaryInk: string;
  mutedInk: string;
  border: string;
  rule: string;
  calloutBg: string;
  spotlightBg: string;
  spineTint: string;
}

export const PAPER_PALETTES: Record<PaperTheme, PaperPalette> = {
  paper: {
    id: 'paper',
    label: 'Paper',
    canvasBg: '#F2ECE1',
    pageBg: '#FCF9F2',
    pageStack1: '#F6F0E4',
    pageStack2: '#EDE5D5',
    ink: '#1F1C18',
    secondaryInk: '#463E33',
    mutedInk: '#786E5C',
    border: '#E3D9C6',
    rule: '#D6C9B1',
    calloutBg: '#F5EFE2',
    spotlightBg: '#F4ECDC',
    spineTint: 'rgba(110, 85, 50, 0.08)',
  },
  sepia: {
    id: 'sepia',
    label: 'Sepia',
    canvasBg: '#E5D7BE',
    pageBg: '#F4E8D1',
    pageStack1: '#EDE0C6',
    pageStack2: '#E2D2B5',
    ink: '#2A2016',
    secondaryInk: '#4E3D2C',
    mutedInk: '#78624B',
    border: '#D4C1A0',
    rule: '#C5AE87',
    calloutBg: '#ECE0C6',
    spotlightBg: '#EADBC0',
    spineTint: 'rgba(95, 65, 30, 0.11)',
  },
  night: {
    id: 'night',
    label: 'Night',
    canvasBg: '#12100E',
    pageBg: '#1D1916',
    pageStack1: '#181512',
    pageStack2: '#14110F',
    ink: '#ECE4D7',
    secondaryInk: '#C8BDAE',
    mutedInk: '#8E8373',
    border: '#342E27',
    rule: '#433B32',
    calloutBg: '#26211C',
    spotlightBg: '#28231D',
    spineTint: 'rgba(0, 0, 0, 0.35)',
  },
};

function toRomanNumeral(num: number): string {
  if (num <= 0 || num > 200) return String(num);
  const lookup: Array<[number, string]> = [
    [100, 'C'],
    [90, 'XC'],
    [50, 'L'],
    [40, 'XL'],
    [10, 'X'],
    [9, 'IX'],
    [5, 'V'],
    [4, 'IV'],
    [1, 'I'],
  ];
  let n = num;
  let result = '';
  for (const [value, symbol] of lookup) {
    while (n >= value) {
      result += symbol;
      n -= value;
    }
  }
  return result;
}

function getCalloutAccent(kind: CalloutKind | undefined, defaultAccent: string): {
  accent: string;
  icon: keyof typeof Feather.glyphMap;
} {
  switch (kind) {
    case 'definition':
      return { accent: '#CF6D4D', icon: 'book-open' };
    case 'theorem':
      return { accent: '#52789F', icon: 'compass' };
    case 'example':
      return { accent: '#6A9862', icon: 'layers' };
    default:
      return { accent: defaultAccent || '#B98F2F', icon: 'bookmark' };
  }
}

export interface BookPageViewProps {
  bookTitle: string;
  bookAuthor?: string;
  coverColor: string;
  segmentIndex: number;
  totalSegments: number;
  paragraphs: string[];
  pageRangeLabel?: string;
  fontSize: number;
  lineHeight: number;
  useSerif: boolean;
  paperTheme: PaperTheme;
  layoutMode: BookLayoutMode;
  isSimplified?: boolean;
  onExitSimplified?: () => void;
  highlights?: Highlight[];
  activeTtsBlockId?: string | null;
  onToggleHighlight?: (block: BookBlock) => void;
  onDefineWord?: (word: string, passage: string) => void;
  onSendToFlashcard?: (block: BookBlock) => void;
  onAskCoachBlock?: (block: BookBlock) => void;
}

export function BookPageView({
  bookTitle,
  bookAuthor,
  coverColor,
  segmentIndex,
  totalSegments,
  paragraphs,
  pageRangeLabel,
  fontSize,
  lineHeight,
  useSerif,
  paperTheme,
  layoutMode,
  isSimplified = false,
  onExitSimplified,
  highlights = [],
  activeTtsBlockId = null,
  onToggleHighlight,
  onDefineWord,
  onSendToFlashcard,
  onAskCoachBlock,
}: BookPageViewProps) {
  const palette = PAPER_PALETTES[paperTheme] ?? PAPER_PALETTES.paper;
  const { t, isRTL } = useLanguage();
  const [focusedBlockId, setFocusedBlockId] = useState<string | null>(null);
  const [defineWordsBlockId, setDefineWordsBlockId] = useState<string | null>(null);

  const safeCover = ensureReadableAccent(coverColor, palette.pageBg, 4.5);
  const highlightInk = ensureReadableAccent('#B98F2F', palette.pageBg, 4.5);
  const highlightBg =
    paperTheme === 'night' ? 'rgba(232, 196, 107, 0.16)' : '#E8C46B24';
  const highlightBgFocused =
    paperTheme === 'night' ? 'rgba(232, 196, 107, 0.24)' : '#E8C46B2E';
  const pageIsRTL =
    isRTL ||
    containsRTLScript(bookTitle) ||
    paragraphs.some((p) => containsRTLScript(p));

  useEffect(() => {
    setFocusedBlockId(null);
    setDefineWordsBlockId(null);
  }, [segmentIndex, paragraphs, isSimplified]);

  useEffect(() => {
    if (activeTtsBlockId) {
      setFocusedBlockId(activeTtsBlockId);
    }
  }, [activeTtsBlockId]);

  const blocks: BookBlock[] = useMemo(
    () => formatSegmentForBookReader(paragraphs),
    [paragraphs],
  );

  const bodyFont = useSerif ? 'Newsreader_400Regular' : 'Inter_400Regular';
  const headingFont = useSerif ? 'Newsreader_700Bold' : 'Inter_700Bold';
  const italicBodyFont = useSerif ? 'Newsreader_400Regular_Italic' : 'Inter_400Regular';

  const romanSection = toRomanNumeral(segmentIndex + 1);
  const pageFolioText = pageRangeLabel
    ? `Pages ${pageRangeLabel}`
    : `Page ${segmentIndex + 1} of ${totalSegments}`;

  const handleToggleFocus = (blockId: string) => {
    if (Platform.OS !== 'web') {
      Haptics.selectionAsync();
    }
    setFocusedBlockId(prev => {
      const next = prev === blockId ? null : blockId;
      if (next !== blockId) {
        setDefineWordsBlockId(null);
      }
      return next;
    });
  };

  const segmentHighlights = useMemo(
    () => highlights.filter(h => h.segmentIndex === segmentIndex),
    [highlights, segmentIndex],
  );

  const isBlockHighlighted = (block: BookBlock): boolean =>
    segmentHighlights.some(
      h => (h.blockId && h.blockId === block.id) || h.text === block.text,
    );

  const extractSelectableWords = (text: string): string[] =>
    extractDefineableWords(text, 18);

  const renderFocusedActions = (block: BookBlock) => {
    const highlighted = isBlockHighlighted(block);
    const showingWords = defineWordsBlockId === block.id;
    const words = showingWords ? extractSelectableWords(block.text) : [];
    const safeCoverOnCallout = ensureReadableAccent(coverColor, palette.calloutBg, 4.5);
    const highlightOnCallout = ensureReadableAccent('#B98F2F', palette.calloutBg, 4.5);

    return (
      <View style={styles.blockActionsWrap}>
        <View style={styles.blockActionsRow}>
          {onToggleHighlight && (
            <TouchableOpacity
              testID="block-highlight-btn"
              onPress={() => onToggleHighlight(block)}
              style={[
                styles.blockActionChip,
                {
                  backgroundColor: highlighted ? highlightBgFocused : palette.calloutBg,
                  borderColor: highlighted ? highlightOnCallout : palette.border,
                },
              ]}
              activeOpacity={0.8}
            >
              <Feather name="edit-3" size={12} color={highlighted ? highlightOnCallout : palette.ink} />
              <Text style={[styles.blockActionText, { color: highlighted ? highlightOnCallout : palette.ink }]}>
                {highlighted ? t('reader.highlighted') : t('reader.highlight')}
              </Text>
            </TouchableOpacity>
          )}
          {onDefineWord && (
            <TouchableOpacity
              testID="block-define-btn"
              onPress={() =>
                setDefineWordsBlockId(prev => (prev === block.id ? null : block.id))
              }
              style={[
                styles.blockActionChip,
                {
                  backgroundColor: showingWords ? `${safeCoverOnCallout}22` : palette.calloutBg,
                  borderColor: showingWords ? safeCoverOnCallout : palette.border,
                },
              ]}
              activeOpacity={0.8}
            >
              <Feather name="book-open" size={12} color={showingWords ? safeCoverOnCallout : palette.ink} />
              <Text style={[styles.blockActionText, { color: showingWords ? safeCoverOnCallout : palette.ink }]}>
                {t('reader.defineWord')}
              </Text>
            </TouchableOpacity>
          )}
          {onSendToFlashcard && (
            <TouchableOpacity
              testID="block-flashcard-btn"
              onPress={() => onSendToFlashcard(block)}
              style={[
                styles.blockActionChip,
                { backgroundColor: palette.calloutBg, borderColor: palette.border },
              ]}
              activeOpacity={0.8}
            >
              <Feather name="layers" size={12} color={palette.ink} />
              <Text style={[styles.blockActionText, { color: palette.ink }]}>
                {t('toc.flashcard')}
              </Text>
            </TouchableOpacity>
          )}
          {onAskCoachBlock && (
            <TouchableOpacity
              testID="block-coach-btn"
              onPress={() => onAskCoachBlock(block)}
              style={[
                styles.blockActionChip,
                { backgroundColor: `${safeCoverOnCallout}18`, borderColor: `${safeCoverOnCallout}55` },
              ]}
              activeOpacity={0.8}
            >
              <Feather name="message-circle" size={12} color={safeCoverOnCallout} />
              <Text style={[styles.blockActionText, { color: safeCoverOnCallout }]}>
                {t('word.askCoach')}
              </Text>
            </TouchableOpacity>
          )}
        </View>
        {showingWords && words.length > 0 && (
          <View style={[styles.wordChipsWrap, pageIsRTL && { flexDirection: 'row-reverse' }]}>
            {words.map((word) => (
              <TouchableOpacity
                key={word}
                testID={`define-word-chip-${word.toLowerCase()}`}
                onPress={() => onDefineWord?.(word, block.text)}
                style={[
                  styles.wordChip,
                  { backgroundColor: palette.pageBg, borderColor: `${safeCover}55` },
                ]}
              >
                <Text
                  style={[
                    styles.wordChipText,
                    { color: palette.ink, writingDirection: containsRTLScript(word) ? 'rtl' : 'ltr' },
                  ]}
                >
                  {word}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
        )}
      </View>
    );
  };

  return (
    <View style={styles.outerBookWrap}>
      {/* Main Open Book Page Sheet */}
      <View
        style={[
          styles.bookPageSheet,
          {
            backgroundColor: palette.pageBg,
            borderColor: palette.border,
          },
        ]}
      >
        {/* Subtle book spine shadow strip along the gutter (right for RTL, left for LTR) */}
        <View
          pointerEvents="none"
          style={[
            styles.spineGutter,
            pageIsRTL
              ? {
                  left: undefined,
                  right: 0,
                  borderRightWidth: 0,
                  borderLeftWidth: StyleSheet.hairlineWidth,
                  borderLeftColor: palette.border,
                }
              : {
                  borderRightColor: palette.border,
                },
            {
              backgroundColor: palette.spineTint,
            },
          ]}
        />

        <View
          style={[
            styles.pageInner,
            pageIsRTL && { paddingLeft: 22, paddingRight: 26 },
          ]}
        >
          {/* Classic Book Running Header */}
          <View
            style={[
              styles.runningHeader,
              pageIsRTL && { flexDirection: 'row-reverse' },
              { borderBottomColor: palette.rule },
            ]}
          >
            <Text
              style={[styles.runningHeaderLeft, { color: palette.mutedInk }]}
              numberOfLines={1}
            >
              {pageRangeLabel ? `PAGES ${pageRangeLabel.toUpperCase()}` : `SECTION ${romanSection}`}
            </Text>
            <Text
              style={[
                styles.runningHeaderRight,
                pageIsRTL && { textAlign: 'left', writingDirection: 'rtl' },
                { color: palette.mutedInk },
              ]}
              numberOfLines={1}
            >
              {bookAuthor ? `${bookAuthor}  •  ${bookTitle}` : bookTitle}
            </Text>
          </View>

          {/* Simplified Banner if viewing AI simplified passage */}
          {isSimplified && (
            <View
              style={[
                styles.simplifiedBanner,
                {
                  backgroundColor: `${safeCover}15`,
                  borderColor: `${safeCover}45`,
                },
              ]}
            >
              <View style={styles.simplifiedBannerLeft}>
                <Feather name="zap" size={15} color={safeCover} />
                <Text style={[styles.simplifiedBannerTitle, { color: safeCover }]}>
                  {t('reader.simplifiedEdition')}
                </Text>
              </View>
              {onExitSimplified && (
                <TouchableOpacity
                  onPress={onExitSimplified}
                  style={[styles.simplifiedRestoreBtn, { borderColor: safeCover }]}
                >
                  <Text style={[styles.simplifiedRestoreText, { color: safeCover }]}>
                    {t('reader.originalText')}
                  </Text>
                </TouchableOpacity>
              )}
            </View>
          )}

          {/* Subtle Spotlight Clear Pill (shown only when user actively tapped a paragraph) */}
          {focusedBlockId && (
            <View style={[styles.focusActiveRow, pageIsRTL && { alignItems: 'flex-start' }]}>
              <TouchableOpacity
                onPress={() => setFocusedBlockId(null)}
                style={[
                  styles.focusActivePill,
                  { backgroundColor: `${safeCover}16`, borderColor: `${safeCover}40` },
                ]}
              >
                <Feather name="eye" size={12} color={safeCover} />
                <Text style={[styles.focusActiveText, { color: safeCover }]}>
                  {t('reader.paragraphSelected')}
                </Text>
              </TouchableOpacity>
            </View>
          )}

          {/* Original-Fidelity Content Blocks (clean titles & paragraphs without synthetic chrome) */}
          <View style={styles.blocksContainer}>
            {blocks.map((block, idx) => {
              const isFocused = focusedBlockId === block.id;
              const isDimmed = focusedBlockId !== null && !isFocused;
              const blockIsRTL = isRTL || containsRTLScript(block.text);
              const dirStyle = {
                writingDirection: blockIsRTL ? ('rtl' as const) : ('ltr' as const),
                textAlign: blockIsRTL ? ('right' as const) : ('left' as const),
              };

              if (block.type === 'divider') {
                return (
                  <View
                    key={block.id}
                    style={[styles.dividerWrap, isDimmed && styles.dimmedBlock]}
                  >
                    <Text style={[styles.dividerOrnament, { color: palette.mutedInk }]}>
                      {block.text}
                    </Text>
                  </View>
                );
              }

              if (block.type === 'heading') {
                return (
                  <View
                    key={block.id}
                    style={[
                      styles.headingWrap,
                      idx === 0 && { marginTop: 2 },
                      isDimmed && styles.dimmedBlock,
                    ]}
                  >
                    <Text
                      selectable
                      style={[
                        styles.headingText,
                        dirStyle,
                        {
                          color: palette.ink,
                          fontFamily: headingFont,
                          fontSize: Math.round(fontSize * 1.36),
                          lineHeight: Math.round(fontSize * 1.72),
                        },
                      ]}
                    >
                      {block.text}
                    </Text>
                  </View>
                );
              }

              if (block.type === 'subheading') {
                return (
                  <View
                    key={block.id}
                    style={[
                      styles.subheadingWrap,
                      idx === 0 && { marginTop: 2 },
                      isDimmed && styles.dimmedBlock,
                    ]}
                  >
                    <Text
                      selectable
                      style={[
                        styles.subheadingText,
                        dirStyle,
                        {
                          color: palette.ink,
                          fontFamily: headingFont,
                          fontSize: Math.round(fontSize * 1.15),
                          lineHeight: Math.round(fontSize * 1.52),
                        },
                      ]}
                    >
                      {block.text}
                    </Text>
                  </View>
                );
              }

              if (block.type === 'callout') {
                const { accent: rawAccent, icon } = getCalloutAccent(block.calloutKind, safeCover);
                const accent = ensureReadableAccent(rawAccent, palette.calloutBg, 4.5);
                return (
                  <Pressable
                    key={block.id}
                    onPress={() => handleToggleFocus(block.id)}
                    style={[
                      styles.calloutBox,
                      {
                        backgroundColor: isFocused ? palette.spotlightBg : palette.calloutBg,
                        borderColor: isFocused ? accent : palette.border,
                        borderLeftWidth: blockIsRTL ? 1 : 4,
                        borderRightWidth: blockIsRTL ? 4 : 1,
                        borderLeftColor: blockIsRTL ? (isFocused ? accent : palette.border) : accent,
                        borderRightColor: blockIsRTL ? accent : (isFocused ? accent : palette.border),
                      },
                      isDimmed && styles.dimmedBlock,
                    ]}
                  >
                    <View style={[styles.calloutHeader, blockIsRTL && { justifyContent: 'flex-end' }]}>
                      <View
                        style={[
                          styles.calloutBadge,
                          { backgroundColor: `${accent}18`, borderColor: `${accent}40` },
                        ]}
                      >
                        <Feather name={icon} size={11} color={accent} />
                        <Text style={[styles.calloutLabel, { color: accent }]}>
                          {block.label || 'KEY NOTE'}
                        </Text>
                      </View>
                    </View>
                    <Text
                      style={[
                        styles.calloutBodyText,
                        dirStyle,
                        {
                          color: palette.ink,
                          fontSize,
                          lineHeight,
                          fontFamily: bodyFont,
                        },
                      ]}
                    >
                      {block.text}
                    </Text>
                  </Pressable>
                );
              }

              if (block.type === 'quote') {
                return (
                  <Pressable
                    key={block.id}
                    onPress={() => handleToggleFocus(block.id)}
                    style={[
                      styles.quoteBox,
                      blockIsRTL
                        ? {
                            borderLeftWidth: 0,
                            borderRightWidth: 3,
                            borderRightColor: safeCover,
                            paddingLeft: 12,
                            paddingRight: 16,
                            borderTopRightRadius: 0,
                            borderBottomRightRadius: 0,
                            borderTopLeftRadius: 10,
                            borderBottomLeftRadius: 10,
                          }
                        : {
                            borderLeftColor: safeCover,
                          },
                      {
                        backgroundColor: isFocused ? palette.spotlightBg : `${safeCover}08`,
                      },
                      isDimmed && styles.dimmedBlock,
                    ]}
                  >
                    <Text
                      style={[
                        styles.quoteBodyText,
                        dirStyle,
                        {
                          color: palette.secondaryInk,
                          fontSize,
                          lineHeight,
                          fontFamily: italicBodyFont,
                        },
                      ]}
                    >
                      “{block.text}”
                    </Text>
                    {block.attribution && (
                      <Text style={[styles.quoteAttribution, dirStyle, { color: palette.mutedInk }]}>
                        — {block.attribution}
                      </Text>
                    )}
                  </Pressable>
                );
              }

              if (block.type === 'list-item') {
                return (
                  <Pressable
                    key={block.id}
                    onPress={() => handleToggleFocus(block.id)}
                    style={[
                      styles.listItemRow,
                      blockIsRTL && { flexDirection: 'row-reverse' },
                      {
                        backgroundColor: isFocused ? palette.spotlightBg : 'transparent',
                        borderColor: isFocused ? `${safeCover}50` : 'transparent',
                      },
                      isDimmed && styles.dimmedBlock,
                    ]}
                  >
                    <Text
                      style={[
                        styles.listMarkerPlain,
                        blockIsRTL && { textAlign: 'right' },
                        {
                          color: palette.ink,
                          fontSize,
                          lineHeight,
                          fontFamily: headingFont,
                        },
                      ]}
                    >
                      {block.marker || '•'}
                    </Text>
                    <Text
                      selectable
                      style={[
                        styles.listItemText,
                        dirStyle,
                        {
                          color: palette.ink,
                          fontSize,
                          lineHeight,
                          fontFamily: bodyFont,
                        },
                      ]}
                    >
                      {block.text}
                    </Text>
                  </Pressable>
                );
              }

              // Standard Book Paragraph ('paragraph') — clean original formatting
              const paraNum = block.paragraphNumber ?? idx + 1;

              // Separated Editorial Card Mode (optional user choice in Aa drawer)
              if (layoutMode === 'separated') {
                const highlighted = isBlockHighlighted(block);
                const sepAccent = highlighted
                  ? highlightInk
                  : isFocused
                  ? safeCover
                  : `${safeCover}75`;
                return (
                  <Pressable
                    key={block.id}
                    onPress={() => handleToggleFocus(block.id)}
                    accessibilityRole="button"
                    accessibilityLabel={`Paragraph ${paraNum}`}
                    style={[
                      styles.separatedParaCard,
                      {
                        backgroundColor: highlighted
                          ? highlightBg
                          : isFocused
                          ? palette.spotlightBg
                          : palette.calloutBg,
                        borderColor: highlighted
                          ? highlightInk
                          : isFocused
                          ? safeCover
                          : palette.border,
                        borderLeftWidth: blockIsRTL ? 1 : 3,
                        borderRightWidth: blockIsRTL ? 3 : 1,
                        borderLeftColor: blockIsRTL ? (highlighted ? highlightInk : isFocused ? safeCover : palette.border) : sepAccent,
                        borderRightColor: blockIsRTL ? sepAccent : (highlighted ? highlightInk : isFocused ? safeCover : palette.border),
                      },
                      isDimmed && styles.dimmedBlock,
                    ]}
                  >
                    {isFocused && (
                      <View style={[styles.separatedParaHeader, blockIsRTL && { justifyContent: 'flex-end' }]}>
                        <Text style={[styles.focusedTag, { color: safeCover }]}>
                          ● {activeTtsBlockId === block.id ? 'Reading Aloud' : 'Selected'}
                        </Text>
                      </View>
                    )}
                    <Text
                      selectable
                      style={[
                        styles.paragraphText,
                        dirStyle,
                        {
                          color: palette.ink,
                          fontSize,
                          lineHeight,
                          fontFamily: bodyFont,
                        },
                      ]}
                    >
                      {block.text}
                    </Text>
                    {isFocused && renderFocusedActions(block)}
                  </Pressable>
                );
              }

              // Default Book Mode: clean paragraphs & titles as in original text (no ¶ markers,
              // no underline boxes, no artificial drop caps or dividers)
              const highlighted = isBlockHighlighted(block);
              const paraAccent = highlighted ? highlightInk : safeCover;

              return (
                <Pressable
                  key={block.id}
                  onPress={() => handleToggleFocus(block.id)}
                  accessibilityRole="button"
                  accessibilityLabel={`Paragraph ${paraNum}`}
                  style={[
                    styles.classicParaWrap,
                    (highlighted || isFocused) && (
                      blockIsRTL
                        ? {
                            borderRightWidth: 3,
                            borderRightColor: paraAccent,
                            paddingRight: 12,
                            paddingVertical: isFocused ? 10 : 4,
                            backgroundColor: highlighted
                              ? isFocused ? highlightBgFocused : highlightBg
                              : palette.spotlightBg,
                          }
                        : {
                            borderLeftWidth: 3,
                            borderLeftColor: paraAccent,
                            paddingLeft: 12,
                            paddingVertical: isFocused ? 10 : 4,
                            backgroundColor: highlighted
                              ? isFocused ? highlightBgFocused : highlightBg
                              : palette.spotlightBg,
                          }
                    ),
                    isDimmed && styles.dimmedBlock,
                  ]}
                >
                  {activeTtsBlockId === block.id && (
                    <View style={[styles.paraMarginRow, blockIsRTL && { flexDirection: 'row-reverse' }]}>
                      <Text style={[styles.focusedTag, { color: safeCover }]}>
                        {t('reader.readingAloud')}
                      </Text>
                    </View>
                  )}

                  <Text
                    selectable
                    style={[
                      styles.paragraphText,
                      dirStyle,
                      {
                        color: palette.ink,
                        fontSize,
                        lineHeight,
                        fontFamily: bodyFont,
                      },
                    ]}
                  >
                    {block.text}
                  </Text>
                  {isFocused && renderFocusedActions(block)}
                </Pressable>
              );
            })}
          </View>

          {/* Classic Book Page Folio Footer */}
          <View style={[styles.pageFolioFooter, { borderTopColor: palette.rule }]}>
            <View style={styles.folioRow}>
              <View style={[styles.folioTick, { backgroundColor: palette.rule }]} />
              <Text style={[styles.folioPageText, { color: palette.mutedInk }]}>
                —  {pageFolioText}  —
              </Text>
              <View style={[styles.folioTick, { backgroundColor: palette.rule }]} />
            </View>
          </View>
        </View>
      </View>

      {/* Stacked Physical Book Page Edges underneath */}
      <View
        pointerEvents="none"
        style={[
          styles.pageStackLayer1,
          {
            backgroundColor: palette.pageStack1,
            borderColor: palette.border,
          },
        ]}
      />
      <View
        pointerEvents="none"
        style={[
          styles.pageStackLayer2,
          {
            backgroundColor: palette.pageStack2,
            borderColor: palette.border,
          },
        ]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  outerBookWrap: {
    width: '100%',
    maxWidth: 680,
    alignSelf: 'center',
    marginBottom: 24,
  },
  bookPageSheet: {
    borderRadius: 18,
    borderWidth: 1,
    overflow: 'hidden',
    position: 'relative',
    shadowColor: '#2A1E10',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.1,
    shadowRadius: 18,
    elevation: 5,
  },
  spineGutter: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    width: 12,
    borderRightWidth: StyleSheet.hairlineWidth,
    zIndex: 2,
  },
  pageInner: {
    paddingLeft: 26,
    paddingRight: 22,
    paddingTop: 18,
    paddingBottom: 22,
  },
  runningHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: 10,
    marginBottom: 18,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 12,
  },
  runningHeaderLeft: {
    fontSize: 10.5,
    fontFamily: 'Inter_600SemiBold',
    letterSpacing: 1.4,
    textTransform: 'uppercase',
  },
  runningHeaderRight: {
    flex: 1,
    fontSize: 11.5,
    fontFamily: 'Newsreader_400Regular_Italic',
    fontStyle: 'italic',
    textAlign: 'right',
  },
  simplifiedBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
    marginBottom: 18,
    gap: 10,
  },
  simplifiedBannerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    flexShrink: 1,
  },
  simplifiedBannerTitle: {
    fontSize: 13,
    fontFamily: 'Inter_600SemiBold',
  },
  simplifiedRestoreBtn: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 1,
  },
  simplifiedRestoreText: {
    fontSize: 11.5,
    fontFamily: 'Inter_600SemiBold',
  },
  focusActiveRow: {
    alignItems: 'flex-end',
    marginBottom: 12,
  },
  focusActivePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
    borderWidth: 1,
  },
  focusActiveText: {
    fontSize: 11,
    fontFamily: 'Inter_600SemiBold',
  },
  blocksContainer: {
    gap: 2,
  },
  dimmedBlock: {
    opacity: 0.52,
  },
  headingWrap: {
    marginTop: 20,
    marginBottom: 12,
  },
  headingText: {
    fontFamily: 'Newsreader_700Bold',
    letterSpacing: 0.15,
  },
  subheadingWrap: {
    marginTop: 16,
    marginBottom: 8,
  },
  subheadingText: {
    fontFamily: 'Newsreader_700Bold',
    letterSpacing: 0.1,
  },
  calloutBox: {
    borderWidth: 1,
    borderLeftWidth: 4,
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 14,
    marginVertical: 10,
  },
  calloutHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 8,
  },
  calloutBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 8,
    borderWidth: 1,
  },
  calloutLabel: {
    fontSize: 10.5,
    fontFamily: 'Inter_600SemiBold',
    letterSpacing: 1,
  },
  calloutBodyText: {
    letterSpacing: 0.1,
  },
  quoteBox: {
    borderLeftWidth: 3,
    paddingLeft: 16,
    paddingRight: 12,
    paddingVertical: 12,
    marginVertical: 10,
    borderTopRightRadius: 10,
    borderBottomRightRadius: 10,
  },
  quoteBodyText: {
    letterSpacing: 0.15,
    fontStyle: 'italic',
  },
  quoteAttribution: {
    fontSize: 12.5,
    fontFamily: 'Inter_500Medium',
    marginTop: 6,
  },
  listItemRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    paddingVertical: 4,
    paddingHorizontal: 4,
    borderRadius: 8,
    borderWidth: 1,
    marginBottom: 6,
  },
  listMarkerPlain: {
    minWidth: 22,
  },
  listItemText: {
    flex: 1,
    letterSpacing: 0.1,
  },
  dividerWrap: {
    alignItems: 'center',
    justifyContent: 'center',
    marginVertical: 16,
  },
  dividerOrnament: {
    fontSize: 13,
    letterSpacing: 3,
  },
  classicParaWrap: {
    paddingVertical: 2,
    paddingHorizontal: 4,
    borderRadius: 8,
    marginBottom: 14,
  },
  classicParaFocused: {
    borderLeftWidth: 3,
    paddingLeft: 12,
    paddingVertical: 10,
  },
  paraMarginRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  paraMarginMarker: {
    fontSize: 10.5,
    fontFamily: 'Inter_600SemiBold',
    letterSpacing: 0.6,
    opacity: 0.65,
  },
  focusedTag: {
    fontSize: 10.5,
    fontFamily: 'Inter_600SemiBold',
    letterSpacing: 0.4,
  },
  dropCapLetter: {
    fontFamily: 'Newsreader_700Bold',
  },
  paragraphText: {
    letterSpacing: 0.12,
  },
  separatedParaCard: {
    borderWidth: 1,
    borderLeftWidth: 4,
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 14,
    marginBottom: 14,
  },
  separatedParaHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  separatedParaBadge: {
    fontSize: 10,
    fontFamily: 'Inter_600SemiBold',
    letterSpacing: 1.2,
  },
  pageFolioFooter: {
    marginTop: 22,
    paddingTop: 14,
    borderTopWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
  },
  folioRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  folioTick: {
    width: 24,
    height: 1,
  },
  folioPageText: {
    fontSize: 12,
    fontFamily: 'Newsreader_400Regular_Italic',
    fontStyle: 'italic',
    letterSpacing: 0.6,
  },
  pageStackLayer1: {
    height: 6,
    marginHorizontal: 10,
    borderBottomLeftRadius: 14,
    borderBottomRightRadius: 14,
    borderWidth: 1,
    borderTopWidth: 0,
  },
  pageStackLayer2: {
    height: 5,
    marginHorizontal: 22,
    borderBottomLeftRadius: 12,
    borderBottomRightRadius: 12,
    borderWidth: 1,
    borderTopWidth: 0,
  },
  blockActionsWrap: {
    marginTop: 12,
    gap: 8,
  },
  blockActionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  blockActionChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    borderWidth: 1,
  },
  blockActionText: {
    fontSize: 11.5,
    fontFamily: 'Inter_600SemiBold',
  },
  wordChipsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    paddingTop: 4,
  },
  wordChip: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 1,
  },
  wordChipText: {
    fontSize: 12,
    fontFamily: 'Inter_500Medium',
  },
});
