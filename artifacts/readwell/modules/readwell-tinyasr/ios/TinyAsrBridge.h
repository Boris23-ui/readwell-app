#ifndef READWELL_TINYASR_BRIDGE_H
#define READWELL_TINYASR_BRIDGE_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

bool rw_tinyasr_is_linked(void);
void *rw_tinyasr_load_models(const char *asr_path, const char *vad_path, char *err, size_t err_len);
void rw_tinyasr_free_models(void *models);
void *rw_tinyasr_session_new(
    const void *models,
    const char *lang,
    uint32_t beam,
    const char *title,
    const char *desc,
    const char *caption,
    float score,
    char *err,
    size_t err_len);
const char *rw_tinyasr_session_push(void *session, const float *pcm, size_t n);
const char *rw_tinyasr_session_finish(void *session);
void rw_tinyasr_session_free(void *session);

/* Decompresses a .gz file from src_path into dst_path using zlib. Returns 1 on success, 0 on error. */
int rw_gunzip_file(const char *src_path, const char *dst_path);

#ifdef __cplusplus
}
#endif

#endif
