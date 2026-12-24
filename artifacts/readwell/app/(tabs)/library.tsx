import React, { useState } from 'react';
import {
  View,
  Text,
  FlatList,
  StyleSheet,
  TouchableOpacity,
  TextInput,
  Platform,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { Feather } from '@expo/vector-icons';
import { useColors } from '@/hooks/useColors';
import { useResponsive } from '@/hooks/useResponsive';
import { useApp } from '@/context/CloudAppContext';
import { useFamily } from '@/context/FamilyContext';
import { BookCard } from '@/components/BookCard';
import { EmptyState } from '@/components/EmptyState';
import { ShareBookModal } from '@/components/ShareBookModal';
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
      title: 'Remove Book',
      message: `Remove "${bookTitle}" from your library?`,
      confirmText: 'Remove',
      cancelText: 'Cancel',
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

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <View style={[styles.header, { paddingTop: topPad, paddingHorizontal: horizontalPadding }]}>
        <View style={{ gap: 2 }}>
          <View style={[styles.eyebrowPill, { backgroundColor: `${colors.sage}22` }]}>
            <Text style={[styles.eyebrowPillText, { color: colors.sageDeep }]}>
              MY LIBRARY
            </Text>
          </View>
          <Animated.Text entering={FadeInDown.springify()} style={[styles.title, { color: colors.foreground }]}>
            Books & Readings
          </Animated.Text>
        </View>
        <Animated.View entering={FadeInDown.delay(100).springify()}>
          <TouchableOpacity
            testID="library-import-btn"
            onPress={() => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              router.push('/import');
            }}
            style={[styles.importPill, { borderColor: `${colors.terracotta}66`, backgroundColor: `${colors.terracotta}10` }]}
            activeOpacity={0.8}
          >
            <Feather name="plus" size={14} color={colors.terracotta} />
            <Text style={[styles.importPillText, { color: colors.terracotta }]}>Import</Text>
          </TouchableOpacity>
        </Animated.View>
      </View>

      {books.length > 0 && (
        <>
          <Animated.View entering={FadeInDown.delay(120).springify()} style={styles.searchRow}>
            <View style={[styles.searchBox, { backgroundColor: colors.card, borderColor: colors.border }]}>
              <Feather name="search" size={16} color={colors.mutedForeground} />
              <TextInput
                testID="library-search-input"
                style={[styles.searchInput, { color: colors.foreground }]}
                placeholder="Search by title or author..."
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
              { key: 'all', label: `All (${books.length})` },
              { key: 'in_progress', label: `In Progress (${inProgressCount})` },
              { key: 'finished', label: `Finished (${finishedCount})` },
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
              <Text style={[styles.sortLabel, { color: colors.mutedForeground }]}>Sort:</Text>
              {([
                { key: 'recent', label: 'Recent' },
                { key: 'progress', label: 'Progress' },
                { key: 'title', label: 'A–Z' },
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
              title={books.length === 0 ? 'Your library is empty' : 'No matching books'}
              subtitle={
                books.length === 0
                  ? 'Import a PDF, paste an article, or try a short starter reading to begin your habit.'
                  : 'Try a different search term or switch filters.'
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
                    <Text style={styles.emptyBtnText}>Import a Book</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => handleTryStarter()}
                    style={[styles.secondaryBtn, { borderColor: colors.border, backgroundColor: colors.card }]}
                    activeOpacity={0.85}
                  >
                    <Text style={[styles.secondaryBtnText, { color: colors.foreground }]}>
                      Try 3-min Starter Read
                    </Text>
                  </TouchableOpacity>
                  <View style={styles.starterPicksWrap}>
                    <Text style={[styles.starterPicksLabel, { color: colors.mutedForeground }]}>
                      Picked for your interests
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
                        <View style={[styles.starterDot, { backgroundColor: item.coverColor }]} />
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
                          Shared with {sharedKidCount} {sharedKidCount === 1 ? 'kid' : 'kids'}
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
                    <Text style={[styles.shareBookPillText, { color: '#1F1C18' }]}>Share</Text>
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
                      From Parent · {kidAssignment.rewardStars} stars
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
  header: {
    width: '100%',
    maxWidth: 860,
    alignSelf: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingBottom: 14,
  },
  eyebrowPill: {
    alignSelf: 'flex-start',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
    marginBottom: 2,
  },
  eyebrowPillText: {
    fontSize: 10,
    fontFamily: 'Inter_700Bold',
    letterSpacing: 0.9,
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
