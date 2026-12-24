import type { ImageSourcePropType } from 'react-native';

/**
 * Studio-crafted Warm Felt & Paper visual assets (Nano Banana 3)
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
