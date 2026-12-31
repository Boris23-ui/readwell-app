#include "TinyAsrBridge.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <zlib.h>

int rw_gunzip_file(const char *src_path, const char *dst_path) {
  if (src_path == NULL || dst_path == NULL) return 0;
  gzFile in = gzopen(src_path, "rb");
  if (in == NULL) return 0;
  FILE *out = fopen(dst_path, "wb");
  if (out == NULL) {
    gzclose(in);
    return 0;
  }

  unsigned char buf[32768];
  int ok = 1;
  for (;;) {
    int read_bytes = gzread(in, buf, (unsigned int)sizeof(buf));
    if (read_bytes < 0) {
      ok = 0;
      break;
    }
    if (read_bytes == 0) break;
    if (fwrite(buf, 1, (size_t)read_bytes, out) != (size_t)read_bytes) {
      ok = 0;
      break;
    }
  }

  if (fclose(out) != 0) ok = 0;
  gzclose(in);
  return ok;
}

#ifdef TINYASR_LINKED
#include <dispatch/dispatch.h>
#include <sys/sysctl.h>
#include <time.h>
#include <tinyasr.h>

static double rw_monotonic_seconds(void) {
  struct timespec ts;
  clock_gettime(CLOCK_UPTIME_RAW, &ts);
  return (double)ts.tv_sec + (double)ts.tv_nsec * 1e-9;
}

static void rw_gcd_parallel_for(void *user, size_t n, tinyasr_task task, void *ctx) {
  (void)user;
  dispatch_apply_f(n, DISPATCH_APPLY_AUTO, ctx, task);
}

static uint32_t rw_perf_core_count(void) {
  int count = 0;
  size_t len = sizeof(count);
  if (sysctlbyname("hw.perflevel0.physicalcpu", &count, &len, NULL, 0) == 0 && count > 0) {
    return (uint32_t)count;
  }
  return 2u;
}

bool rw_tinyasr_is_linked(void) {
  return true;
}

void *rw_tinyasr_load_models(const char *asr_path, const char *vad_path, char *err, size_t err_len) {
  tinyasr_models *models = tinyasr_load_file(asr_path, vad_path, err, err_len);
  if (models != NULL) {
    tinyasr_set_parallel_for(models, rw_gcd_parallel_for, NULL, rw_perf_core_count());
  }
  return (void *)models;
}

void rw_tinyasr_free_models(void *models) {
  if (models != NULL) {
    tinyasr_free((tinyasr_models *)models);
  }
}

void *rw_tinyasr_session_new(
    const void *models,
    const char *lang,
    uint32_t beam,
    const char *title,
    const char *desc,
    const char *caption,
    float score,
    char *err,
    size_t err_len) {
  if (models == NULL) return NULL;
  uint32_t effective_beam = beam > 0 ? beam : 4u;
  tinyasr_session *session = tinyasr_session_new(
      (const tinyasr_models *)models, lang, rw_monotonic_seconds, effective_beam, 0, err, err_len);
  if (session == NULL) return NULL;
  bool has_ctx = (title && title[0] != '\0') || (desc && desc[0] != '\0') || (caption && caption[0] != '\0');
  if (has_ctx) {
    tinyasr_session_set_context(session, title, desc, caption, score > 0.0f ? score : 1.5f);
  }
  return (void *)session;
}

const char *rw_tinyasr_session_push(void *session, const float *pcm, size_t n) {
  if (session == NULL || pcm == NULL || n == 0) return "[]";
  const char *res = tinyasr_session_push((tinyasr_session *)session, pcm, n);
  return res != NULL ? res : "[]";
}

const char *rw_tinyasr_session_finish(void *session) {
  if (session == NULL) return "[]";
  const char *res = tinyasr_session_finish((tinyasr_session *)session);
  return res != NULL ? res : "[]";
}

void rw_tinyasr_session_free(void *session) {
  if (session != NULL) {
    tinyasr_session_free((tinyasr_session *)session);
  }
}

#else

bool rw_tinyasr_is_linked(void) {
  return false;
}

void *rw_tinyasr_load_models(const char *asr_path, const char *vad_path, char *err, size_t err_len) {
  (void)asr_path;
  (void)vad_path;
  if (err && err_len > 0) {
    snprintf(err, err_len, "TinyASR native library is not linked in this build.");
  }
  return NULL;
}

void rw_tinyasr_free_models(void *models) {
  (void)models;
}

void *rw_tinyasr_session_new(
    const void *models,
    const char *lang,
    uint32_t beam,
    const char *title,
    const char *desc,
    const char *caption,
    float score,
    char *err,
    size_t err_len) {
  (void)models; (void)lang; (void)beam; (void)title; (void)desc; (void)caption; (void)score;
  if (err && err_len > 0) {
    snprintf(err, err_len, "TinyASR native library is not linked in this build.");
  }
  return NULL;
}

const char *rw_tinyasr_session_push(void *session, const float *pcm, size_t n) {
  (void)session; (void)pcm; (void)n;
  return "[]";
}

const char *rw_tinyasr_session_finish(void *session) {
  (void)session;
  return "[]";
}

void rw_tinyasr_session_free(void *session) {
  (void)session;
}

#endif
