import React, { useEffect, useState, useRef, useCallback, useMemo } from 'react';
import {
  View,
  Text,
  TextInput,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
  Image,
} from 'react-native';
import Animated, { FadeInDown, FadeInUp, Layout, ZoomIn } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import { Feather } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import * as ImagePicker from 'expo-image-picker';
import { useColors } from '@/hooks/useColors';
import { useApp } from '@/context/CloudAppContext';
import { useEntitlements } from '@/context/EntitlementContext';
import { useLanguage } from '@/context/LanguageContext';
import { useFamily } from '@/context/FamilyContext';
import { useThemeMode } from '@/context/ThemeContext';
import { AmbientArtBackdrop } from '@/components/AmbientArtBackdrop';
import { EditorialRoleBar } from '@/components/EditorialRoleBar';
import {
  resolveRoleBackdropArt,
  resolveRoleBackdropOpacity,
} from '@/constants/culturalThemes';
import { Book, OriginalFileFormat, Segment } from '@/types';
import {
  splitIntoParagraphs,
  groupIntoSegments,
  buildPdfSegments,
  buildRawTextSegments,
  sanitizeHtmlForPreview,
  countWords,
  getPdfQualityWarning,
  randomCoverColor,
  type PdfQualityWarning,
} from '@/utils/content';
import {
  extractTextFromFile,
  extractUrlArticle,
  fetchStagedClip,
  renderPdf,
  RenderPdfResult,
  deletePdfPages,
  confirmPdfSaved,
  isAbortError,
  isUpgradeRequiredError,
  type StagedWebClip,
  type UploadFile,
  type UploadProgress,
} from '@/utils/api';
import { showAlert } from '@/utils/alert';
import { APP_ART } from '@/constants/appArt';

// Mobile-only import — resolved at runtime so web bundle is not affected
let DocumentPicker: typeof import('expo-document-picker') | null = null;
if (Platform.OS !== 'web') {
  try {
    DocumentPicker = require('expo-document-picker');
  } catch {}
}

const ACCEPTED_EXTENSIONS = ['.pdf', '.txt', '.md', '.html', '.png', '.jpg', '.webp'];
const ACCEPTED_MIME = 'application/pdf,text/plain,text/markdown,text/html,image/png,image/jpeg,image/webp';

function createImportAbortError(): Error {
  const error = new Error('Import cancelled.');
  error.name = 'AbortError';
  return error;
}

// ─── File Drop Zone (web-only inner component) ───────────────────────────────

