import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Linking,
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Image } from 'expo-image';
import { Feather } from '@expo/vector-icons';
import * as WebBrowser from 'expo-web-browser';
import Reanimated, { FadeInUp, Layout } from 'react-native-reanimated';
import { useColors } from '@/hooks/useColors';
import { useLanguage } from '@/context/LanguageContext';
import { getBaseUrl, resolveStorageUrl } from '@/utils/api';
import type { PdfPage } from '@/types';

const DEFAULT_ASPECT = 0.7727; // Letter/A4 portrait fallback
const ZOOM_STEPS = [0.75, 1.0, 1.25, 1.5, 1.75, 2.0] as const;

// ─── Browser-only PDF.js runtime loader (100% local, zero CDN, zero Metro bundling) ─

interface LoadedPdfJsRuntime {
  pdfjsLib: any;
  cMapUrl: string;
  standardFontDataUrl: string;
}

const MAX_PDF_DOC_CACHE = 3;

interface PdfDocCacheEntry {
  promise: Promise<any>;
  doc?: any;
}

let pdfJsRuntimePromise: Promise<LoadedPdfJsRuntime> | null = null;
const pdfDocCache = new Map<string, PdfDocCacheEntry>();

function destroyPdfDocEntry(entry: PdfDocCacheEntry): void {
  if (entry.doc && typeof entry.doc.destroy === 'function') {
    Promise.resolve(entry.doc.destroy()).catch(() => {});
    return;
  }
  entry.promise
    .then((doc) => {
      if (doc && typeof doc.destroy === 'function') {
        return doc.destroy();
      }
    })
    .catch(() => {});
}

function getCachedPdfEntry(pdfUrl: string): PdfDocCacheEntry | undefined {
  const existing = pdfDocCache.get(pdfUrl);
  if (!existing) return undefined;
  // Move to most-recently-used position
  pdfDocCache.delete(pdfUrl);
  pdfDocCache.set(pdfUrl, existing);
  return existing;
}

function setCachedPdfEntry(pdfUrl: string, entry: PdfDocCacheEntry): void {
  if (pdfDocCache.has(pdfUrl)) {
    pdfDocCache.delete(pdfUrl);
  }
  while (pdfDocCache.size >= MAX_PDF_DOC_CACHE) {
    const oldestKey = pdfDocCache.keys().next().value;
    if (oldestKey === undefined) break;
    const evicted = pdfDocCache.get(oldestKey);
    pdfDocCache.delete(oldestKey);
    if (evicted) destroyPdfDocEntry(evicted);
  }
  pdfDocCache.set(pdfUrl, entry);
}

async function loadPdfJsRuntime(): Promise<LoadedPdfJsRuntime> {
  if (pdfJsRuntimePromise) return pdfJsRuntimePromise;

  pdfJsRuntimePromise = (async () => {
    const baseUrl = getBaseUrl();
    const libUrl = `${baseUrl}/api/pdf/pdfjs/pdf.min.mjs`;
    const workerFetchUrl = `${baseUrl}/api/pdf/pdfjs/pdf.worker.min.mjs`;

    // Native dynamic ESM import avoids Metro/webpack static resolution on mobile bundles
    const dynamicImport = new Function('u', 'return import(u)') as (url: string) => Promise<any>;
    const pdfjsLib = await dynamicImport(libUrl);

    // Fetch worker script via CORS and instantiate a same-origin Blob URL so browsers
    // allow Web Worker execution even when web (:8081) and api (:3000) differ in port.
    try {
      const workerResp = await fetch(workerFetchUrl);
      if (workerResp.ok) {
        const workerCode = await workerResp.text();
        const blobUrl = URL.createObjectURL(
          new Blob([workerCode], { type: 'text/javascript' }),
        );
        pdfjsLib.GlobalWorkerOptions.workerSrc = blobUrl;
      } else {
        pdfjsLib.GlobalWorkerOptions.workerSrc = workerFetchUrl;
      }
    } catch {
      pdfjsLib.GlobalWorkerOptions.workerSrc = workerFetchUrl;
    }

    return {
      pdfjsLib,
      cMapUrl: `${baseUrl}/api/pdf/pdfjs/cmaps/`,
      standardFontDataUrl: `${baseUrl}/api/pdf/pdfjs/standard_fonts/`,
    };
  })().catch((err) => {
    pdfJsRuntimePromise = null;
    throw err;
  });

  return pdfJsRuntimePromise;
}

