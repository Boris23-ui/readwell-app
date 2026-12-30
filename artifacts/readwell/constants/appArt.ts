import type { ImageSourcePropType } from 'react-native';

/**
 * Archival bookplate line-and-ink utility icons on warm cream rag paper,
 * bundled statically for both native (iOS/Android) and Expo Web.
 */
export const APP_ART = {
  logo: require('../assets/images/art/logo.jpg') as ImageSourcePropType,
  owlCoach: require('../assets/images/art/owl-coach.jpg') as ImageSourcePropType,
  emptyBookshelf: require('../assets/images/art/empty-bookshelf.jpg') as ImageSourcePropType,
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
