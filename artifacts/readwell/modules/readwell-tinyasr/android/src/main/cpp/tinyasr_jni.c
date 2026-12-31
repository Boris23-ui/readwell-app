#define _GNU_SOURCE
#include <jni.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

#ifdef TINYASR_LINKED
#include <sched.h>
#include <stdio.h>
#include <time.h>
#include <tinyasr.h>

static double monotonic_seconds(void) {
  struct timespec ts;
  clock_gettime(CLOCK_MONOTONIC, &ts);
  return (double)ts.tv_sec + (double)ts.tv_nsec * 1e-9;
}

static int pin_to_big_cores(void) {
  int cap[CPU_SETSIZE];
  int n = 0;
  int max_cap = 0;
  int big = 0;
  for (; n < CPU_SETSIZE; n++) {
    char path[64];
    snprintf(path, sizeof path, "/sys/devices/system/cpu/cpu%d/cpu_capacity", n);
    FILE *f = fopen(path, "r");
    if (f == NULL) break;
    if (fscanf(f, "%d", &cap[n]) != 1) cap[n] = 0;
    fclose(f);
    if (cap[n] > max_cap) max_cap = cap[n];
  }
  cpu_set_t set;
  CPU_ZERO(&set);
  for (int i = 0; i < n; i++) {
    if (max_cap > 0 && cap[i] * 10 >= max_cap * 9) {
      CPU_SET(i, &set);
      big++;
    }
  }
  if (big > 0) {
    sched_setaffinity(0, sizeof set, &set);
  }
  return big;
}

static void throw_illegal_state(JNIEnv *env, const char *message) {
  jclass cls = (*env)->FindClass(env, "java/lang/IllegalStateException");
  if (cls != NULL) {
    (*env)->ThrowNew(env, cls, message != NULL ? message : "TinyASR native error");
  }
}

JNIEXPORT jboolean JNICALL
Java_expo_modules_readwelltinyasr_TinyAsrJni_nativeIsLinked(JNIEnv *env, jobject thiz) {
  (void)env;
  (void)thiz;
  return JNI_TRUE;
}

JNIEXPORT jlong JNICALL
Java_expo_modules_readwelltinyasr_TinyAsrJni_nativeLoadModels(
    JNIEnv *env, jobject thiz, jstring asr_path_j, jstring vad_path_j) {
  (void)thiz;
  if (asr_path_j == NULL || vad_path_j == NULL) {
    throw_illegal_state(env, "TinyASR model paths must not be null.");
    return 0;
  }
  const char *asr_path = (*env)->GetStringUTFChars(env, asr_path_j, NULL);
  const char *vad_path = (*env)->GetStringUTFChars(env, vad_path_j, NULL);
  if (asr_path == NULL || vad_path == NULL) {
    if (asr_path != NULL) (*env)->ReleaseStringUTFChars(env, asr_path_j, asr_path);
    if (vad_path != NULL) (*env)->ReleaseStringUTFChars(env, vad_path_j, vad_path);
    throw_illegal_state(env, "Failed to read model path strings.");
    return 0;
  }

  char err[512];
  memset(err, 0, sizeof err);
  tinyasr_models *models = tinyasr_load_file(asr_path, vad_path, err, sizeof err);

  (*env)->ReleaseStringUTFChars(env, asr_path_j, asr_path);
  (*env)->ReleaseStringUTFChars(env, vad_path_j, vad_path);

  if (models == NULL) {
    throw_illegal_state(env, err[0] != '\0' ? err : "Failed to load TinyASR model files.");
    return 0;
  }

  int big = pin_to_big_cores();
  tinyasr_set_threads(models, (uint32_t)(big > 0 ? big : 2));
  return (jlong)(intptr_t)models;
}

JNIEXPORT void JNICALL
Java_expo_modules_readwelltinyasr_TinyAsrJni_nativeFreeModels(
    JNIEnv *env, jobject thiz, jlong models_handle) {
  (void)env;
  (void)thiz;
  if (models_handle != 0) {
    tinyasr_free((tinyasr_models *)(intptr_t)models_handle);
  }
}

JNIEXPORT jlong JNICALL
Java_expo_modules_readwelltinyasr_TinyAsrJni_nativeSessionNew(
    JNIEnv *env,
    jobject thiz,
    jlong models_handle,
    jstring lang_j,
    jint beam,
    jstring title_j,
    jstring desc_j,
    jstring caption_j,
    jfloat score) {
  (void)thiz;
  tinyasr_models *models = (tinyasr_models *)(intptr_t)models_handle;
  if (models == NULL) {
    throw_illegal_state(env, "TinyASR models handle is null.");
    return 0;
  }

  const char *lang = lang_j != NULL ? (*env)->GetStringUTFChars(env, lang_j, NULL) : "";
  char err[512];
  memset(err, 0, sizeof err);
  uint32_t effective_beam = beam > 0 ? (uint32_t)beam : 4u;
  tinyasr_session *session = tinyasr_session_new(models, lang, monotonic_seconds, effective_beam, 0, err, sizeof err);
  if (lang_j != NULL) (*env)->ReleaseStringUTFChars(env, lang_j, lang);

  if (session == NULL) {
    throw_illegal_state(env, err[0] != '\0' ? err : "Failed to create TinyASR session.");
    return 0;
  }

  const char *title = title_j != NULL ? (*env)->GetStringUTFChars(env, title_j, NULL) : NULL;
  const char *desc = desc_j != NULL ? (*env)->GetStringUTFChars(env, desc_j, NULL) : NULL;
  const char *caption = caption_j != NULL ? (*env)->GetStringUTFChars(env, caption_j, NULL) : NULL;
  int has_ctx = (title && title[0] != '\0') || (desc && desc[0] != '\0') || (caption && caption[0] != '\0');
  if (has_ctx) {
    tinyasr_session_set_context(session, title, desc, caption, score > 0.0f ? (float)score : 1.5f);
  }
  if (title_j != NULL) (*env)->ReleaseStringUTFChars(env, title_j, title);
  if (desc_j != NULL) (*env)->ReleaseStringUTFChars(env, desc_j, desc);
  if (caption_j != NULL) (*env)->ReleaseStringUTFChars(env, caption_j, caption);

  return (jlong)(intptr_t)session;
}