async function loadPdfDocument(pdfUrl: string): Promise<{ pdfjsLib: any; doc: any }> {
  const runtime = await loadPdfJsRuntime();
  let entry = getCachedPdfEntry(pdfUrl);
  if (!entry) {
    const loadingTask = runtime.pdfjsLib.getDocument({
      url: pdfUrl,
      cMapUrl: runtime.cMapUrl,
      cMapPacked: true,
      standardFontDataUrl: runtime.standardFontDataUrl,
    });
    const nextEntry: PdfDocCacheEntry = {
      promise: undefined as unknown as Promise<any>,
    };
    nextEntry.promise = loadingTask.promise
      .then((loadedDoc: any) => {
        nextEntry.doc = loadedDoc;
        // If this entry was already evicted while loading, release it immediately.
        if (pdfDocCache.get(pdfUrl) !== nextEntry) {
          if (loadedDoc && typeof loadedDoc.destroy === 'function') {
            Promise.resolve(loadedDoc.destroy()).catch(() => {});
          }
        }
        return loadedDoc;
      })
      .catch((err: unknown) => {
        if (pdfDocCache.get(pdfUrl) === nextEntry) {
          pdfDocCache.delete(pdfUrl);
        }
        throw err;
      });
    setCachedPdfEntry(pdfUrl, nextEntry);
    entry = nextEntry;
  }
  const doc = await entry.promise;
  return { pdfjsLib: runtime.pdfjsLib, doc };
}

// ─── Web Vector Canvas Page (exact original PDF visual + selectable text layer) ─