function WebDropZone({
  onFile,
  isDragging,
  setIsDragging,
  isExtracting,
  extractingLabel = 'Extracting text…',
  colors,
}: {
  onFile: (file: File) => void;
  isDragging: boolean;
  setIsDragging: (v: boolean) => void;
  isExtracting: boolean;
  extractingLabel?: string;
  colors: ReturnType<typeof useColors>;
}) {
  const { t } = useLanguage();
  const inputRef = useRef<HTMLInputElement | null>(null);

  const handleDrop = useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      e.stopPropagation();
      setIsDragging(false);
      const file = e.dataTransfer.files?.[0];
      if (file) onFile(file);
    },
    [onFile, setIsDragging],
  );

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) onFile(file);
    // Reset so the same file can be re-selected
    if (e.target) e.target.value = '';
  };

  return (
    // @ts-ignore — div is valid inside React Native Web
    <div
      onDrop={handleDrop}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDragEnter={(e: React.DragEvent<HTMLDivElement>) => {
        e.preventDefault();
        setIsDragging(true);
      }}
      style={{
        borderRadius: colors.radius,
        borderWidth: 2,
        borderStyle: isDragging ? 'solid' : 'dashed',
        borderColor: isDragging ? colors.primary : colors.border,
        backgroundColor: isDragging ? `${colors.primary}10` : `${colors.card}EC`,
        padding: 32,
        display: 'flex',
        flexDirection: 'column' as const,
        alignItems: 'center',
        gap: 12,
        cursor: 'pointer',
        transition: 'all 0.15s ease',
        position: 'relative',
      }}
      onClick={() => !isExtracting && inputRef.current?.click()}
    >
      {/* Hidden real file input */}
      {/* @ts-ignore */}
      <input
        ref={inputRef}
        type="file"
        accept={ACCEPTED_MIME}
        style={{ display: 'none' }}
        onChange={handleInputChange}
      />

      {isExtracting ? (
        <>
          {/* @ts-ignore */}
          <div style={{ marginBottom: 4 }}>
            <ActivityIndicator color={colors.primary} size="large" />
          </div>
          {/* @ts-ignore */}
          <span style={{ fontSize: 16, fontWeight: '600', color: colors.foreground }}>
            {extractingLabel}
          </span>
          {/* @ts-ignore */}
          <span style={{ fontSize: 13, color: colors.mutedForeground }}>
            {t('import.takesASecond')}
          </span>
        </>
      ) : isDragging ? (
        <>
          {/* @ts-ignore */}
          <div
            style={{
              width: 64,
              height: 64,
              borderRadius: 32,
              backgroundColor: `${colors.primary}20`,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Feather name="download" size={28} color={colors.primary} />
          </div>
          {/* @ts-ignore */}
          <span style={{ fontSize: 17, fontWeight: '700', color: colors.primary }}>
            {t('import.dropItHere')}
          </span>
        </>
      ) : (
        <>
          {/* @ts-ignore */}
          <div
            style={{
              width: 72,
              height: 72,
              borderRadius: 20,
              backgroundColor: '#FFFDF8',
              border: `1px solid ${colors.border}`,
              overflow: 'hidden',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              marginBottom: 4,
              boxShadow: '0 8px 20px rgba(90, 70, 40, 0.10)',
            }}
          >
            <Image source={APP_ART.importDoc} style={{ width: 72, height: 72 }} resizeMode="cover" />
          </div>
          {/* @ts-ignore */}
          <span
            style={{ fontSize: 16, fontWeight: '600', color: colors.foreground, textAlign: 'center' }}
          >
            {t('import.dropFileHere')}
          </span>
          {/* @ts-ignore */}
          <span
            style={{ fontSize: 13, color: colors.mutedForeground, textAlign: 'center', lineHeight: '1.5' }}
          >
            {t('import.clickToBrowse')}
          </span>
          {/* @ts-ignore */}
          <div
            style={{
              display: 'flex',
              flexDirection: 'row',
              gap: 8,
              flexWrap: 'wrap',
              justifyContent: 'center',
              marginTop: 4,
            }}
          >
            {ACCEPTED_EXTENSIONS.map(ext => (
              // @ts-ignore
              <span
                key={ext}
                style={{
                  fontSize: 11,
                  fontWeight: '600',
                  color: colors.mutedForeground,
                  backgroundColor: colors.muted,
                  padding: '3px 8px',
                  borderRadius: 6,
                  textTransform: 'uppercase',
                  letterSpacing: 0.5,
                }}
              >
                {ext.replace('.', '')}
              </span>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

// ─── Mobile Media Buttons ─────────────────────────────────────────────────────

function inferMimeTypeFromName(name: string, reportedMime?: string | null): string {
  const cleanReported = typeof reportedMime === 'string' ? reportedMime.trim().toLowerCase() : '';
  if (cleanReported && cleanReported !== 'application/octet-stream') {
    return cleanReported;
  }
  const lowerName = name.toLowerCase();
  if (lowerName.endsWith('.md') || lowerName.endsWith('.markdown')) return 'text/markdown';
  if (lowerName.endsWith('.txt')) return 'text/plain';
  if (lowerName.endsWith('.html') || lowerName.endsWith('.htm')) return 'text/html';
  if (lowerName.endsWith('.pdf')) return 'application/pdf';
  if (lowerName.endsWith('.png')) return 'image/png';
  if (lowerName.endsWith('.jpg') || lowerName.endsWith('.jpeg')) return 'image/jpeg';
  if (lowerName.endsWith('.webp')) return 'image/webp';
  return cleanReported || 'application/octet-stream';
}

function MobileMediaButtons({
  onFilePicked,
  isExtracting,
  extractingLabel = 'Extracting text…',
  colors,
}: {
  onFilePicked: (uri: string, name: string, mimeType: string) => void;
  isExtracting: boolean;
  extractingLabel?: string;
  colors: ReturnType<typeof useColors>;
}) {
  const { t } = useLanguage();
  const handlePick = async () => {
    if (!DocumentPicker) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: [
          'application/pdf',
          'text/plain',
          'text/markdown',
          'text/x-markdown',
          'text/html',
          'image/*',
        ],
        copyToCacheDirectory: true,
        multiple: false,
        // base64 is not needed for upload (we stream the local URI via FormData)
        // and returning it can cause File/Blob getter issues in some React Native versions.
        base64: false,
      });
      if (!result.canceled && result.assets?.[0]) {
        const asset = result.assets[0];
        const fileName = asset.name ?? 'document';
        const mimeType = inferMimeTypeFromName(fileName, asset.mimeType);
        onFilePicked(asset.uri, fileName, mimeType);
      }
    } catch (e) {
      console.error('DocumentPicker error', e);
    }
  };

  const handlePhotoLibrary = async () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    try {
      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        await showAlert(
          t('import.permissionRequired'),
          t('import.photoPermissionMsg'),
        );
        return;
      }
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        quality: 0.85,
      });
      if (!result.canceled && result.assets?.[0]) {
        const asset = result.assets[0];
        const uri = asset.uri;
        const name = asset.fileName || uri.split('/').pop() || 'photo.jpg';
        const mimeType = asset.mimeType || 'image/jpeg';
        onFilePicked(uri, name, mimeType);
      }
    } catch (e) {
      console.error('ImagePicker library error', e);
    }
  };

  const handleCamera = async () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    try {
      const permission = await ImagePicker.requestCameraPermissionsAsync();
      if (!permission.granted) {
        await showAlert(t('import.permissionRequired'), t('import.cameraPermissionMsg'));
        return;
      }
      const result = await ImagePicker.launchCameraAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        quality: 0.8,
      });
      if (!result.canceled && result.assets?.[0]) {
        const asset = result.assets[0];
        const uri = asset.uri;
        const name = uri.split('/').pop() || 'photo.jpg';
        const mimeType = 'image/jpeg';
        onFilePicked(uri, name, mimeType);
      }
    } catch (e) {
      console.error('ImagePicker error', e);
    }
  };

  return (
    <Animated.View entering={ZoomIn.springify()} layout={Layout.springify()} style={{ gap: 10 }}>
      <TouchableOpacity
        testID="mobile-pick-file-btn"
        onPress={handlePick}
        disabled={isExtracting}
        style={[
          styles.mobilePickerBtn,
          {
            backgroundColor: colors.card,
            borderColor: colors.border,
            opacity: isExtracting ? 0.6 : 1,
          },
        ]}
        activeOpacity={0.75}
      >
        {isExtracting ? (
          <>
            <ActivityIndicator color={colors.primary} />
            <Text style={[styles.mobilePickerText, { color: colors.foreground }]}>
              {extractingLabel}
            </Text>
          </>
        ) : (
          <>
            <View style={[styles.mobilePickerIcon, { backgroundColor: colors.muted }]}>
              <Feather name="file-text" size={22} color={colors.mutedForeground} />
            </View>
            <View style={styles.mobilePickerLabel}>
              <Text style={[styles.mobilePickerText, { color: colors.foreground }]}>
                {t('import.chooseFile')}
              </Text>
              <Text style={[styles.mobilePickerSub, { color: colors.mutedForeground }]}>
                {t('import.supportedFormats')}
              </Text>
            </View>
            <Feather name="chevron-right" size={16} color={colors.mutedForeground} />
          </>
        )}
      </TouchableOpacity>

      <TouchableOpacity
        testID="mobile-pick-photo-btn"
        onPress={handlePhotoLibrary}
        disabled={isExtracting}
        style={[
          styles.mobilePickerBtn,
          {
            backgroundColor: colors.card,
            borderColor: colors.border,
            opacity: isExtracting ? 0.6 : 1,
          },
        ]}
        activeOpacity={0.75}
      >
        {isExtracting ? (
          <>
            <ActivityIndicator color={colors.primary} />
            <Text style={[styles.mobilePickerText, { color: colors.foreground }]}>
              {extractingLabel}
            </Text>
          </>
        ) : (
          <>
            <View style={[styles.mobilePickerIcon, { backgroundColor: colors.muted }]}>
              <Feather name="image" size={22} color={colors.mutedForeground} />
            </View>
            <View style={styles.mobilePickerLabel}>
              <Text style={[styles.mobilePickerText, { color: colors.foreground }]}>
                {t('import.chooseFromPhotos')}
              </Text>
              <Text style={[styles.mobilePickerSub, { color: colors.mutedForeground }]}>
                {t('import.chooseFromPhotosSub')}
              </Text>
            </View>
            <Feather name="chevron-right" size={16} color={colors.mutedForeground} />
          </>
        )}
      </TouchableOpacity>

      <TouchableOpacity
        testID="mobile-take-photo-btn"
        onPress={handleCamera}
        disabled={isExtracting}
        style={[
          styles.mobilePickerBtn,
          {
            backgroundColor: colors.card,
            borderColor: colors.border,
            opacity: isExtracting ? 0.6 : 1,
          },
        ]}
        activeOpacity={0.75}
      >
        {isExtracting ? (
          <>
            <ActivityIndicator color={colors.primary} />
            <Text style={[styles.mobilePickerText, { color: colors.foreground }]}>
              {extractingLabel}
            </Text>
          </>
        ) : (
          <>
            <View style={[styles.mobilePickerIcon, { backgroundColor: colors.muted }]}>
              <Feather name="camera" size={22} color={colors.mutedForeground} />
            </View>
            <View style={styles.mobilePickerLabel}>
              <Text style={[styles.mobilePickerText, { color: colors.foreground }]}>
                {t('import.takePicture')}
              </Text>
              <Text style={[styles.mobilePickerSub, { color: colors.mutedForeground }]}>
                {t('import.scanPageSub')}
              </Text>
            </View>
            <Feather name="chevron-right" size={16} color={colors.mutedForeground} />
          </>
        )}
      </TouchableOpacity>
    </Animated.View>
  );
}

// ─── Extracted file badge ────────────────────────────────────────────────────

function FileBadge({
  filename,
  charCount,
  isPdf,
  isImage,
  pageCount,
  onClear,
  colors,
}: {
  filename: string;
  charCount: number;
  isPdf?: boolean;
  isImage?: boolean;
  pageCount?: number;
  onClear: () => void;
  colors: ReturnType<typeof useColors>;
}) {
  return (
    <Animated.View 
      entering={FadeInUp.springify()} 
      layout={Layout.springify()}
      style={[styles.fileBadge, { backgroundColor: `${colors.primary}12`, borderColor: `${colors.primary}30` }]}
    >
      <Feather name={isPdf ? 'file-text' : isImage ? 'image' : 'file'} size={18} color={colors.primary} />
      <View style={styles.fileBadgeInfo}>
        <Text style={[styles.fileBadgeName, { color: colors.foreground }]} numberOfLines={1}>
          {filename}
        </Text>
        <Text style={[styles.fileBadgeMeta, { color: colors.mutedForeground }]}>
          {isPdf && pageCount
            ? `${pageCount} page${pageCount !== 1 ? 's' : ''} rendered`
            : isImage && charCount === 0
            ? 'Original image preserved'
            : `${(charCount / 1000).toFixed(1)}k characters extracted`}
        </Text>
      </View>
      <TouchableOpacity onPress={onClear} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
        <Feather name="x-circle" size={18} color={colors.mutedForeground} />
      </TouchableOpacity>
    </Animated.View>
  );
}

// ─── Main screen ─────────────────────────────────────────────────────────────