JNIEXPORT jstring JNICALL
Java_expo_modules_readwelltinyasr_TinyAsrJni_nativeSessionPush(
    JNIEnv *env, jobject thiz, jlong session_handle, jfloatArray pcm_j, jint length) {
  (void)thiz;
  tinyasr_session *session = (tinyasr_session *)(intptr_t)session_handle;
  if (session == NULL || pcm_j == NULL || length <= 0) {
    return (*env)->NewStringUTF(env, "[]");
  }
  jfloat *pcm = (*env)->GetFloatArrayElements(env, pcm_j, NULL);
  if (pcm == NULL) {
    return (*env)->NewStringUTF(env, "[]");
  }
  const char *json = tinyasr_session_push(session, (const float *)pcm, (size_t)length);
  (*env)->ReleaseFloatArrayElements(env, pcm_j, pcm, JNI_ABORT);
  return (*env)->NewStringUTF(env, json != NULL ? json : "[]");
}

JNIEXPORT jstring JNICALL
Java_expo_modules_readwelltinyasr_TinyAsrJni_nativeSessionFinish(
    JNIEnv *env, jobject thiz, jlong session_handle) {
  (void)thiz;
  tinyasr_session *session = (tinyasr_session *)(intptr_t)session_handle;
  if (session == NULL) {
    return (*env)->NewStringUTF(env, "[]");
  }
  const char *json = tinyasr_session_finish(session);
  return (*env)->NewStringUTF(env, json != NULL ? json : "[]");
}

JNIEXPORT void JNICALL
Java_expo_modules_readwelltinyasr_TinyAsrJni_nativeSessionFree(
    JNIEnv *env, jobject thiz, jlong session_handle) {
  (void)env;
  (void)thiz;
  if (session_handle != 0) {
    tinyasr_session_free((tinyasr_session *)(intptr_t)session_handle);
  }
}

#else

JNIEXPORT jboolean JNICALL
Java_expo_modules_readwelltinyasr_TinyAsrJni_nativeIsLinked(JNIEnv *env, jobject thiz) {
  (void)env;
  (void)thiz;
  return JNI_FALSE;
}

JNIEXPORT jlong JNICALL
Java_expo_modules_readwelltinyasr_TinyAsrJni_nativeLoadModels(
    JNIEnv *env, jobject thiz, jstring asr_path_j, jstring vad_path_j) {
  (void)env;
  (void)thiz;
  (void)asr_path_j;
  (void)vad_path_j;
  return 0;
}

JNIEXPORT void JNICALL
Java_expo_modules_readwelltinyasr_TinyAsrJni_nativeFreeModels(
    JNIEnv *env, jobject thiz, jlong models_handle) {
  (void)env;
  (void)thiz;
  (void)models_handle;
}

JNIEXPORT jlong JNICALL
Java_expo_modules_readwelltinyasr_TinyAsrJni_nativeSessionNew(
    JNIEnv *env, jobject thiz, jlong models_handle, jstring lang_j, jint beam,
    jstring title_j, jstring desc_j, jstring caption_j, jfloat score) {
  (void)env; (void)thiz; (void)models_handle; (void)lang_j; (void)beam;
  (void)title_j; (void)desc_j; (void)caption_j; (void)score;
  return 0;
}

JNIEXPORT jstring JNICALL
Java_expo_modules_readwelltinyasr_TinyAsrJni_nativeSessionPush(
    JNIEnv *env, jobject thiz, jlong session_handle, jfloatArray pcm_j, jint length) {
  (void)thiz; (void)session_handle; (void)pcm_j; (void)length;
  return (*env)->NewStringUTF(env, "[]");
}

JNIEXPORT jstring JNICALL
Java_expo_modules_readwelltinyasr_TinyAsrJni_nativeSessionFinish(
    JNIEnv *env, jobject thiz, jlong session_handle) {
  (void)thiz; (void)session_handle;
  return (*env)->NewStringUTF(env, "[]");
}

JNIEXPORT void JNICALL
Java_expo_modules_readwelltinyasr_TinyAsrJni_nativeSessionFree(
    JNIEnv *env, jobject thiz, jlong session_handle) {
  (void)env; (void)thiz; (void)session_handle;
}

#endif
