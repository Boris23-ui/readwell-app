import type { ImageSourcePropType } from 'react-native';
import type { BadgeKey } from '@/types';

/**
 * Archival bookplate line-and-ink utility icons on warm cream rag paper,
 * bundled statically for both native (iOS/Android) and Expo Web.
 */
export const APP_ART = {
  logo: require('../assets/images/art/logo.jpg') as ImageSourcePropType,
  owlCoach: require('../assets/images/art/owl-coach.jpg') as ImageSourcePropType,
  emptyBookshelf: require('../assets/images/art/empty-bookshelf.jpg') as ImageSourcePropType,
  readingArmchair: require('../assets/images/art/reading-armchair.jpg') as ImageSourcePropType,
  familyReading: require('../assets/images/art/family-reading-illustration.jpg') as ImageSourcePropType,
  extension: require('../assets/images/art/icon-extension.jpg') as ImageSourcePropType,
  quiz: require('../assets/images/art/icon-quiz.jpg') as ImageSourcePropType,
  flashcards: require('../assets/images/art/icon-flashcards.jpg') as ImageSourcePropType,
  importDoc: require('../assets/images/art/icon-import.jpg') as ImageSourcePropType,
  streak: require('../assets/images/art/icon-streak.jpg') as ImageSourcePropType,
  simplify: require('../assets/images/art/icon-simplify.jpg') as ImageSourcePropType,
  tts: require('../assets/images/art/icon-tts.jpg') as ImageSourcePropType,
  parentHub: require('../assets/images/art/icon-parent-hub.jpg') as ImageSourcePropType,
  kidExplorer: require('../assets/images/art/icon-kid-explorer.jpg') as ImageSourcePropType,
  individualFocus: require('../assets/images/art/icon-individual-focus.jpg') as ImageSourcePropType,
  tokenVault: require('../assets/images/art/icon-token-vault.jpg') as ImageSourcePropType,
  rewardStar: require('../assets/images/art/icon-reward-star.jpg') as ImageSourcePropType,
  familyChat: require('../assets/images/art/icon-family-chat.jpg') as ImageSourcePropType,
} as const;

export type AppArtKey = keyof typeof APP_ART;

/**
 * Bespoke archival bookplate covers for the starter reading shelf.
 */
export const STARTER_BOOK_ART: Record<string, ImageSourcePropType> = {
  'starter-attentive-reading': APP_ART.readingArmchair,
  'starter-science-curiosity': require('../assets/images/art/covers/cover-science-curiosity.jpg') as ImageSourcePropType,
  'starter-fiction-lantern': require('../assets/images/art/covers/cover-fiction-lantern.jpg') as ImageSourcePropType,
  'starter-history-printing': require('../assets/images/art/covers/cover-history-printing.jpg') as ImageSourcePropType,
  'starter-selfhelp-cadence': require('../assets/images/art/covers/cover-selfhelp-cadence.jpg') as ImageSourcePropType,
  'starter-nonfiction-maps': require('../assets/images/art/covers/cover-nonfiction-maps.jpg') as ImageSourcePropType,
  'starter-biography-notebook': require('../assets/images/art/covers/cover-biography-notebook.jpg') as ImageSourcePropType,
  'starter-fantasy-clockwork': require('../assets/images/art/covers/cover-fantasy-clockwork.jpg') as ImageSourcePropType,
  'starter-mystery-timetable': require('../assets/images/art/covers/cover-mystery-timetable.jpg') as ImageSourcePropType,
};

export function resolveStarterBookArt(bookId?: string | null): ImageSourcePropType | null {
  if (!bookId) return null;
  return STARTER_BOOK_ART[bookId] ?? null;
}

/**
 * Hand-engraved ex-libris medallions for all 8 achievement badges.
 */
export const BADGE_ART: Record<BadgeKey, ImageSourcePropType> = {
  'first-book': require('../assets/images/art/badges/badge-first-book.jpg') as ImageSourcePropType,
  'streak-7': require('../assets/images/art/badges/badge-streak-7.jpg') as ImageSourcePropType,
  'streak-30': require('../assets/images/art/badges/badge-streak-30.jpg') as ImageSourcePropType,
  'perfect-quiz': require('../assets/images/art/badges/badge-perfect-quiz.jpg') as ImageSourcePropType,
  'night-owl': require('../assets/images/art/badges/badge-night-owl.jpg') as ImageSourcePropType,
  'early-bird': require('../assets/images/art/badges/badge-early-bird.jpg') as ImageSourcePropType,
  comeback: require('../assets/images/art/badges/badge-comeback.jpg') as ImageSourcePropType,
  bookworm: require('../assets/images/art/badges/badge-bookworm.jpg') as ImageSourcePropType,
};

/**
 * Historical museum CC0/public-domain plates and traditional manuscript
 * artworks for all 10 Lire languages and the 3 distinct role experiences.
 */
export const THEME_ART = {
  arabianWarrior: require('../assets/images/art/themes/theme-arabian-warrior.jpg') as ImageSourcePropType,
  arabianPalace: require('../assets/images/art/themes/theme-arabian-palace.jpg') as ImageSourcePropType,
  chineseScholar: require('../assets/images/art/themes/theme-chinese-scholar.jpg') as ImageSourcePropType,
  chineseSalon: require('../assets/images/art/themes/theme-chinese-salon.jpg') as ImageSourcePropType,
  italianInventor: require('../assets/images/art/themes/theme-italian-inventor.jpg') as ImageSourcePropType,
  italianSalon: require('../assets/images/art/themes/theme-italian-salon.jpg') as ImageSourcePropType,
  japaneseSamurai: require('../assets/images/art/themes/theme-japanese-samurai.jpg') as ImageSourcePropType,
  japaneseSalon: require('../assets/images/art/themes/theme-japanese-salon.jpg') as ImageSourcePropType,
  spanishExplorer: require('../assets/images/art/themes/theme-spanish-explorer.jpg') as ImageSourcePropType,
  spanishSalon: require('../assets/images/art/themes/theme-spanish-salon.jpg') as ImageSourcePropType,
  frenchMusketeer: require('../assets/images/art/themes/theme-french-musketeer.jpg') as ImageSourcePropType,
  frenchSalon: require('../assets/images/art/themes/theme-french-salon.jpg') as ImageSourcePropType,
  germanKnight: require('../assets/images/art/themes/theme-german-knight.jpg') as ImageSourcePropType,
  germanSalon: require('../assets/images/art/themes/theme-german-salon.jpg') as ImageSourcePropType,
  portugueseNavigator: require('../assets/images/art/themes/theme-portuguese-navigator.jpg') as ImageSourcePropType,
  portugueseSalon: require('../assets/images/art/themes/theme-portuguese-salon.jpg') as ImageSourcePropType,
  russianFirebird: require('../assets/images/art/themes/theme-russian-firebird.jpg') as ImageSourcePropType,
  russianSalon: require('../assets/images/art/themes/theme-russian-salon.jpg') as ImageSourcePropType,
  englishStorybook: require('../assets/images/art/themes/theme-english-storybook.jpg') as ImageSourcePropType,
  englishSalon: require('../assets/images/art/themes/theme-english-salon.jpg') as ImageSourcePropType,
  individualAtelier: require('../assets/images/art/themes/banner-individual-atelier.jpg') as ImageSourcePropType,
} as const;

export type ThemeArtKey = keyof typeof THEME_ART;