export default function ImportScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { books, addBook, registerPendingPdfImport, clearPendingPdfImport } = useApp();
  const { entitlement, isPro, openUpgradeModal, getQuota, refreshEntitlements } = useEntitlements();
  const { effectiveRole } = useFamily();
  const { isDark, culturalTheme } = useThemeMode();
  const { languageMeta, isRTL, t } = useLanguage();
  const dirStyle = { writingDirection: isRTL ? ('rtl' as const) : ('ltr' as const) };
  const prefillParams = useLocalSearchParams<{
    clipId?: string | string[];
    autostart?: string | string[];
    url?: string | string[];
    text?: string | string[];
    title?: string | string[];
    author?: string | string[];
  }>();

  const [importMode, setImportMode] = useState<'file' | 'url' | 'paste'>('file');
  const [urlInput, setUrlInput] = useState('');
  const [isFetchingUrl, setIsFetchingUrl] = useState(false);
  const [isLoadingClip, setIsLoadingClip] = useState(false);
  const [extensionClipMeta, setExtensionClipMeta] = useState<Pick<
    StagedWebClip,
    'kind' | 'url' | 'wordCount' | 'pagesRead' | 'totalPages' | 'truncated'
  > | null>(null);
  const [title, setTitle] = useState('');
  const [author, setAuthor] = useState('');
  const [content, setContent] = useState('');
  const [language, setLanguage] = useState(languageMeta.englishName);
  const [languageTouched, setLanguageTouched] = useState(false);

  useEffect(() => {
    if (!languageTouched) {
      setLanguage(languageMeta.englishName);
    }
  }, [languageMeta.englishName, languageTouched]);
  const [processing, setProcessing] = useState(false);
  const [extracting, setExtracting] = useState(false);
  const [error, setError] = useState('');
  const [isDragging, setIsDragging] = useState(false);
  const [sourceFile, setSourceFile] = useState<{ name: string; chars: number } | null>(null);
  const [originalMeta, setOriginalMeta] = useState<{
    format: OriginalFileFormat;
    fileName?: string;
    mimeType?: string;
    content?: string;
    fileUrl?: string;
    ocrSkipped?: boolean;
  } | null>(null);

  // ── Prefill from the browser extension ("Read in ReadWell") ──────────────
  // Preferred path: ?clipId=rwc_... loads the complete staged article or PDF
  // straight from /api/clips/:id with zero double-extraction and zero truncation.
  // Fallback path: ?url= or ?text= prefills the form without auto-burning quota.
  const prefillAppliedRef = useRef(false);
  useEffect(() => {
    if (prefillAppliedRef.current) return;
    const pick = (v?: string | string[]) => (Array.isArray(v) ? v[0] : v) ?? '';
    const clipId = pick(prefillParams.clipId).trim();
    const shouldAutostart = pick(prefillParams.autostart).trim() === '1';
    const url = pick(prefillParams.url).trim();
    const text = pick(prefillParams.text);
    const prefillTitle = pick(prefillParams.title).trim();
    const prefillAuthor = pick(prefillParams.author).trim();

    if (clipId && /^rwc_[A-Za-z0-9_-]{16,64}$/.test(clipId)) {
      prefillAppliedRef.current = true;
      setIsLoadingClip(true);
      setError('');
      setImportMode('paste');
      void fetchStagedClip(clipId)
        .then(async (clip) => {
          const cleanTitle = clip.title.slice(0, 200);
          const cleanAuthor = clip.author ? clip.author.slice(0, 120) : '';
          setTitle(cleanTitle);
          if (cleanAuthor) setAuthor(cleanAuthor);
          if (clip.url) setUrlInput(clip.url.slice(0, 2048));
          setContent(clip.text);
          setSourceFile({
            name: clip.url || clip.title,
            chars: clip.text.length,
          });
          setExtensionClipMeta({
            kind: clip.kind,
            url: clip.url,
            wordCount: clip.wordCount,
            pagesRead: clip.pagesRead,
            totalPages: clip.totalPages,
            truncated: clip.truncated,
          });

          // True 1-click browser-to-reader handoff when invoked via "Read in ReadWell"
          const limit = entitlement.limits.maxBooks;
          const underBookLimit = limit === null || books.length < limit;
          if (shouldAutostart && underBookLimit) {
            const paragraphs = splitIntoParagraphs(clip.text.trim());
            if (paragraphs.length >= 2) {
              const rawSegments = groupIntoSegments(paragraphs, 5);
              const segments: Segment[] = rawSegments.map((paragraphGroup, i) => ({
                index: i,
                paragraphs: paragraphGroup,
              }));
              const bookId = Date.now().toString() + Math.random().toString(36).substring(2, 9);
              const book: Book = {
                id: bookId,
                title: cleanTitle || 'Web Reading',
                author: cleanAuthor,
                content: clip.text.trim().slice(0, 4000),
                segments,
                status: 'in_progress',
                createdAt: new Date().toISOString(),
                wordCount: countWords(clip.text),
                currentSegmentIndex: 0,
                coverColor: randomCoverColor(),
                sourceType: 'text',
              };
              await addBook(book);
              router.replace(`/reader/${book.id}`);
            }
          }
        })
        .catch((err: any) => {
          setError(
            err?.message ||
              'Could not load the clip from the browser extension. You can still paste the URL or text below.',
          );
          if (/^https?:\/\//i.test(url)) {
            setImportMode('url');
            setUrlInput(url.slice(0, 2048));
          }
        })
        .finally(() => {
          setIsLoadingClip(false);
        });
      return;
    }

    if (!url && !text.trim()) return;
    prefillAppliedRef.current = true;

    if (prefillTitle) setTitle(prefillTitle.slice(0, 200));
    if (prefillAuthor) setAuthor(prefillAuthor.slice(0, 120));
    // Only http(s) URLs are accepted; anything else (javascript:, file:) is ignored.
    if (/^https?:\/\//i.test(url)) {
      setImportMode('url');
      setUrlInput(url.slice(0, 2048));
    } else if (text.trim()) {
      setImportMode('paste');
      setContent(text.slice(0, 20000));
    }
  }, [
    prefillParams.clipId,
    prefillParams.url,
    prefillParams.text,
    prefillParams.title,
    prefillParams.author,
  ]);

  const maxBooksLimit = entitlement.limits.maxBooks;
  const maxPdfPagesLimit = entitlement.limits.maxPdfPages ?? (isPro ? 150 : 25);
  const extractQuota = getQuota('dailyExtracts');
  const currentBooks = books.length;

  const checkStorageLimit = (isPdf: boolean, incomingPages = 0): boolean => {
    if (maxBooksLimit !== null && currentBooks >= maxBooksLimit) {
      openUpgradeModal({
        feature: 'maxBooks',
        limit: maxBooksLimit,
        used: currentBooks,
      });
      setError(
        `Free libraries hold up to ${maxBooksLimit} active books (${currentBooks}/${maxBooksLimit} used). Delete a book or upgrade to Lire Pro for unlimited books.`,
      );
      return false;
    }
    if (isPdf && incomingPages > maxPdfPagesLimit) {
      openUpgradeModal({
        feature: 'maxPdfPages',
        limit: maxPdfPagesLimit,
        used: incomingPages,
      });
      setError(
        `This PDF has ${incomingPages} pages, which exceeds your ${isPro ? 'Pro' : 'Free'} limit of ${maxPdfPagesLimit} pages per PDF.`,
      );
      return false;
    }
    return true;
  };
  const [pdfData, setPdfData] = useState<RenderPdfResult | null>(null);
  const [pdfQualityWarning, setPdfQualityWarning] = useState<PdfQualityWarning | null>(null);
  const [statusMsg, setStatusMsg] = useState('');
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const importAbortRef = useRef<AbortController | null>(null);
  const isMountedRef = useRef(true);

  const isStandaloneImage =
    originalMeta?.format === 'image' && Boolean(originalMeta.fileUrl);

  const canProcess =
    title.trim().length > 0 &&
    (pdfData
      ? pdfData.pages.length > 0
      : isStandaloneImage || content.trim().length > 50);
  const topPad = Platform.OS === 'web' ? 20 : insets.top + 12;

  const contentWordCount = useMemo(() => (content ? countWords(content) : 0), [content]);
  const estimatedSegmentCount = useMemo(() => {
    if (pdfData || content.trim().length <= 50) return 0;
    return Math.max(1, Math.ceil(splitIntoParagraphs(content).length / 5));
  }, [pdfData, content]);
  const isLargeExtractedText = Boolean(sourceFile && !pdfData && content.length > 50_000);

  useEffect(() => {
    return () => {
      isMountedRef.current = false;
      importAbortRef.current?.abort();
    };
  }, []);

  const cancelImport = useCallback(() => {
    importAbortRef.current?.abort();
    setUploadProgress(null);
    setStatusMsg('Cancelling import…');
  }, []);

  const updateUploadProgress = useCallback((progress: UploadProgress) => {
    if (!isMountedRef.current) return;
    setUploadProgress(progress.phase === 'uploading' ? progress.fraction : null);
    setStatusMsg(
      progress.phase === 'uploading'
        ? `Uploading PDF… ${Math.round(progress.fraction * 100)}%`
        : 'Rendering pages and extracting text…',
    );
  }, []);

  const discardPdfPages = useCallback((serverBookId: string) => {
    deletePdfPages(serverBookId)
      .then(() => clearPendingPdfImport(serverBookId))
      .catch(() => {
        // Keep the pending-import record when offline so launch cleanup can
        // retry the deletion later.
        console.warn('PDF page cleanup deferred until the app reconnects');
      });
  }, [clearPendingPdfImport]);

  // ── Shared handler: receives extracted text from any source ──────────────

  const applyExtractedText = (
    text: string,
    suggestedTitle: string,
    filename: string,
    original?: {
      format: OriginalFileFormat;
      mimeType?: string;
      content?: string;
      fileUrl?: string;
      ocrSkipped?: boolean;
    } | null,
  ) => {
    setPdfData(null);
    setPdfQualityWarning(null);
    setContent(text);
    if (!title.trim() && suggestedTitle) setTitle(suggestedTitle);
    setSourceFile({ name: filename, chars: text.length });
    setOriginalMeta(
      original
        ? {
            format: original.format,
            fileName: filename,
            mimeType: original.mimeType,
            content: original.content,
            fileUrl: original.fileUrl,
            ocrSkipped: original.ocrSkipped,
          }
        : null,
    );
    setError('');
    if (Platform.OS !== 'web') {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    }
  };

  // ── PDF: render pages on the server, then build a page-based book ──────────

  const handlePdfFile = async (file: UploadFile, filename: string, signal: AbortSignal) => {
    setStatusMsg('Uploading PDF…');
    setUploadProgress(null);
    try {
      const result = await renderPdf(file, { signal, onProgress: updateUploadProgress, language });
      if (signal.aborted) throw createImportAbortError();
      setStatusMsg('');
      setUploadProgress(null);
      // Track this render so orphaned page images can be cleaned up if the
      // app is killed before the book is saved.
      await registerPendingPdfImport(result.bookId);
      setPdfData(result);
      setPdfQualityWarning(getPdfQualityWarning(result.pages));
      // Combined text feeds quiz generation and the word count.
      const combinedText = result.pages.map(p => p.text).join('\n\n').trim();
      setContent(combinedText);
      if (!title.trim() && result.suggestedTitle) setTitle(result.suggestedTitle);
      setSourceFile({ name: filename, chars: combinedText.length });
      setOriginalMeta({
        format: 'pdf',
        fileName: filename,
        mimeType: 'application/pdf',
        fileUrl: result.originalFileUrl,
      });
      setError('');
      refreshEntitlements().catch(() => {});
      if (Platform.OS !== 'web') {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      }
    } catch (e: any) {
      if (isAbortError(e)) throw e;
      if (isUpgradeRequiredError(e)) {
        setStatusMsg('');
        setUploadProgress(null);
        throw e;
      }
      // Oversized file errors (>20MB) should surface immediately.
      const msg = e?.message ?? '';
      if (/too large/i.test(msg)) {
        setStatusMsg('');
        throw e;
      }
      // If page-image rendering exceeded the 150-page cap or Poppler is unavailable,
      // fall back to a reflowable text book so large textbooks still import cleanly.
      setStatusMsg(
        /maximum supported/i.test(msg)
          ? 'Large PDF (>150 pages) — extracting reflowable text instead…'
          : 'Rendering failed — extracting text instead…',
      );
      const result = await extractTextFromFile(file, {
        signal,
        onProgress: progress => {
          if (progress.phase === 'uploading') {
            updateUploadProgress(progress);
          } else {
            setStatusMsg('Extracting text…');
          }
        },
      });
      applyExtractedText(
        result.text,
        result.suggestedTitle,
        result.originalFileName || filename,
        result.originalFileUrl
          ? {
              format: result.originalFormat || 'pdf',
              mimeType: result.originalMimeType || 'application/pdf',
              fileUrl: result.originalFileUrl,
              ocrSkipped: result.ocrSkipped,
            }
          : null,
      );
      setStatusMsg('');
      setUploadProgress(null);
    }
  };

  // ── Web: file dropped / browsed ──────────────────────────────────────────

  const handleWebFile = async (file: File) => {
    const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
    const isImage = ['png', 'jpg', 'jpeg', 'webp'].includes(ext) || file.type.startsWith('image/');
    if (!['pdf', 'txt', 'md', 'markdown', 'html', 'htm', 'png', 'jpg', 'jpeg', 'webp'].includes(ext) && !isImage) {
      setError(`Unsupported file type ".${ext}". Please use PDF, TXT, Markdown, HTML, or an image.`);
      return;
    }

    if (!checkStorageLimit(ext === 'pdf')) return;

    setExtracting(true);
    setError('');
    const controller = new AbortController();
    importAbortRef.current = controller;

    try {
      if (ext === 'pdf') {
        // PDF → render pages on the server
        await handlePdfFile(file, file.name, controller.signal);
      } else if (ext === 'html' || ext === 'htm') {
        setStatusMsg('Extracting text & preserving original HTML…');
        const result = await extractTextFromFile(file, {
          signal: controller.signal,
          language,
        });
        const preservedHtml =
          result.originalHtml ||
          sanitizeHtmlForPreview(await file.text()).slice(0, 500_000);
        applyExtractedText(
          result.text,
          result.suggestedTitle,
          result.originalFileName || file.name,
          {
            format: 'html',
            mimeType: result.originalMimeType || file.type || 'text/html',
            content: preservedHtml,
            fileUrl: result.originalFileUrl,
          },
        );
      } else if (isImage) {
        setStatusMsg('Saving image & scanning text…');
        const result = await extractTextFromFile(file, {
          signal: controller.signal,
          language,
        });
        const fallbackTitle = file.name
          .replace(/\.[^.]+$/, '')
          .replace(/[-_]/g, ' ')
          .trim();
        applyExtractedText(
          result.text || '',
          result.suggestedTitle || fallbackTitle,
          result.originalFileName || file.name,
          {
            format: result.originalFormat || 'image',
            mimeType: result.originalMimeType || file.type || 'image/jpeg',
            fileUrl: result.originalFileUrl,
            ocrSkipped: result.ocrSkipped,
          },
        );
      } else {
        // Plain text / Markdown → read verbatim in browser to preserve exact visual formatting
        const text = await file.text();
        if (controller.signal.aborted) throw createImportAbortError();
        const rawName = file.name.replace(/\.[^.]+$/, '');
        const suggestedTitle = rawName.replace(/[-_]/g, ' ').trim();
        const isMarkdown = ext === 'md' || ext === 'markdown' || file.type === 'text/markdown';
        applyExtractedText(text, suggestedTitle, file.name, {
          format: isMarkdown ? 'markdown' : 'text',
          mimeType: file.type || (isMarkdown ? 'text/markdown' : 'text/plain'),
          content: text,
        });
      }
    } catch (e: any) {
      if (isAbortError(e)) {
        if (isMountedRef.current) setError('Import cancelled. Choose another file when ready.');
      } else if (isMountedRef.current) {
        setError(e?.message ?? 'Failed to extract text from file.');
      }
    } finally {
      if (importAbortRef.current === controller) {
        importAbortRef.current = null;
        if (isMountedRef.current) {
          setExtracting(false);
          setStatusMsg('');
          setUploadProgress(null);
        }
      }
    }
  };

  // ── Mobile: document picked ──────────────────────────────────────────────

  const handleMobileFile = async (uri: string, name: string, mimeType: string) => {
    const ext = name.split('.').pop()?.toLowerCase() ?? '';
    const isPdf = mimeType === 'application/pdf' || ext === 'pdf';

    if (!checkStorageLimit(isPdf)) return;

    setExtracting(true);
    setError('');
    const controller = new AbortController();
    importAbortRef.current = controller;

    try {
      const mobileFile: UploadFile = { uri, name, type: mimeType };
      if (mimeType === 'application/pdf' || ext === 'pdf') {
        await handlePdfFile(mobileFile, name, controller.signal);
      } else {
        setStatusMsg('Uploading file…');
        const result = await extractTextFromFile(mobileFile, {
          signal: controller.signal,
          language,
          onProgress: progress => {
            if (progress.phase === 'uploading') {
              setUploadProgress(progress.fraction);
              setStatusMsg(`Uploading file… ${Math.round(progress.fraction * 100)}%`);
            }
            else setStatusMsg('Extracting text…');
          },
        });
        const isHtml = mimeType === 'text/html' || ext === 'html' || ext === 'htm';
        const isMarkdown = mimeType === 'text/markdown' || ext === 'md' || ext === 'markdown';
        const isTxt = mimeType === 'text/plain' || ext === 'txt';
        const isImage =
          mimeType.startsWith('image/') ||
          ['png', 'jpg', 'jpeg', 'webp'].includes(ext);
        const fallbackTitle = name
          .replace(/\.[^.]+$/, '')
          .replace(/[-_]/g, ' ')
          .trim();
        applyExtractedText(
          result.text || '',
          result.suggestedTitle || fallbackTitle,
          result.originalFileName || name,
          isImage
            ? {
                format: result.originalFormat || 'image',
                mimeType: result.originalMimeType || mimeType || 'image/jpeg',
                fileUrl: result.originalFileUrl,
                ocrSkipped: result.ocrSkipped,
              }
            : isHtml
            ? {
                format: 'html',
                mimeType: result.originalMimeType || 'text/html',
                content: result.originalHtml,
                fileUrl: result.originalFileUrl,
              }
            : isMarkdown
            ? {
                format: 'markdown',
                mimeType: result.originalMimeType || 'text/markdown',
                content: result.text,
              }
            : isTxt
            ? {
                format: 'text',
                mimeType: result.originalMimeType || 'text/plain',
                content: result.text,
              }
            : result.originalFileUrl || result.originalFormat
            ? {
                format: result.originalFormat || 'text',
                mimeType: result.originalMimeType || mimeType,
                fileUrl: result.originalFileUrl,
                ocrSkipped: result.ocrSkipped,
              }
            : null,
        );
      }
    } catch (e: any) {
      if (isAbortError(e)) {
        if (isMountedRef.current) setError('Import cancelled. Choose another file when ready.');
      } else if (isMountedRef.current) {
        setError(e?.message ?? 'Failed to read file.');
      }
    } finally {
      if (importAbortRef.current === controller) {
        importAbortRef.current = null;
        if (isMountedRef.current) {
          setExtracting(false);
          setStatusMsg('');
          setUploadProgress(null);
        }
      }
    }
  };

  // ── URL Article Extraction ───────────────────────────────────────────────

  const handleFetchUrl = async () => {
    const trimmed = urlInput.trim();
    if (!trimmed) {
      setError('Please enter an article URL starting with https:// or http://');
      return;
    }
    if (!checkStorageLimit(false)) return;

    setIsFetchingUrl(true);
    setError('');
    try {
      const result = await extractUrlArticle(trimmed);
      applyExtractedText(
        result.text,
        result.title,
        result.sourceUrl || trimmed,
        result.originalHtml
          ? {
              format: result.originalFormat || 'html',
              mimeType: 'text/html',
              content: result.originalHtml,
            }
          : result.originalFormat
          ? {
              format: result.originalFormat,
              mimeType: 'text/html',
            }
          : null,
      );
      if (!author.trim() && result.author) setAuthor(result.author);
      refreshEntitlements().catch(() => {});
    } catch (e: any) {
      setError(e?.message || 'Could not extract article text from that URL.');
    } finally {
      setIsFetchingUrl(false);
    }
  };

  // ── Process (build book) ─────────────────────────────────────────────────

  const handleProcess = async () => {
    if (!canProcess) return;
    
    // Check limit right before processing (e.g. for pasted text where upload didn't happen)
    if (!checkStorageLimit(!!pdfData, pdfData?.pageCount ?? 0)) return;

    if (Platform.OS !== 'web') {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    }
    setProcessing(true);
    setError('');

    try {
      const serverPdfBookId =
        pdfData && typeof pdfData.bookId === 'string' && pdfData.bookId.trim().length > 0
          ? pdfData.bookId.trim()
          : null;
      const bookId =
        serverPdfBookId ||
        Date.now().toString() + Math.random().toString(36).substring(2, 9);
      let book: Book;

      if (pdfData) {
        // Page-based PDF book
        const pages = pdfData.pages.map(p => ({
          pageNumber: p.pageNumber,
          imageUrl: p.imageUrl,
          width: p.width,
          height: p.height,
          text: p.text,
          lowConfidence: p.lowConfidence,
        }));
        const segments = buildPdfSegments(pages, 3);
        book = {
          id: bookId,
          title: title.trim(),
          author: author.trim(),
          content: content.trim().slice(0, 4000),
          segments,
          status: 'in_progress',
          createdAt: new Date().toISOString(),
          wordCount: contentWordCount,
          currentSegmentIndex: 0,
          coverColor: randomCoverColor(),
          sourceType: 'pdf',
          pages,
          ocrUsed: pdfData.ocrUsed ?? false,
          ...(pdfData.originalFileUrl ? { originalFileUrl: pdfData.originalFileUrl } : {}),
          ...(originalMeta?.fileName ? { originalFileName: originalMeta.fileName } : {}),
          originalMimeType: 'application/pdf',
          originalFormat: 'pdf',
        };
      } else {
        const paragraphs = splitIntoParagraphs(content.trim());
        if (paragraphs.length < 2 && !isStandaloneImage) {
          setError('Not enough content. Please add at least a few paragraphs.');
          setProcessing(false);
          return;
        }

        const rawSegments =
          paragraphs.length > 0
            ? groupIntoSegments(paragraphs, 5)
            : [[content.trim() || originalMeta?.fileName || title.trim()]];
        const rawOriginalSlices =
          originalMeta &&
          (originalMeta.format === 'markdown' || originalMeta.format === 'text') &&
          originalMeta.content
            ? buildRawTextSegments(originalMeta.content, rawSegments.length)
            : [];

        const segments: Segment[] = rawSegments.map((paragraphGroup, i) => ({
          index: i,
          paragraphs: paragraphGroup,
          ...(rawOriginalSlices[i] ? { rawContent: rawOriginalSlices[i] } : {}),
        }));

        book = {
          id: bookId,
          title: title.trim(),
          author: author.trim(),
          content: content.trim().slice(0, 4000),
          segments,
          status: 'in_progress',
          createdAt: new Date().toISOString(),
          wordCount: contentWordCount,
          currentSegmentIndex: 0,
          coverColor: randomCoverColor(),
          sourceType: 'text',
          ...(originalMeta?.format ? { originalFormat: originalMeta.format } : {}),
          ...(originalMeta?.fileName ? { originalFileName: originalMeta.fileName } : {}),
          ...(originalMeta?.mimeType ? { originalMimeType: originalMeta.mimeType } : {}),
          ...(originalMeta?.fileUrl ? { originalFileUrl: originalMeta.fileUrl } : {}),
          ...(originalMeta?.format === 'html' && originalMeta.content
            ? { originalContent: originalMeta.content }
            : {}),
        };
      }

      await addBook(book);
      // Book is now persisted — remove it from the orphan-cleanup watchlist and confirm server ownership.
      if (pdfData) {
        clearPendingPdfImport(pdfData.bookId).catch(() => {});
        if (serverPdfBookId) {
          confirmPdfSaved(serverPdfBookId).catch(() => {});
        }
      }
      if (Platform.OS !== 'web') {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      }
      router.replace(`/reader/${book.id}`);
    } catch (e) {
      setError('Something went wrong. Please try again.');
      setProcessing(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={{ flex: 1 }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <View style={[styles.container, { backgroundColor: colors.background }]}>
        <AmbientArtBackdrop
          source={resolveRoleBackdropArt(effectiveRole, culturalTheme)}
          opacity={resolveRoleBackdropOpacity(effectiveRole, isDark, 'utility')}
          height={400}
        />
        {/* Header */}
        <View style={[styles.header, { paddingTop: topPad }]}>
          <TouchableOpacity
            onPress={() => {
              // Abort an in-flight upload and clean up any rendered-but-unsaved
              // PDF pages before leaving.
              cancelImport();
              if (pdfData) discardPdfPages(pdfData.bookId);
              router.back();
            }}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            style={styles.headerCloseBtn}
          >
            <Feather name="x" size={24} color={colors.foreground} />
          </TouchableOpacity>
          <Text style={[styles.headerTitle, { color: colors.foreground }, dirStyle]}>{t('import.addBookTitle')}</Text>
          <TouchableOpacity
            testID="import-submit-btn"
            onPress={handleProcess}
            disabled={!canProcess || processing || extracting || isFetchingUrl}
            style={[
              styles.addBtn,
              { backgroundColor: canProcess && !extracting && !isFetchingUrl ? colors.primary : colors.muted },
            ]}
          >
            {processing ? (
              <ActivityIndicator color="#FFF" size="small" />
            ) : (
              <Text style={[styles.addBtnText, { color: canProcess && !extracting && !isFetchingUrl ? '#FFF' : colors.mutedForeground }]}>
                {t('import.addBtn')}
              </Text>
            )}
          </TouchableOpacity>
        </View>

        <ScrollView
          style={{ flex: 1, backgroundColor: 'transparent' }}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
        >
          <View style={{ gap: 6 }}>
            <EditorialRoleBar
              sectionLabel={
                effectiveRole === 'parent'
                  ? 'SHAREABLE FOLIO'
                  : effectiveRole === 'kid'
                    ? 'NEW QUEST BOOK'
                    : 'IMPORT FOLIO'
              }
              themePickerTestID="import-theme-picker-btn"
            />
            <Text style={{ fontSize: 12.5, fontFamily: 'Inter_400Regular', color: colors.mutedForeground, lineHeight: 17 }}>
              {effectiveRole === 'parent'
                ? 'Original PDF pages, illustrations, and layouts stay intact when shared with your kids.'
                : effectiveRole === 'kid'
                  ? 'Bring a book or story photo — every picture stays just like the original page!'
                  : 'PDFs, scans, and HTML documents preserve their original pages and embedded images.'}
            </Text>
          </View>

          {/* ── Browser Extension Handoff Banner ──────────────── */}
          {(isLoadingClip || extensionClipMeta) && (
            <View
              testID="extension-clip-banner"
              style={[
                styles.quotaBanner,
                {
                  backgroundColor: `${colors.primary}14`,
                  borderColor: `${colors.primary}55`,
                  borderRadius: colors.radius,
                },
              ]}
            >
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={[styles.quotaTitle, { color: colors.foreground }]}>
                  {isLoadingClip
                    ? 'Loading from Browser Extension…'
                    : extensionClipMeta?.kind === 'pdf'
                      ? 'PDF imported from Browser Extension'
                      : 'Imported from Browser Extension'}
                </Text>
                {extensionClipMeta && (
                  <Text style={[styles.quotaSub, { color: colors.mutedForeground }]}>
                    {extensionClipMeta.wordCount.toLocaleString()} words ready
                    {extensionClipMeta.kind === 'pdf' &&
                    extensionClipMeta.truncated &&
                    extensionClipMeta.pagesRead &&
                    extensionClipMeta.totalPages
                      ? ` · first ${extensionClipMeta.pagesRead} of ${extensionClipMeta.totalPages} pages`
                      : ''}
                    {' · tap Start Reading to open'}
                  </Text>
                )}
              </View>
              {isLoadingClip ? (
                <ActivityIndicator size="small" color={colors.primary} />
              ) : (
                <TouchableOpacity
                  onPress={handleProcess}
                  disabled={!canProcess || processing}
                  style={[
                    styles.quotaUpgradePill,
                    { backgroundColor: canProcess ? colors.primary : colors.muted },
                  ]}
                >
                  <Text style={[styles.quotaUpgradeText, { color: '#FFF' }]}>
                    {t('home.startReading')}
                  </Text>
                </TouchableOpacity>
              )}
            </View>
          )}

          {/* ── Plan Quota Banner ──────────────────────────────── */}
          <View
            testID="import-quota-banner"
            style={[
              styles.quotaBanner,
              {
                backgroundColor: `${colors.card}EC`,
                borderColor: isPro ? `${colors.honeyDeep}66` : colors.border,
                borderRadius: colors.radius,
              },
            ]}
          >
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={[styles.quotaTitle, { color: colors.foreground }, dirStyle]}>
                {isPro ? t('import.proLibrary') : t('import.freePlanLimits')}
              </Text>
              <Text style={[styles.quotaSub, { color: colors.mutedForeground }]}>
                {maxBooksLimit === null
                  ? `${currentBooks} books · up to ${maxPdfPagesLimit} PDF pages/book`
                  : `${currentBooks}/${maxBooksLimit} books · up to ${maxPdfPagesLimit} PDF pages · ${extractQuota.used}/${extractQuota.limit} URL/OCR today`}
              </Text>
            </View>
            {!isPro && (
              <TouchableOpacity
                onPress={() => openUpgradeModal({ feature: 'maxBooks', limit: maxBooksLimit ?? 3, used: currentBooks })}
                style={[styles.quotaUpgradePill, { backgroundColor: `${colors.honey}33` }]}
              >
                <Text style={[styles.quotaUpgradeText, { color: colors.honeyDeep }]}>{t('common.upgrade')}</Text>
              </TouchableOpacity>
            )}
          </View>

          {/* ── Import Mode Switcher ────────────────────────────── */}
          <View style={[styles.modeTabs, { backgroundColor: colors.muted, borderColor: colors.border }]}>
            {([
              { key: 'file', label: t('import.tabFile'), icon: 'upload', testID: 'import-tab-file' },
              { key: 'url', label: t('import.tabUrl'), icon: 'link', testID: 'import-tab-url' },
              { key: 'paste', label: t('import.tabPaste'), icon: 'edit-3', testID: 'import-tab-paste' },
            ] as const).map((tab) => {
              const active = importMode === tab.key;
              return (
                <TouchableOpacity
                  key={tab.key}
                  testID={tab.testID}
                  onPress={() => setImportMode(tab.key)}
                  style={[
                    styles.modeTabBtn,
                    active && { backgroundColor: colors.card },
                  ]}
                  activeOpacity={0.85}
                >
                  <Feather name={tab.icon} size={13} color={active ? colors.primary : colors.mutedForeground} />
                  <Text
                    style={[
                      styles.modeTabText,
                      { color: active ? colors.foreground : colors.mutedForeground },
                    ]}
                  >
                    {tab.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          {/* ── URL Import Panel ─────────────────────────────────── */}
          {importMode === 'url' && !pdfData && (
            <View style={styles.sectionBlock}>
              <Text style={[styles.sectionLabel, { color: colors.foreground }, dirStyle]}>
                {t('import.importFromWeb')}
              </Text>
              <View style={styles.urlRow}>
                <TextInput
                  testID="import-url-input"
                  style={[
                    styles.input,
                    { flex: 1, backgroundColor: colors.card, borderColor: colors.border, color: colors.foreground },
                  ]}
                  placeholder="https://example.com/essay"
                  placeholderTextColor={colors.mutedForeground}
                  value={urlInput}
                  onChangeText={setUrlInput}
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="url"
                />
                <TouchableOpacity
                  testID="import-url-submit"
                  onPress={handleFetchUrl}
                  disabled={isFetchingUrl || !urlInput.trim()}
                  style={[
                    styles.urlFetchBtn,
                    { backgroundColor: urlInput.trim() && !isFetchingUrl ? colors.primary : colors.muted },
                  ]}
                >
                  {isFetchingUrl ? (
                    <ActivityIndicator size="small" color="#FFF" />
                  ) : (
                    <Text style={styles.urlFetchBtnText}>{t('import.fetchBtn')}</Text>
                  )}
                </TouchableOpacity>
              </View>
            </View>
          )}

          {/* ── File upload zone ─────────────────────────────── */}
          {importMode === 'file' && (
          <View style={styles.sectionBlock}>
            <Text style={[styles.sectionLabel, { color: colors.foreground }, dirStyle]}>
              {t('import.importFromFile')}
            </Text>

            {Platform.OS === 'web' ? (
              <WebDropZone
                onFile={handleWebFile}
                isDragging={isDragging}
                setIsDragging={setIsDragging}
                isExtracting={extracting}
                extractingLabel={statusMsg || t('import.extractingText')}
                colors={colors}
              />
            ) : (
              <MobileMediaButtons
                onFilePicked={handleMobileFile}
                isExtracting={extracting}
                extractingLabel={statusMsg || t('import.extractingText')}
                colors={colors}
              />
            )}

            {/* Render/upload progress */}
            {extracting && statusMsg.length > 0 && (
              <Animated.View entering={FadeInUp.springify()} layout={Layout.springify()} style={[styles.statusRow, { backgroundColor: `${colors.primary}12` }]}>
                <View style={styles.statusContent}>
                  <ActivityIndicator color={colors.primary} size="small" />
                  <Text style={[styles.statusText, { color: colors.foreground }]} numberOfLines={2}>
                    {statusMsg}
                  </Text>
                  <TouchableOpacity onPress={cancelImport} testID="cancel-import">
                    <Text style={[styles.cancelImportText, { color: colors.primary }]}>{t('common.cancel')}</Text>
                  </TouchableOpacity>
                </View>
                {uploadProgress !== null && (
                  <View style={[styles.progressTrack, { backgroundColor: colors.muted }]}>
                    <View
                      style={[
                        styles.progressFill,
                        { backgroundColor: colors.primary, width: `${uploadProgress * 100}%` as any },
                      ]}
                    />
                  </View>
                )}
              </Animated.View>
            )}

            {/* Extracted file badge */}
            {sourceFile && !extracting && (
              <>
                <FileBadge
                  filename={sourceFile.name}
                  charCount={sourceFile.chars}
                  isPdf={!!pdfData}
                  isImage={originalMeta?.format === 'image'}
                  pageCount={pdfData?.pageCount}
                  onClear={() => {
                    // Clean up rendered page images that were never saved as a book
                    if (pdfData) {
                      discardPdfPages(pdfData.bookId);
                    }
                    setSourceFile(null);
                    setOriginalMeta(null);
                    setContent('');
                    setPdfData(null);
                    setPdfQualityWarning(null);
                  }}
                  colors={colors}
                />
                {originalMeta?.format === 'image' && originalMeta.ocrSkipped && (
                  <View
                    style={[
                      styles.previewBox,
                      { backgroundColor: `${colors.honey}22`, borderColor: `${colors.honeyDeep}44` },
                    ]}
                  >
                    <Feather name="info" size={14} color={colors.honeyDeep} />
                    <Text style={[styles.previewText, { color: colors.foreground, flex: 1 }, dirStyle]}>
                      {t('import.imageSavedNoOcr')}
                    </Text>
                  </View>
                )}
              </>
            )}
          </View>
          )}

          {/* ── Divider (hidden once a PDF is loaded — no point pasting text then) */}
          {!pdfData && importMode === 'file' && (
            <View style={styles.dividerRow}>
              <View style={[styles.dividerLine, { backgroundColor: colors.border }]} />
              <Text style={[styles.dividerText, { color: colors.mutedForeground }]}>{t('import.orPasteBelow')}</Text>
              <View style={[styles.dividerLine, { backgroundColor: colors.border }]} />
            </View>
          )}

          {/* ── Language ───────────────────────────────────── */}
          {!pdfData && (
            <View style={styles.field}>
              <Text style={[styles.fieldLabel, { color: colors.foreground }, dirStyle]}>{t('import.documentLanguage')}</Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4 }}>
                {['English', 'Arabic', 'Chinese', 'Italian', 'Spanish', 'French', 'German', 'Portuguese', 'Japanese', 'Russian'].map((lang) => (
                  <TouchableOpacity
                    key={lang}
                    onPress={() => {
                      setLanguageTouched(true);
                      setLanguage(lang);
                    }}
                    style={{
                      paddingHorizontal: 14,
                      paddingVertical: 7,
                      borderRadius: 16,
                      backgroundColor: language === lang ? colors.primary : colors.card,
                      borderColor: language === lang ? colors.primary : colors.border,
                      borderWidth: 1,
                    }}
                  >
                    <Text style={{ color: language === lang ? '#FFF' : colors.foreground, fontSize: 13.5, fontFamily: 'Inter_500Medium' }}>
                      {t(`import.langName.${lang}` as any)}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>
          )}

          {/* ── Title ──────────────────────────────────────── */}
          <Animated.View entering={FadeInDown.delay(100).springify()} layout={Layout.springify()} style={styles.field}>
            <Text style={[styles.fieldLabel, { color: colors.foreground }, dirStyle]}>{t('import.titleRequired')}</Text>
            <TextInput
              testID="import-title-input"
              style={[styles.input, { backgroundColor: colors.card, borderColor: colors.border, color: colors.foreground }]}
              placeholder={t('import.titlePlaceholder')}
              placeholderTextColor={colors.mutedForeground}
              value={title}
              onChangeText={setTitle}
              returnKeyType="next"
            />
          </Animated.View>

          {/* ── Author ─────────────────────────────────────── */}
          <Animated.View entering={FadeInDown.delay(150).springify()} layout={Layout.springify()} style={styles.field}>
            <Text style={[styles.fieldLabel, { color: colors.foreground }, dirStyle]}>{t('import.authorOptional')}</Text>
            <TextInput
              testID="import-author-input"
              style={[styles.input, { backgroundColor: colors.card, borderColor: colors.border, color: colors.foreground }]}
              placeholder={t('import.authorPlaceholder')}
              placeholderTextColor={colors.mutedForeground}
              value={author}
              onChangeText={setAuthor}
              returnKeyType="next"
            />
          </Animated.View>

          {/* ── Content (hidden for PDF — the pages carry the content) ── */}
          {!pdfData && (
            <Animated.View entering={FadeInDown.delay(200).springify()} layout={Layout.springify()} style={styles.field}>
              <View style={styles.contentHeader}>
                <Text style={[styles.fieldLabel, { color: colors.foreground }, dirStyle]}>{t('import.contentRequired')}</Text>
                {content.length > 0 && (
                  <Text style={[styles.wordCount, { color: colors.mutedForeground }]}>
                    {t('import.wordsApprox', { count: contentWordCount.toLocaleString() })}
                  </Text>
                )}
              </View>
              {isLargeExtractedText ? (
                <View style={[styles.pdfSummary, { backgroundColor: colors.card, borderColor: `${colors.primary}30` }]}>
                  <View style={[styles.pdfSummaryIcon, { backgroundColor: `${colors.primary}15` }]}>
                    <Feather name="book-open" size={20} color={colors.primary} />
                  </View>
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={[styles.pdfSummaryTitle, { color: colors.foreground }]}>
                      {t('import.fullTextReady')}
                    </Text>
                    <Text style={[styles.pdfSummaryMeta, { color: colors.mutedForeground }]}>
                      {t('import.wordsApprox', { count: contentWordCount.toLocaleString() })} · {t('home.sectionsCount', { count: estimatedSegmentCount })}
                    </Text>
                  </View>
                </View>
              ) : (
                <TextInput
                  testID="import-content-input"
                  style={[
                    styles.contentInput,
                    { backgroundColor: colors.card, borderColor: sourceFile ? `${colors.primary}50` : colors.border, color: colors.foreground },
                  ]}
                  placeholder={t('import.contentPlaceholder')}
                  placeholderTextColor={colors.mutedForeground}
                  value={content}
                  onChangeText={v => {
                    setContent(v);
                    if (sourceFile) setSourceFile(null); // manual edit breaks file link
                  }}
                  multiline
                  textAlignVertical="top"
                />
              )}
            </Animated.View>
          )}

          {/* ── PDF summary (shown instead of content textarea) ── */}
          {pdfData && (
            <>
              <View style={[styles.pdfSummary, { backgroundColor: colors.card, borderColor: `${colors.primary}30` }]}>
                <View style={[styles.pdfSummaryIcon, { backgroundColor: `${colors.primary}15` }]}>
                  <Feather name="file-text" size={20} color={colors.primary} />
                </View>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={[styles.pdfSummaryTitle, { color: colors.foreground }]}>
                    {t('import.pdfReady')}
                  </Text>
                  <Text style={[styles.pdfSummaryMeta, { color: colors.mutedForeground }]}>
                    {pdfData.pageCount} · {t('home.sectionsCount', { count: Math.ceil(pdfData.pageCount / 3) })} · {t('import.wordsApprox', { count: contentWordCount.toLocaleString() })}
                  </Text>
                </View>
              </View>
              {pdfQualityWarning && (
                <View
                  style={[
                    styles.pdfQualityWarning,
                    { backgroundColor: `${colors.accent}12`, borderColor: `${colors.accent}40` },
                  ]}
                >
                  <Feather name="alert-triangle" size={17} color={colors.accent} />
                  <View style={styles.pdfQualityWarningContent}>
                    <Text style={[styles.pdfQualityWarningTitle, { color: colors.foreground }]}>
                      {t('import.quizMayBeLimited')}
                    </Text>
                    <Text style={[styles.pdfQualityWarningText, { color: colors.foreground }]}>
                      {pdfQualityWarning.lowConfidencePageCount} of {pdfQualityWarning.pageCount} {pdfQualityWarning.pageCount === 1 ? 'page' : 'pages'} may be too blurry to read reliably. You can still add this book, but quizzes may be limited for those sections.
                    </Text>
                  </View>
                </View>
              )}
            </>
          )}

          {/* ── Error ──────────────────────────────────────── */}
          {error.length > 0 && (
            <View style={[styles.errorBox, { backgroundColor: `${colors.destructive}12`, borderColor: `${colors.destructive}30` }]}>
              <Feather name="alert-circle" size={15} color={colors.destructive} />
              <Text style={[styles.errorText, { color: colors.destructive }]}>{error}</Text>
            </View>
          )}

          {/* ── Segment preview (text-only books) ────────────────────── */}
          {!pdfData && !isLargeExtractedText && estimatedSegmentCount > 0 && (
            <View style={[styles.previewBox, { backgroundColor: colors.card, borderColor: colors.border }]}>
              <Feather name="layers" size={14} color={colors.mutedForeground} />
              <Text style={[styles.previewText, { color: colors.mutedForeground }]}>
                ~{estimatedSegmentCount} reading sections will be created
              </Text>
            </View>
          )}
        </ScrollView>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingBottom: 16,
  },
  headerCloseBtn: { minWidth: 64, alignItems: 'flex-start', justifyContent: 'center' },
  headerTitle: { fontSize: 17, fontFamily: 'Inter_600SemiBold', textAlign: 'center' },
  addBtn: { paddingHorizontal: 18, paddingVertical: 8, borderRadius: 10, minWidth: 64, alignItems: 'center' },
  addBtnText: { fontSize: 15, fontFamily: 'Inter_600SemiBold' },
  scrollContent: { width: '100%', maxWidth: 860, alignSelf: 'center', paddingHorizontal: 20, paddingBottom: 60, gap: 18 },
  quotaBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
  quotaTitle: { fontSize: 13, fontFamily: 'Inter_700Bold' },
  quotaSub: { fontSize: 12, fontFamily: 'Inter_400Regular' },
  quotaUpgradePill: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 10 },
  quotaUpgradeText: { fontSize: 12, fontFamily: 'Inter_700Bold' },
  modeTabs: {
    flexDirection: 'row',
    borderRadius: 14,
    borderWidth: 1,
    padding: 4,
    gap: 4,
  },
  modeTabBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 9,
    borderRadius: 10,
  },
  modeTabText: { fontSize: 12.5, fontFamily: 'Inter_600SemiBold' },
  urlRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  urlFetchBtn: {
    paddingHorizontal: 18,
    paddingVertical: 12,
    borderRadius: 12,
    minWidth: 78,
    alignItems: 'center',
    justifyContent: 'center',
  },
  urlFetchBtnText: { color: '#FFF', fontSize: 14, fontFamily: 'Inter_600SemiBold' },

  // File upload section
  sectionBlock: { gap: 10 },
  sectionLabel: { fontSize: 14, fontFamily: 'Inter_600SemiBold' },

  // Mobile picker
  mobilePickerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 16,
    borderWidth: 1,
    padding: 16,
    gap: 14,
  },
  mobilePickerIcon: { width: 44, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  mobilePickerLabel: { flex: 1 },
  mobilePickerText: { fontSize: 15, fontFamily: 'Inter_600SemiBold' },
  mobilePickerSub: { fontSize: 13, fontFamily: 'Inter_400Regular', marginTop: 2 },

  // File badge
  fileBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 10,
    marginTop: 4,
  },
  fileBadgeInfo: { flex: 1 },
  fileBadgeName: { fontSize: 14, fontFamily: 'Inter_600SemiBold' },
  fileBadgeMeta: { fontSize: 12, fontFamily: 'Inter_400Regular', marginTop: 2 },
  statusRow: {
    gap: 10,
    borderRadius: 12,
    padding: 14,
    marginTop: 12,
  },
  statusContent: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  statusText: { fontSize: 14, fontFamily: 'Inter_500Medium' },
  cancelImportText: { fontSize: 13, fontFamily: 'Inter_600SemiBold' },
  progressTrack: { height: 4, borderRadius: 2, overflow: 'hidden' },
  progressFill: { height: 4, borderRadius: 2 },

  // Divider
  dividerRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  dividerLine: { flex: 1, height: 1 },
  dividerText: { fontSize: 13, fontFamily: 'Inter_400Regular' },

  // Fields
  field: { gap: 8 },
  fieldLabel: { fontSize: 14, fontFamily: 'Inter_500Medium' },
  input: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 15,
    fontFamily: 'Inter_400Regular',
  },
  contentHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  wordCount: { fontSize: 12, fontFamily: 'Inter_400Regular' },
  contentInput: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 14,
    fontSize: 15,
    fontFamily: 'Inter_400Regular',
    minHeight: 180,
    lineHeight: 22,
  },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    borderRadius: 10,
    borderWidth: 1,
    padding: 12,
    gap: 8,
  },
  errorText: { flex: 1, fontSize: 13, fontFamily: 'Inter_400Regular' },
  previewBox: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 10,
    borderWidth: 1,
    padding: 10,
    gap: 8,
  },
  previewText: { fontSize: 13, fontFamily: 'Inter_400Regular' },

  // PDF summary card (replaces content textarea for PDF imports)
  pdfSummary: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 14,
    borderWidth: 1,
    padding: 14,
    gap: 12,
  },
  pdfSummaryIcon: {
    width: 44,
    height: 44,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pdfSummaryTitle: {
    fontSize: 15,
    fontFamily: 'Inter_600SemiBold',
  },
  pdfSummaryMeta: {
    fontSize: 13,
    fontFamily: 'Inter_400Regular',
  },
  pdfQualityWarning: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 13,
    paddingVertical: 12,
  },
  pdfQualityWarningContent: { flex: 1, gap: 3 },
  pdfQualityWarningTitle: {
    fontSize: 14,
    fontFamily: 'Inter_600SemiBold',
  },
  pdfQualityWarningText: {
    fontSize: 13,
    fontFamily: 'Inter_400Regular',
    lineHeight: 18,
  },
});