function WebPdfCanvasPage({
  pdfDoc,
  pdfjsLib,
  page,
  totalPages,
  targetWidth,
  zoom,
}: {
  pdfDoc: any;
  pdfjsLib: any;
  page: PdfPage;
  totalPages: number;
  targetWidth: number;
  zoom: number;
}) {
  const colors = useColors();
  const { t } = useLanguage();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const textLayerRef = useRef<HTMLDivElement | null>(null);
  const [isNearViewport, setIsNearViewport] = useState(
    () => typeof IntersectionObserver === 'undefined',
  );
  const [rendering, setRendering] = useState(true);
  const [renderError, setRenderError] = useState<string | null>(null);
  const [renderedSize, setRenderedSize] = useState<{ width: number; height: number }>(() => {
    const aspect = page.width && page.height ? page.width / page.height : DEFAULT_ASPECT;
    const w = Math.round(targetWidth * zoom);
    return { width: w, height: Math.round(w / aspect) };
  });

  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') {
      setIsNearViewport(true);
      return;
    }
    const el = containerRef.current;
    if (!el) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setIsNearViewport(true);
        }
      },
      { rootMargin: '320px', threshold: 0 },
    );

    observer.observe(el);
    return () => {
      observer.disconnect();
    };
  }, [page.pageNumber]);

  useEffect(() => {
    if (!isNearViewport) return;

    let cancelled = false;
    let renderTask: any = null;
    let textLayerInstance: any = null;

    const renderPage = async () => {
      try {
        setRendering(true);
        setRenderError(null);
        const pdfPage = await pdfDoc.getPage(page.pageNumber);
        if (cancelled) return;

        const baseViewport = pdfPage.getViewport({ scale: 1.0 });
        const fitScale = targetWidth / Math.max(1, baseViewport.width);
        const cssScale = Math.max(0.35, fitScale * zoom);
        const viewport = pdfPage.getViewport({ scale: cssScale });
        const dpr = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2) : 1;

        const cssW = Math.round(viewport.width);
        const cssH = Math.round(viewport.height);
        setRenderedSize({ width: cssW, height: cssH });

        const canvas = canvasRef.current;
        if (!canvas || cancelled) return;

        canvas.width = Math.max(1, Math.floor(viewport.width * dpr));
        canvas.height = Math.max(1, Math.floor(viewport.height * dpr));
        canvas.style.width = `${cssW}px`;
        canvas.style.height = `${cssH}px`;

        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, cssW, cssH);

        renderTask = pdfPage.render({
          canvasContext: ctx,
          viewport,
        });
        await renderTask.promise;
        if (cancelled) return;

        // Render aligned transparent selectable text layer over canvas so users can
        // select/copy passages directly from the original PDF page without altering visuals.
        const textLayerEl = textLayerRef.current;
        if (textLayerEl && typeof pdfjsLib?.TextLayer === 'function') {
          textLayerEl.innerHTML = '';
          textLayerEl.style.setProperty('--scale-factor', String(cssScale));
          try {
            const textContent = await pdfPage.getTextContent();
            if (cancelled) return;
            textLayerInstance = new pdfjsLib.TextLayer({
              textContentSource: textContent,
              container: textLayerEl,
              viewport,
            });
            await textLayerInstance.render();
            // Ensure selectable text stays completely invisible over the crisp canvas glyphs
            const spans = textLayerEl.querySelectorAll('span');
            spans.forEach((span) => {
              span.style.color = 'transparent';
              span.style.position = 'absolute';
              span.style.whiteSpace = 'pre';
              span.style.transformOrigin = '0% 0%';
              span.style.cursor = 'text';
            });
          } catch {
            // Non-fatal: canvas rendering itself already succeeded
          }
        }

        if (!cancelled) {
          setRendering(false);
        }
      } catch (err: any) {
        if (cancelled || err?.name === 'RenderingCancelledException') return;
        setRenderError(err?.message || 'Unable to render PDF page.');
        setRendering(false);
      }
    };

    renderPage();

    return () => {
      cancelled = true;
      try {
        renderTask?.cancel?.();
      } catch {
        // ignore cancel error
      }
      try {
        textLayerInstance?.cancel?.();
      } catch {
        // ignore cancel error
      }
    };
  }, [isNearViewport, pdfDoc, pdfjsLib, page.pageNumber, targetWidth, zoom]);

  return (
    <View
      testID={`pdf-original-page-${page.pageNumber}`}
      style={styles.pageSheetContainer}
    >
      <View
        style={[
          styles.pageSheetFrame,
          {
            width: renderedSize.width,
            minHeight: renderedSize.height,
            borderColor: colors.border,
          },
        ]}
      >
        {/* @ts-ignore — native DOM container on React Native Web */}
        <div
          ref={containerRef}
          style={{
            position: 'relative',
            width: renderedSize.width,
            height: renderedSize.height,
            backgroundColor: '#FFFFFF',
            overflow: 'hidden',
            borderRadius: 4,
          }}
        >
          {/* @ts-ignore */}
          <canvas
            ref={canvasRef}
            style={{
              display: 'block',
              width: renderedSize.width,
              height: renderedSize.height,
            }}
          />
          {/* @ts-ignore — aligned transparent text overlay for native copy/select */}
          <div
            ref={textLayerRef}
            style={{
              position: 'absolute',
              inset: 0,
              overflow: 'hidden',
              lineHeight: 1,
              userSelect: 'text',
              WebkitUserSelect: 'text',
            }}
          />
        </div>

        {rendering && !renderError && (
          <View style={styles.pageLoadingOverlay} pointerEvents="none">
            <ActivityIndicator size="small" color={colors.primary} />
          </View>
        )}

        {renderError && (
          <View style={styles.pageErrorOverlay}>
            <Feather name="alert-circle" size={20} color={colors.destructive} />
            <Text style={[styles.pageErrorText, { color: colors.destructive }]}>
              Could not render page {page.pageNumber}
            </Text>
          </View>
        )}

        {page.lowConfidence && (
          <View
            style={[
              styles.lowConfidenceBadge,
              { backgroundColor: `${colors.honey}35`, borderColor: colors.honeyDeep },
            ]}
            pointerEvents="none"
            accessibilityRole="alert"
          >
            <Feather name="alert-triangle" size={12} color={colors.honeyDeep} />
            <Text style={[styles.lowConfidenceBadgeText, { color: colors.honeyDeep }]}>
              {t('reader.blurryScan')}
            </Text>
          </View>
        )}
      </View>

      <Text style={[styles.pageFolio, { color: colors.mutedForeground }]}>
        {t('home.pageOf', { current: page.pageNumber, total: totalPages })}
      </Text>
    </View>
  );
}

