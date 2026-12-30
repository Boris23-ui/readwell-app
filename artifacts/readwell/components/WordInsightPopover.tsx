import React from 'react';
import {
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Feather } from '@expo/vector-icons';
import { useColors } from '@/hooks/useColors';
import { useLanguage } from '@/context/LanguageContext';
import type { WordInsightResult } from '@/utils/dictionary';

interface Props {
  insight: WordInsightResult | null;
  onClose: () => void;
  onSaveFlashcard: (insight: WordInsightResult) => void;
  onAskCoach: (insight: WordInsightResult) => void;
}

export function WordInsightPopover({
  insight,
  onClose,
  onSaveFlashcard,
  onAskCoach,
}: Props) {
  const colors = useColors();
  const { t } = useLanguage();
  if (!insight) return null;

  return (
    <Modal visible={Boolean(insight)} transparent statusBarTranslucent animationType="fade" onRequestClose={onClose}>
      <View style={styles.overlay} testID="word-insight-popover">
        <View
          style={[
            styles.card,
            { backgroundColor: colors.card, borderColor: colors.border, shadowColor: colors.shadow },
          ]}
        >
          <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.cardScroll}>
          <View style={styles.header}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.word, { color: colors.foreground }]}>
                {insight.word}
              </Text>
              <Text style={[styles.pos, { color: colors.primary }]}>
                {insight.partOfSpeech}
              </Text>
            </View>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn} testID="word-insight-close">
              <Feather name="x" size={18} color={colors.mutedForeground} />
            </TouchableOpacity>
          </View>

          <Text style={[styles.definition, { color: colors.foreground }]}>
            {insight.definition}
          </Text>

          {insight.contextSentence ? (
            <View
              style={[
                styles.contextBox,
                { backgroundColor: colors.cardFelt, borderColor: colors.border },
              ]}
            >
              <Text style={[styles.contextLabel, { color: colors.mutedForeground }]}>
                {t('word.inThisPassage')}
              </Text>
              <Text style={[styles.contextText, { color: colors.secondaryForeground }]}>
                “{insight.contextSentence}”
              </Text>
            </View>
          ) : null}

          <View style={styles.actions}>
            <TouchableOpacity
              testID="word-insight-flashcard-btn"
              onPress={() => onSaveFlashcard(insight)}
              style={[styles.actionBtn, { backgroundColor: `${colors.honey}33`, borderColor: colors.honeyDeep }]}
              activeOpacity={0.85}
            >
              <Feather name="layers" size={14} color={colors.honeyDeep} />
              <Text style={[styles.actionText, { color: colors.honeyDeep }]}>
                {t('fc.save')}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              testID="word-insight-coach-btn"
              onPress={() => onAskCoach(insight)}
              style={[styles.actionBtn, { backgroundColor: `${colors.primary}18`, borderColor: colors.primary }]}
              activeOpacity={0.85}
            >
              <Feather name="message-circle" size={14} color={colors.primary} />
              <Text style={[styles.actionText, { color: colors.primary }]}>
                {t('word.askCoach')}
              </Text>
            </TouchableOpacity>
          </View>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(18, 14, 10, 0.45)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  card: {
    width: '100%',
    maxWidth: 420,
    maxHeight: '85%',
    borderRadius: 22,
    borderWidth: 1.5,
    padding: 20,
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.16,
    shadowRadius: 16,
    elevation: 8,
  },
  cardScroll: {
    gap: 12,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 10,
  },
  word: {
    fontSize: 22,
    fontFamily: 'Newsreader_700Bold',
  },
  pos: {
    fontSize: 12,
    fontFamily: 'Inter_600SemiBold',
    textTransform: 'uppercase',
    letterSpacing: 0.7,
    marginTop: 2,
  },
  closeBtn: {
    padding: 4,
  },
  definition: {
    fontSize: 15,
    fontFamily: 'Inter_400Regular',
    lineHeight: 22,
  },
  contextBox: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 12,
    gap: 4,
  },
  contextLabel: {
    fontSize: 10,
    fontFamily: 'Inter_700Bold',
    letterSpacing: 0.8,
  },
  contextText: {
    fontSize: 13.5,
    fontFamily: 'Newsreader_400Regular_Italic',
    lineHeight: 20,
  },
  actions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 4,
  },
  actionBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: 12,
    borderWidth: 1,
    paddingVertical: 10,
    paddingHorizontal: 10,
  },
  actionText: {
    fontSize: 13,
    fontFamily: 'Inter_600SemiBold',
  },
});
