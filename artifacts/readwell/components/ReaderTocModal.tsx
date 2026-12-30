import React, { useMemo, useState } from 'react';
import {
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import { useColors } from '@/hooks/useColors';
import { useLanguage } from '@/context/LanguageContext';
import type { Book, Bookmark, Highlight } from '@/types';
import { extractBookToc } from '@/utils/content';

interface Props {
  visible: boolean;
  book: Book;
  currentSegmentIndex: number;
  onSelectSegment: (segmentIndex: number) => void;
  onRemoveBookmark?: (bookmarkId: string) => void;
  onRemoveHighlight?: (highlightId: string) => void;
  onSendHighlightToFlashcard?: (highlight: Highlight) => void;
  onClose: () => void;
}

export function ReaderTocModal({
  visible,
  book,
  currentSegmentIndex,
  onSelectSegment,
  onRemoveBookmark,
  onRemoveHighlight,
  onSendHighlightToFlashcard,
  onClose,
}: Props) {
  const colors = useColors();
  const { t } = useLanguage();
  const insets = useSafeAreaInsets();
  const [tab, setTab] = useState<'toc' | 'bookmarks' | 'highlights'>('toc');

  const tocEntries = useMemo(() => (visible ? extractBookToc(book) : []), [visible, book]);
  const bookmarks: Bookmark[] = Array.isArray(book.bookmarks) ? book.bookmarks : [];
  const highlights: Highlight[] = Array.isArray(book.highlights) ? book.highlights : [];
  const bookmarkedSegments = useMemo(
    () => new Set(bookmarks.map(b => b.segmentIndex)),
    [bookmarks],
  );

  return (
    <Modal visible={visible} transparent statusBarTranslucent animationType="slide" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <View
          style={[
            styles.sheet,
            {
              backgroundColor: colors.background,
              borderColor: colors.border,
              paddingBottom: Platform.OS === 'web' ? 0 : insets.bottom,
            },
          ]}
        >
          <View style={[styles.header, { borderBottomColor: colors.border }]}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.title, { color: colors.foreground }]} numberOfLines={1}>
                {book.title}
              </Text>
              <Text style={[styles.subtitle, { color: colors.mutedForeground }]}>
                {tocEntries.length} sections · {bookmarks.length} bookmark{bookmarks.length === 1 ? '' : 's'} · {highlights.length} highlight{highlights.length === 1 ? '' : 's'}
              </Text>
            </View>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn} testID="toc-close-btn">
              <Feather name="x" size={20} color={colors.foreground} />
            </TouchableOpacity>
          </View>

          <View style={styles.tabs}>
            <TouchableOpacity
              onPress={() => setTab('toc')}
              style={[
                styles.tabBtn,
                tab === 'toc' && { backgroundColor: `${colors.primary}18`, borderColor: colors.primary },
              ]}
            >
              <Feather name="list" size={14} color={tab === 'toc' ? colors.primary : colors.mutedForeground} />
              <Text style={[styles.tabText, { color: tab === 'toc' ? colors.primary : colors.mutedForeground }]}>
                Contents ({tocEntries.length})
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => setTab('bookmarks')}
              style={[
                styles.tabBtn,
                tab === 'bookmarks' && { backgroundColor: `${colors.primary}18`, borderColor: colors.primary },
              ]}
            >
              <Feather name="bookmark" size={14} color={tab === 'bookmarks' ? colors.primary : colors.mutedForeground} />
              <Text style={[styles.tabText, { color: tab === 'bookmarks' ? colors.primary : colors.mutedForeground }]}>
                Bookmarks ({bookmarks.length})
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              testID="toc-tab-highlights"
              onPress={() => setTab('highlights')}
              style={[
                styles.tabBtn,
                tab === 'highlights' && { backgroundColor: `${colors.primary}18`, borderColor: colors.primary },
              ]}
            >
              <Feather name="edit-3" size={14} color={tab === 'highlights' ? colors.primary : colors.mutedForeground} />
              <Text style={[styles.tabText, { color: tab === 'highlights' ? colors.primary : colors.mutedForeground }]}>
                Highlights ({highlights.length})
              </Text>
            </TouchableOpacity>
          </View>

          <ScrollView contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
            {tab === 'toc' ? (
              tocEntries.map((entry) => {
                const isCurrent = entry.segmentIndex === currentSegmentIndex;
                const hasBookmark = bookmarkedSegments.has(entry.segmentIndex);
                return (
                  <TouchableOpacity
                    key={entry.segmentIndex}
                    testID={`toc-item-${entry.segmentIndex}`}
                    onPress={() => {
                      onSelectSegment(entry.segmentIndex);
                      onClose();
                    }}
                    style={[
                      styles.entryRow,
                      {
                        backgroundColor: isCurrent ? `${book.coverColor}14` : colors.card,
                        borderColor: isCurrent ? book.coverColor : colors.border,
                      },
                    ]}
                    activeOpacity={0.8}
                  >
                    <View style={styles.entryHeader}>
                      <Text
                        style={[
                          styles.entryTitle,
                          { color: isCurrent ? book.coverColor : colors.foreground },
                        ]}
                        numberOfLines={1}
                      >
                        {entry.title}
                      </Text>
                      <View style={styles.entryBadges}>
                        {hasBookmark && (
                          <Feather name="bookmark" size={13} color={colors.honeyDeep} />
                        )}
                        <Text style={[styles.entryMeta, { color: colors.mutedForeground }]}>
                          ~{entry.estMinutes}m
                        </Text>
                      </View>
                    </View>
                    {entry.preview ? (
                      <Text style={[styles.entryPreview, { color: colors.mutedForeground }]} numberOfLines={2}>
                        {entry.preview}
                      </Text>
                    ) : null}
                  </TouchableOpacity>
                );
              })
            ) : tab === 'bookmarks' ? (
              bookmarks.length === 0 ? (
                <View style={styles.emptyWrap}>
                  <Feather name="bookmark" size={28} color={colors.mutedForeground} />
                  <Text style={[styles.emptyTitle, { color: colors.foreground }]}>{t('toc.noBookmarks')}</Text>
                  <Text style={[styles.emptySub, { color: colors.mutedForeground }]}>
                    Tap the bookmark icon in the reader header to save your place.
                  </Text>
                </View>
              ) : (
                bookmarks.map((bm) => (
                  <View
                    key={bm.id}
                    style={[
                      styles.entryRow,
                      { backgroundColor: colors.card, borderColor: colors.border },
                    ]}
                  >
                    <TouchableOpacity
                      style={{ flex: 1, gap: 4 }}
                      onPress={() => {
                        onSelectSegment(bm.segmentIndex);
                        onClose();
                      }}
                    >
                      <Text style={[styles.entryTitle, { color: colors.foreground }]}>
                        {bm.label}
                      </Text>
                      <Text style={[styles.entryMeta, { color: colors.mutedForeground }]}>
                        Section {bm.segmentIndex + 1}
                        {bm.pageNumber ? ` · Page ${bm.pageNumber}` : ''}
                      </Text>
                    </TouchableOpacity>
                    {onRemoveBookmark && (
                      <TouchableOpacity
                        onPress={() => onRemoveBookmark(bm.id)}
                        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                      >
                        <Feather name="trash-2" size={15} color={colors.mutedForeground} />
                      </TouchableOpacity>
                    )}
                  </View>
                ))
              )
            ) : highlights.length === 0 ? (
              <View style={styles.emptyWrap}>
                <Feather name="edit-3" size={28} color={colors.mutedForeground} />
                <Text style={[styles.emptyTitle, { color: colors.foreground }]}>{t('toc.noHighlights')}</Text>
                <Text style={[styles.emptySub, { color: colors.mutedForeground }]}>
                  Tap any paragraph while reading and choose Highlight to collect key passages here.
                </Text>
              </View>
            ) : (
              highlights.map((hl) => (
                <View
                  key={hl.id}
                  testID={`toc-highlight-${hl.id}`}
                  style={[
                    styles.highlightCard,
                    {
                      backgroundColor: colors.card,
                      borderColor: colors.border,
                      borderLeftColor: book.coverColor || colors.honeyDeep,
                    },
                  ]}
                >
                  <TouchableOpacity
                    style={{ gap: 6 }}
                    onPress={() => {
                      onSelectSegment(hl.segmentIndex);
                      onClose();
                    }}
                    activeOpacity={0.8}
                  >
                    <Text style={[styles.highlightQuote, { color: colors.foreground }]} numberOfLines={4}>
                      “{hl.text}”
                    </Text>
                    <Text style={[styles.entryMeta, { color: colors.mutedForeground }]}>
                      Section {hl.segmentIndex + 1} · Tap to jump
                    </Text>
                  </TouchableOpacity>
                  <View style={styles.highlightActions}>
                    {onSendHighlightToFlashcard && (
                      <TouchableOpacity
                        onPress={() => onSendHighlightToFlashcard(hl)}
                        style={[styles.highlightChipBtn, { backgroundColor: `${colors.primary}14`, borderColor: `${colors.primary}38` }]}
                        activeOpacity={0.8}
                      >
                        <Feather name="layers" size={12} color={colors.primary} />
                        <Text style={[styles.highlightChipText, { color: colors.primary }]}>{t('toc.flashcard')}</Text>
                      </TouchableOpacity>
                    )}
                    {onRemoveHighlight && (
                      <TouchableOpacity
                        onPress={() => onRemoveHighlight(hl.id)}
                        style={[styles.highlightChipBtn, { backgroundColor: colors.muted, borderColor: colors.border }]}
                        hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                      >
                        <Feather name="trash-2" size={12} color={colors.mutedForeground} />
                      </TouchableOpacity>
                    )}
                  </View>
                </View>
              ))
            )}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(18, 14, 10, 0.5)',
    justifyContent: 'flex-end',
    alignItems: 'center',
  },
  sheet: {
    width: '100%',
    maxWidth: 640,
    height: '78%',
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    borderWidth: 1,
    paddingTop: 16,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingBottom: 14,
    borderBottomWidth: 1,
    gap: 12,
  },
  title: {
    fontSize: 18,
    fontFamily: 'Newsreader_700Bold',
  },
  subtitle: {
    fontSize: 12,
    fontFamily: 'Inter_400Regular',
    marginTop: 2,
  },
  closeBtn: {
    padding: 6,
  },
  tabs: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    paddingHorizontal: 20,
    paddingVertical: 12,
  },
  tabBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  tabText: {
    fontSize: 13,
    fontFamily: 'Inter_600SemiBold',
  },
  body: {
    paddingHorizontal: 20,
    paddingBottom: 32,
    gap: 10,
  },
  entryRow: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 14,
    gap: 6,
    flexDirection: 'row',
    alignItems: 'center',
  },
  entryHeader: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  entryTitle: {
    flex: 1,
    fontSize: 15,
    fontFamily: 'Newsreader_700Bold',
  },
  entryBadges: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  entryMeta: {
    fontSize: 12,
    fontFamily: 'Inter_500Medium',
  },
  entryPreview: {
    fontSize: 13,
    fontFamily: 'Inter_400Regular',
    lineHeight: 18,
  },
  highlightCard: {
    borderRadius: 16,
    borderWidth: 1,
    borderLeftWidth: 4,
    padding: 14,
    gap: 10,
  },
  highlightQuote: {
    fontSize: 14.5,
    fontFamily: 'Newsreader_400Regular_Italic',
    lineHeight: 21,
  },
  highlightActions: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 8,
  },
  highlightChipBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 10,
    borderWidth: 1,
  },
  highlightChipText: {
    fontSize: 11.5,
    fontFamily: 'Inter_600SemiBold',
  },
  emptyWrap: {
    alignItems: 'center',
    paddingVertical: 40,
    gap: 8,
  },
  emptyTitle: {
    fontSize: 16,
    fontFamily: 'Newsreader_700Bold',
  },
  emptySub: {
    fontSize: 13,
    fontFamily: 'Inter_400Regular',
    textAlign: 'center',
    maxWidth: 280,
  },
});