// ─── Unified Original PDF Page Viewer (Web vector PDF.js + Mobile/Image fallback) ─

export interface PdfOriginalPageViewerProps {
  originalFileUrl?: string;
  originalFileName?: string;
  sectionPages: PdfPage[];
  totalPages: number;
  containerWidth: number;
  failedPages: Set<number>;
  onImageError: (pageNumber: number, error: unknown) => void;
  onPressZoomImage?: (payload: { uri: string; aspect: number }) => void;
  onSwitchToStudyView?: () => void;
}

export function PdfOriginalPageViewer({
  originalFileUrl,
  originalFileName,
  sectionPages,
  totalPages,
  containerWidth,
  failedPages,
  onImageError,
  onPressZoomImage,
  onSwitchToStudyView,
}: PdfOriginalPageViewerProps) {
  const colors = useColors();
  const { t } = useLanguage();
  const [zoomIdx, setZoomIdx] = useState(1); // 1.0 (100% Fit Width)
  const [pdfState, setPdfState] = useState<{
    loading: boolean;
    doc: any | null;
    pdfjsLib: any | null;
    error: string | null;
  }>({ loading: false, doc: null, pdfjsLib: null, error: null });

  const resolvedPdfUrl = useMemo(
    () => (originalFileUrl ? resolveStorageUrl(originalFileUrl) : ''),
    [originalFileUrl],
  );
  const hasPageImages = useMemo(
    () => sectionPages.some((p) => Boolean(p.imageUrl && p.imageUrl.trim().length > 0)),
    [sectionPages],
  );

  const shouldUseWebPdfJs = Platform.OS === 'web' && Boolean(resolvedPdfUrl);

  useEffect(() => {
    if (!shouldUseWebPdfJs || !resolvedPdfUrl) {
      setPdfState({ loading: false, doc: null, pdfjsLib: null, error: null });
      return;
    }

    let cancelled = false;
    setPdfState((prev) => ({ ...prev, loading: true, error: null }));

    loadPdfDocument(resolvedPdfUrl)
      .then(({ doc, pdfjsLib }) => {
        if (!cancelled) {
          setPdfState({ loading: false, doc, pdfjsLib, error: null });
        }
      })
      .catch((err: any) => {
        if (!cancelled) {
          console.warn('PDF.js original viewer load failed:', err);
          setPdfState({
            loading: false,
            doc: null,
            pdfjsLib: null,
            error: err?.message || 'Could not load original PDF file.',
          });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [shouldUseWebPdfJs, resolvedPdfUrl]);

  const zoom = ZOOM_STEPS[zoomIdx];
  const basePageWidth = Math.max(260, Math.min(containerWidth - 24, 780));
  const pageRangeText =
    sectionPages.length > 0
      ? sectionPages.length === 1
        ? `Page ${sectionPages[0].pageNumber} of ${totalPages}`
        : `Pages ${sectionPages[0].pageNumber}–${sectionPages[sectionPages.length - 1].pageNumber} of ${totalPages}`
      : '';

  // 1. Web vector original PDF rendering (exact visual fidelity)
  if (shouldUseWebPdfJs && !pdfState.error) {
    return (
      <View style={styles.viewerRoot} testID="pdf-original-viewer">
        {/* Clean Original File & Zoom Bar */}
        <View
          style={[
            styles.originalToolbar,
            { backgroundColor: colors.card, borderColor: colors.border },
          ]}
        >
          <View style={styles.fileMetaLeft}>
            <Feather name="file-text" size={14} color={colors.primary} />
            <Text style={[styles.fileNameText, { color: colors.foreground }]} numberOfLines={1}>
              {originalFileName || 'Original PDF'}
            </Text>
            {pageRangeText ? (
              <Text style={[styles.pageRangeChip, { color: colors.mutedForeground }]}>
                · {pageRangeText}
              </Text>
            ) : null}
          </View>

          <View style={styles.zoomBar}>
            <TouchableOpacity
              testID="pdf-inline-zoom-out"
              onPress={() => setZoomIdx((i) => Math.max(0, i - 1))}
              disabled={zoomIdx === 0}
              accessibilityLabel="Zoom out"
              style={[
                styles.zoomBtn,
                {
                  backgroundColor: colors.muted,
                  opacity: zoomIdx === 0 ? 0.45 : 1,
                },
              ]}
            >
              <Feather name="minus" size={13} color={colors.foreground} />
            </TouchableOpacity>
            <TouchableOpacity
              testID="pdf-inline-zoom-reset"
              onPress={() => setZoomIdx(1)}
              accessibilityLabel="Reset zoom to fit width"
              style={[styles.zoomReadout, { borderColor: colors.border }]}
            >
              <Text style={[styles.zoomReadoutText, { color: colors.foreground }]}>
                {Math.round(zoom * 100)}%
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              testID="pdf-inline-zoom-in"
              onPress={() => setZoomIdx((i) => Math.min(ZOOM_STEPS.length - 1, i + 1))}
              disabled={zoomIdx === ZOOM_STEPS.length - 1}
              accessibilityLabel="Zoom in"
              style={[
                styles.zoomBtn,
                {
                  backgroundColor: colors.muted,
                  opacity: zoomIdx === ZOOM_STEPS.length - 1 ? 0.45 : 1,
                },
              ]}
            >
              <Feather name="plus" size={13} color={colors.foreground} />
            </TouchableOpacity>
          </View>
        </View>

        {pdfState.loading || !pdfState.doc ? (
          <View
            style={[
              styles.loadingCard,
              { backgroundColor: colors.card, borderColor: colors.border },
            ]}
          >
            <ActivityIndicator size="large" color={colors.primary} />
            <Text style={[styles.loadingTitle, { color: colors.foreground }]}>
              {t('reader.renderingPdf')}
            </Text>
            <Text style={[styles.loadingSub, { color: colors.mutedForeground }]}>
              {t('reader.preservingLayout')}
            </Text>
          </View>
        ) : (
          // @ts-ignore — allows horizontal panning when zoomed beyond viewport width on web
          <div
            style={{
              width: '100%',
              overflowX: zoom > 1 ? 'auto' : 'visible',
              display: 'flex',
              flexDirection: 'column',
              alignItems: zoom > 1 ? 'flex-start' : 'center',
              gap: 20,
              paddingBottom: 8,
            }}
          >
            {sectionPages.map((page) => (
              <WebPdfCanvasPage
                key={page.pageNumber}
                pdfDoc={pdfState.doc}
                pdfjsLib={pdfState.pdfjsLib}
                page={page}
                totalPages={totalPages}
                targetWidth={basePageWidth}
                zoom={zoom}
              />
            ))}
          </div>
        )}
      </View>
    );
  }

  // 2. Rendered JPEG page images (Native mobile & legacy PDF books & PDF.js fallback)
  if (hasPageImages) {
    return (
      <View style={styles.viewerRoot} testID="pdf-original-viewer">
        {sectionPages.map((page, index) => {
          const aspect = page.width && page.height ? page.width / page.height : DEFAULT_ASPECT;
          const uri = resolveStorageUrl(page.imageUrl);
          return (
            <Reanimated.View
              key={page.pageNumber}
              entering={FadeInUp.delay(50 + index * 80).springify()}
              layout={Layout.springify()}
              style={styles.pageSheetContainer}
            >
              <TouchableOpacity
                activeOpacity={0.92}
                onPress={() => onPressZoomImage?.({ uri, aspect })}
                style={[
                  styles.pageSheetFrame,
                  { borderColor: colors.border },
                ]}
              >
                <Image
                  source={{ uri }}
                  style={{
                    width: basePageWidth,
                    height: basePageWidth / aspect,
                    borderRadius: 4,
                    backgroundColor: '#FFFFFF',
                  }}
                  contentFit="contain"
                  cachePolicy="disk"
                  transition={150}
                  onError={(e) => onImageError(page.pageNumber, e)}
                />
                {failedPages.has(page.pageNumber) && (
                  <View style={styles.pageErrorOverlay} pointerEvents="none">
                    <Feather name="image" size={20} color={colors.destructive} />
                    <Text style={[styles.pageErrorText, { color: colors.destructive }]}>
                      {t('reader.couldNotLoadPage')}
                    </Text>
                  </View>
                )}
                {page.lowConfidence && (
                  <View
                    style={[
                      styles.lowConfidenceBadge,
                      { backgroundColor: `${colors.honey}35`, borderColor: colors.honeyDeep },
                    ]}
                    pointerEvents="none"
                    accessibilityRole="alert"
                    accessibilityLabel={t('reader.blurryScan')}
                  >
                    <Feather name="alert-triangle" size={12} color={colors.honeyDeep} />
                    <Text style={[styles.lowConfidenceBadgeText, { color: colors.honeyDeep }]}>
                      {t('reader.blurryScan')}
                    </Text>
                  </View>
                )}
              </TouchableOpacity>
              <Text style={[styles.pageFolio, { color: colors.mutedForeground }]}>
                {t('home.pageOf', { current: page.pageNumber, total: totalPages })}
              </Text>
            </Reanimated.View>
          );
        })}
      </View>
    );
  }

  // 3. Graceful fallback if original PDF cannot be loaded offline/without page images
  const handleOpenOriginalPdf = async () => {
    if (!resolvedPdfUrl) return;
    try {
      await WebBrowser.openBrowserAsync(resolvedPdfUrl);
    } catch {
      try {
        await Linking.openURL(resolvedPdfUrl);
      } catch (err) {
        console.warn('Could not open original PDF URL:', err);
      }
    }
  };

  const canOpenNativePdf = Platform.OS !== 'web' && Boolean(resolvedPdfUrl);

  return (
    <View
      style={[
        styles.fallbackCard,
        { backgroundColor: colors.card, borderColor: colors.border },
      ]}
    >
      <Feather name="file-text" size={26} color={colors.mutedForeground} />
      <Text style={[styles.loadingTitle, { color: colors.foreground }]}>
        {canOpenNativePdf
          ? 'Open the original PDF'
          : 'Original PDF preview unavailable'}
      </Text>
      <Text style={[styles.loadingSub, { color: colors.mutedForeground }]}>
        {canOpenNativePdf
          ? 'Server page images are unavailable for this document, but you can view the original PDF with all diagrams and images directly.'
          : pdfState.error ||
            'The original PDF pages could not be loaded right now. You can continue reading in Study View while all quizzes and progress stay synced.'}
      </Text>
      <View style={styles.fallbackActions}>
        {canOpenNativePdf && (
          <TouchableOpacity
            testID="open-original-pdf-btn"
            onPress={handleOpenOriginalPdf}
            style={[styles.fallbackBtn, { backgroundColor: colors.primary }]}
          >
            <Feather name="external-link" size={15} color="#FFF" />
            <Text style={styles.fallbackBtnText}>{t('reader.openOriginalPdf')}</Text>
          </TouchableOpacity>
        )}
        {onSwitchToStudyView && (
          <TouchableOpacity
            onPress={onSwitchToStudyView}
            style={[
              styles.fallbackBtn,
              canOpenNativePdf
                ? {
                    backgroundColor: colors.muted,
                    borderWidth: 1,
                    borderColor: colors.border,
                  }
                : { backgroundColor: colors.primary },
            ]}
          >
            <Feather
              name="book-open"
              size={15}
              color={canOpenNativePdf ? colors.foreground : '#FFF'}
            />
            <Text
              style={[
                styles.fallbackBtnText,
                canOpenNativePdf ? { color: colors.foreground } : null,
              ]}
            >
              {t('reader.openStudyView')}
            </Text>
          </TouchableOpacity>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  viewerRoot: {
    width: '100%',
    alignItems: 'center',
    gap: 16,
  },
  originalToolbar: {
    width: '100%',
    maxWidth: 780,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 12,
    borderWidth: 1,
  },
  fileMetaLeft: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  fileNameText: {
    fontSize: 13,
    fontFamily: 'Inter_600SemiBold',
    flexShrink: 1,
  },
  pageRangeChip: {
    fontSize: 12,
    fontFamily: 'Inter_500Medium',
    flexShrink: 0,
  },
  zoomBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    flexShrink: 0,
  },
  zoomBtn: {
    width: 28,
    height: 28,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  zoomReadout: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 1,
    minWidth: 50,
    alignItems: 'center',
  },
  zoomReadoutText: {
    fontSize: 12,
    fontFamily: 'Inter_600SemiBold',
  },
  pageSheetContainer: {
    alignItems: 'center',
    gap: 8,
  },
  pageSheetFrame: {
    backgroundColor: '#FFFFFF',
    borderRadius: 6,
    borderWidth: 1,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.1,
    shadowRadius: 14,
    elevation: 4,
    position: 'relative',
  },
  pageFolio: {
    fontSize: 12,
    fontFamily: 'Inter_500Medium',
  },
  pageLoadingOverlay: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.65)',
  },
  pageErrorOverlay: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: 'rgba(255,255,255,0.92)',
    padding: 20,
  },
  pageErrorText: {
    fontSize: 13,
    fontFamily: 'Inter_600SemiBold',
    textAlign: 'center',
  },
  lowConfidenceBadge: {
    position: 'absolute',
    bottom: 10,
    left: 10,
    right: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
  },
  lowConfidenceBadgeText: {
    fontSize: 11.5,
    fontFamily: 'Inter_600SemiBold',
    flex: 1,
  },
  loadingCard: {
    width: '100%',
    maxWidth: 780,
    borderRadius: 14,
    borderWidth: 1,
    padding: 40,
    alignItems: 'center',
    gap: 10,
  },
  fallbackCard: {
    width: '100%',
    maxWidth: 780,
    borderRadius: 14,
    borderWidth: 1,
    padding: 32,
    alignItems: 'center',
    gap: 10,
  },
  loadingTitle: {
    fontSize: 16,
    fontFamily: 'Inter_600SemiBold',
    textAlign: 'center',
  },
  loadingSub: {
    fontSize: 13,
    fontFamily: 'Inter_400Regular',
    textAlign: 'center',
    lineHeight: 19,
  },
  fallbackActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 10,
    marginTop: 6,
  },
  fallbackBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 10,
  },
  fallbackBtnText: {
    color: '#FFF',
    fontSize: 14,
    fontFamily: 'Inter_600SemiBold',
  },
});
