import React, { useState } from 'react';
import {
  View,
  Text,
  FlatList,
  StyleSheet,
  TouchableOpacity,
  TextInput,
  Platform,
  Image,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { Feather } from '@expo/vector-icons';
import { useColors } from '@/hooks/useColors';
import { useResponsive } from '@/hooks/useResponsive';
import { useApp } from '@/context/CloudAppContext';
import { useFamily } from '@/context/FamilyContext';
import { useLanguage } from '@/context/LanguageContext';
import { useThemeMode } from '@/context/ThemeContext';
import { AmbientArtBackdrop } from '@/components/AmbientArtBackdrop';
import { EditorialRoleBar } from '@/components/EditorialRoleBar';
import { BookCard } from '@/components/BookCard';
import { EmptyState } from '@/components/EmptyState';
import { ShareBookModal } from '@/components/ShareBookModal';
import {
  resolveRoleBackdropArt,
  resolveRoleBackdropOpacity,
} from '@/constants/culturalThemes';
import { resolveStarterBookArt } from '@/constants/appArt';
import { Book } from '@/types';
import {
  createStarterBook,
  getRecommendedStarterBooks,
  sortLibraryBooks,
  type LibrarySortMode,
} from '@/utils/content';
import { confirmAction } from '@/utils/alert';
import Animated, { FadeInDown, FadeInUp, Layout, FadeIn } from 'react-native-reanimated';
import * as Haptics from 'expo-haptics';

type ShelfFilter = 'all' | 'in_progress' | 'finished';

export default function LibraryScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { isTablet, horizontalPadding, tabBar } = useResponsive();
  const { books, profile, addBook, deleteBook } = useApp();
  const { effectiveRole, activeKidId, sharedBooks } = useFamily();
  const { isRTL, t } = useLanguage();
  const dirStyle = { writingDirection: isRTL ? ('rtl' as const) : ('ltr' as const) };
  const { isDark, culturalTheme } = useThemeMode();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<ShelfFilter>('all');
  const [sortMode, setSortMode] = useState<LibrarySortMode>('recent');
  const [shareBook, setShareBook] = useState<Book | null>(null);

  const normalizedQuery = (query || '').toLowerCase().trim();
  const filtered = (books || []).filter((b) => {
    if (!b) return false;
    if (filter !== 'all' && b.status !== filter) return false;
    const title = (b.title || '').toLowerCase();
    const author = (b.author || '').toLowerCase();
    return title.includes(normalizedQuery) || author.includes(normalizedQuery);
  });
  const sortedBooks = sortLibraryBooks(filtered, sortMode);

  const topPad = Platform.OS === 'web' ? 24 : insets.top + 12;
  const botPad = Platform.OS === 'web' ? 34 : insets.bottom;

  const handleDelete = async (book: Book) => {
    const bookTitle = book?.title || 'Untitled';
    const confirmed = await confirmAction({
      title: t('library.removeBookTitle'),
      message: t('library.removeBookConfirm', { title: bookTitle }),
      confirmText: t('common.remove'),
      cancelText: t('common.cancel'),
      destructive: true,
    });
    if (!confirmed) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    if (book?.id) {
      deleteBook(book.id);
    }
  };

  const handleTryStarter = async (starterBook?: Book) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    const target = starterBook || createStarterBook();
    const existing = books.find((b) => b.id === target.id);
    if (existing) {
      router.push(`/reader/${existing.id}`);
      return;
    }
    await addBook(target);
    router.push(`/reader/${target.id}`);
  };

  const recommendedStarters = getRecommendedStarterBooks(profile?.interests || [], 3);
  const inProgressCount = books.filter((b) => b.status === 'in_progress').length;
  const finishedCount = books.filter((b) => b.status === 'finished').length;

  const libraryTitle =
    effectiveRole === 'parent'
      ? t('library.booksAndReadings')
      : effectiveRole === 'kid'
        ? t('tabs.books')
        : t('library.booksAndReadings');
  const librarySubtitle =
    effectiveRole === 'parent'
      ? t('library.parentSub')
      : effectiveRole === 'kid'
        ? t('library.kidSub', { hero: culturalTheme.heroTitle })
        : culturalTheme.artTradition;

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <AmbientArtBackdrop
        source={resolveRoleBackdropArt(effectiveRole, culturalTheme)}
        opacity={resolveRoleBackdropOpacity(effectiveRole, isDark, 'hero')}
        height={420}
      />
      <View style={[styles.headerWrap, { paddingTop: topPad, paddingHorizontal: horizontalPadding }]}>
        <EditorialRoleBar
          sectionLabel={
            effectiveRole === 'parent'
              ? t('library.familyShelf')
              : effectiveRole === 'kid'
                ? t('library.questShelf')
                : t('library.myLibrary')
          }
          themePickerTestID="library-theme-picker-btn"
        />
        <View style={styles.headerRow}>
          <View style={{ flex: 1, gap: 2 }}>
            <Animated.Text entering={FadeInDown.springify()} style={[styles.title, { color: colors.foreground }, dirStyle]}>
              {libraryTitle}
            </Animated.Text>
            <Text style={[styles.headerSubtitle, { color: colors.mutedForeground }]} numberOfLines={1}>
              {librarySubtitle}
            </Text>
          </View>
          <Animated.View entering={FadeInDown.delay(100).springify()}>
            <TouchableOpacity
              testID="library-import-btn"
              onPress={() => {
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                router.push('/import');
              }}
              style={[styles.importPill, { borderColor: `${colors.terracotta}66`, backgroundColor: `${colors.card}E6` }]}
              activeOpacity={0.8}
            >
              <Feather name="plus" size={14} color={colors.terracotta} />
              <Text style={[styles.importPillText, { color: colors.terracotta }]}>{t('common.import')}</Text>
            </TouchableOpacity>
          </Animated.View>
        </View>
      </View>

      {books.length > 0 && (
        <>
          <Animated.View entering={FadeInDown.delay(120).springify()} style={styles.searchRow}>
            <View
              style={[
                styles.searchBox,
                {
                  backgroundColor: `${colors.card}EC`,
                  borderColor: colors.border,
                  borderRadius: Math.min(colors.radius, 18),
                },
              ]}
            >
              <Feather name="search" size={16} color={colors.mutedForeground} />
              <TextInput
                testID="library-search-input"
                style={[styles.searchInput, { color: colors.foreground }, dirStyle]}
                placeholder={t('library.searchPlaceholder')}
                placeholderTextColor={colors.mutedForeground}
                value={query}
                onChangeText={setQuery}
              />
              {query.length > 0 && (
                <TouchableOpacity onPress={() => setQuery('')}>
                  <Feather name="x" size={16} color={colors.mutedForeground} />
                </TouchableOpacity>
              )}
            </View>
          </Animated.View>

          <View style={styles.filterRow}>
            {([
              { key: 'all', label: t('library.filterAll', { count: books.length }) },
              { key: 'in_progress', label: t('library.filterInProgress', { count: inProgressCount }) },
              { key: 'finished', label: t('library.filterFinished', { count: finishedCount }) },
            ] as const).map((tab) => {
              const active = filter === tab.key;
              return (
                <TouchableOpacity
                  key={tab.key}
                  testID={`library-filter-${tab.key}`}
                  onPress={() => setFilter(tab.key)}
                  style={[
                    styles.filterChip,
                    {
                      backgroundColor: active ? colors.primary : colors.card,
                      borderColor: active ? colors.primary : colors.border,
                    },
                  ]}
                  activeOpacity={0.8}
                >
                  <Text
                    style={[
                      styles.filterChipText,
                      { color: active ? '#FFFDF8' : colors.mutedForeground },
                    ]}
                  >
                    {tab.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          {books.length > 1 && (
            <View style={styles.sortRow}>
              <Text style={[styles.sortLabel, { color: colors.mutedForeground }]}>{t('library.sortLabel')}</Text>
              {([
                { key: 'recent', label: t('library.sortRecent') },
                { key: 'progress', label: t('library.sortProgress') },
                { key: 'title', label: t('library.sortTitle') },
              ] as const).map((opt) => {
                const active = sortMode === opt.key;
                return (
                  <TouchableOpacity
                    key={opt.key}
                    testID={`library-sort-${opt.key}`}
                    onPress={() => setSortMode(opt.key)}
                    style={[
                      styles.sortChip,
                      {
                        backgroundColor: active ? `${colors.honey}35` : colors.card,
                        borderColor: active ? colors.honeyDeep : colors.border,
                      },
                    ]}
                    activeOpacity={0.8}
                  >
                    <Text
                      style={[
                        styles.sortChipText,
                        { color: active ? colors.honeyDeep : colors.mutedForeground },
                      ]}
                    >
                      {opt.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          )}
        </>
      )}

      <FlatList
        key={isTablet ? 'library-grid-2' : 'library-grid-1'}
        numColumns={isTablet ? 2 : 1}
        columnWrapperStyle={isTablet ? { gap: 14 } : undefined}
        data={sortedBooks}
        keyExtractor={(b, index) => b?.id || `book-${index}`}
        contentContainerStyle={[
          styles.list,
          {
            paddingHorizontal: horizontalPadding,
            paddingBottom: Math.max(botPad, tabBar.clearance) + 24,
          },
          sortedBooks.length === 0 && { flex: 1 },
        ]}
        showsVerticalScrollIndicator={false}
        scrollEnabled={!!sortedBooks.length}
        ListEmptyComponent={
          <Animated.View entering={FadeIn.delay(200)}>
            <EmptyState
              icon="book-open"
              title={books.length === 0 ? t('library.emptyTitle') : t('library.noMatchTitle')}
              subtitle={
                books.length === 0
                  ? t('library.emptySub')
                  : t('library.noMatchSub')
              }
            >
              {books.length === 0 && (
                <View style={styles.emptyActions}>
                  <TouchableOpacity
                    onPress={() => {
                      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                      router.push('/import');
                    }}
                    style={[styles.emptyBtn, { backgroundColor: colors.honey }]}
                    activeOpacity={0.85}
                  >
                    <Feather name="plus" size={15} color="#1F1C18" />
                    <Text style={styles.emptyBtnText}>{t('home.importABook')}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => handleTryStarter()}
                    style={[styles.secondaryBtn, { borderColor: colors.border, backgroundColor: colors.card }]}
                    activeOpacity={0.85}
                  >
                    <Text style={[styles.secondaryBtnText, { color: colors.foreground }]}>
                      {t('library.try3MinStarter')}
                    </Text>
                  </TouchableOpacity>
                  <View style={styles.starterPicksWrap}>
                    <Text style={[styles.starterPicksLabel, { color: colors.mutedForeground }]}>
                      {t('home.pickedForInterests')}
                    </Text>
                    {recommendedStarters.map((item) => (
                      <TouchableOpacity
                        key={item.id}
                        testID={`starter-book-card-${item.id}`}
                        onPress={() => handleTryStarter(item)}
                        style={[
                          styles.starterPickRow,
                          { backgroundColor: colors.card, borderColor: colors.border },
                        ]}
                        activeOpacity={0.85}
                      >
                        {(() => {
                          const starterArt = resolveStarterBookArt(item.id);
                          if (starterArt) {
                            return (
                              <View
                                style={{
                                  width: 28,
                                  height: 28,
                                  borderRadius: 7,
                                  overflow: 'hidden',
                                  borderWidth: 1,
                                  borderColor: `${item.coverColor}55`,
                                  backgroundColor: '#FAF5E8',
                                }}
                              >
                                <Image source={starterArt} style={{ width: '100%', height: '100%' }} resizeMode="cover" />
                              </View>
                            );
                          }
                          return <View style={[styles.starterDot, { backgroundColor: item.coverColor }]} />;
                        })()}
                        <Text style={[styles.starterPickText, { color: colors.foreground }]} numberOfLines={1}>
                          {item.title}
                        </Text>
                        <Feather name="arrow-right" size={14} color={colors.mutedForeground} />
                      </TouchableOpacity>
                    ))}
                  </View>
                </View>
              )}
            </EmptyState>
          </Animated.View>
        }
        renderItem={({ item, index }) => {
          const sharedMatches = sharedBooks.filter(
            (sb) => sb.bookId === item.id || sb.bookSnapshot?.id === item.id,
          );
          const sharedKidCount = new Set(sharedMatches.map((sb) => sb.kidId)).size;
          const kidAssignment =
            effectiveRole === 'kid' && activeKidId
              ? sharedMatches.find((sb) => sb.kidId === activeKidId)
              : null;

          return (
            <Animated.View
              entering={FadeInUp.delay(60 + index * 40).springify()}
              layout={Layout.springify()}
              style={isTablet ? { flex: 1, maxWidth: '50%' } : undefined}
            >
              {effectiveRole === 'parent' && (
                <View style={styles.familyBookBar}>
                  <View style={styles.familyBookBarLeft}>
                    {sharedKidCount > 0 && (
                      <View
                        style={[
                          styles.sharedCountPill,
                          { backgroundColor: `${colors.sage}26`, borderColor: `${colors.sageDeep}44` },
                        ]}
                      >
                        <Feather name="users" size={11} color={colors.sageDeep} />
                        <Text style={[styles.sharedCountText, { color: colors.sageDeep }]}>
                          {sharedKidCount === 1
                            ? t('library.sharedWithKid')
                            : t('library.sharedWithKids', { count: sharedKidCount })}
                        </Text>
                      </View>
                    )}
                  </View>
                  <TouchableOpacity
                    testID={`library-share-btn-${item.id}`}
                    onPress={() => {
                      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                      setShareBook(item);
                    }}
                    style={[
                      styles.shareBookPill,
                      { backgroundColor: `${colors.honey}35`, borderColor: `${colors.honeyDeep}55` },
                    ]}
                    activeOpacity={0.85}
                  >
                    <Feather name="share" size={12} color={colors.honeyDeep} />
                    <Text style={[styles.shareBookPillText, { color: '#1F1C18' }]}>{t('common.share')}</Text>
                  </TouchableOpacity>
                </View>
              )}

              {effectiveRole === 'kid' && kidAssignment && (
                <View style={styles.familyBookBar}>
                  <View
                    style={[
                      styles.sharedCountPill,
                      { backgroundColor: `${colors.honey}2E`, borderColor: `${colors.honeyDeep}55` },
                    ]}
                  >
                    <Feather name="star" size={11} color={colors.honeyDeep} />
                    <Text style={[styles.sharedCountText, { color: colors.honeyDeep }]}>
                      {t('library.fromParentStars', { stars: kidAssignment.rewardStars })}
                    </Text>
                  </View>
                </View>
              )}

              <BookCard
                book={item}
                onPress={() => {
                  Haptics.selectionAsync();
                  router.push(`/reader/${item.id}`);
                }}
                onDelete={() => handleDelete(item)}
              />
            </Animated.View>
          );
        }}
      />

      {effectiveRole === 'parent' && (
        <ShareBookModal
          visible={Boolean(shareBook)}
          onClose={() => setShareBook(null)}
          preselectedBook={shareBook}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  headerWrap: {
    width: '100%',
    maxWidth: 860,
    alignSelf: 'center',
    paddingHorizontal: 20,
    paddingBottom: 14,
    gap: 10,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 12,
  },
  headerSubtitle: {
    fontSize: 12.5,
    fontFamily: 'Inter_400Regular',
    lineHeight: 17,
  },
  title: { fontSize: 28, fontFamily: 'Newsreader_700Bold', letterSpacing: -0.3 },
  importPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderWidth: 1.5,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 20,
  },
  importPillText: {
    fontSize: 13,
    fontFamily: 'Inter_600SemiBold',
  },
  searchRow: { width: '100%', maxWidth: 860, alignSelf: 'center', paddingHorizontal: 20, marginBottom: 12 },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 16,
    borderWidth: 1.5,
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 10,
  },
  searchInput: { flex: 1, fontSize: 15, fontFamily: 'Inter_400Regular' },
  filterRow: {
    width: '100%',
    maxWidth: 860,
    alignSelf: 'center',
    flexDirection: 'row',
    paddingHorizontal: 20,
    gap: 8,
    marginBottom: 14,
  },
  filterChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 14,
    borderWidth: 1,
  },
  filterChipText: {
    fontSize: 12.5,
    fontFamily: 'Inter_600SemiBold',
  },
  sortRow: {
    width: '100%',
    maxWidth: 860,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 20,
    gap: 6,
    marginBottom: 12,
  },
  sortLabel: {
    fontSize: 12,
    fontFamily: 'Inter_500Medium',
    marginRight: 2,
  },
  sortChip: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 10,
    borderWidth: 1,
  },
  sortChipText: {
    fontSize: 11.5,
    fontFamily: 'Inter_600SemiBold',
  },
  list: { width: '100%', maxWidth: 860, alignSelf: 'center', paddingHorizontal: 20 },
  starterPicksWrap: { width: '100%', maxWidth: 320, gap: 8, marginTop: 8 },
  starterPicksLabel: { fontSize: 12, fontFamily: 'Inter_600SemiBold', textAlign: 'center' },
  starterPickRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  starterDot: { width: 10, height: 10, borderRadius: 5 },
  starterPickText: { flex: 1, fontSize: 13.5, fontFamily: 'Inter_600SemiBold' },
  emptyActions: {
    marginTop: 12,
    gap: 10,
    alignItems: 'center',
  },
  emptyBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 22,
    paddingVertical: 12,
    borderRadius: 14,
  },
  emptyBtnText: {
    color: '#1F1C18',
    fontSize: 14,
    fontFamily: 'Inter_700Bold',
  },
  secondaryBtn: {
    paddingHorizontal: 20,
    paddingVertical: 11,
    borderRadius: 14,
    borderWidth: 1.5,
  },
  secondaryBtnText: {
    fontSize: 13.5,
    fontFamily: 'Inter_600SemiBold',
  },
  familyBookBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 6,
    paddingHorizontal: 4,
  },
  familyBookBarLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 1,
  },
  sharedCountPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
  },
  sharedCountText: {
    fontSize: 11,
    fontFamily: 'Inter_600SemiBold',
  },
  shareBookPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
  },
  shareBookPillText: {
    fontSize: 11.5,
    fontFamily: 'Inter_700Bold',
  },
});
