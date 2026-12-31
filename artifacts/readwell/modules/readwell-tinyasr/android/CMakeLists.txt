cmake_minimum_required(VERSION 3.18.1)
project(readwell_tinyasr_jni C)

set(TINYASR_PREBUILT_LIB "${CMAKE_CURRENT_SOURCE_DIR}/prebuilt/${ANDROID_ABI}/libtinyasr.a")
set(TINYASR_INCLUDE_DIR "${CMAKE_CURRENT_SOURCE_DIR}/../rust/tinyasr/include")

add_library(readwell_tinyasr_jni SHARED
  src/main/cpp/tinyasr_jni.c
)

find_library(LOG_LIB log)
find_library(ANDROID_LIB android)

if(EXISTS "${TINYASR_PREBUILT_LIB}")
  message(STATUS "[readwell-tinyasr] Linking prebuilt TinyASR archive: ${TINYASR_PREBUILT_LIB}")
  add_library(tinyasr STATIC IMPORTED)
  set_target_properties(tinyasr PROPERTIES
    IMPORTED_LOCATION "${TINYASR_PREBUILT_LIB}"
  )
  target_include_directories(readwell_tinyasr_jni PRIVATE "${TINYASR_INCLUDE_DIR}")
  target_compile_definitions(readwell_tinyasr_jni PRIVATE TINYASR_LINKED=1)
  target_link_libraries(readwell_tinyasr_jni
    tinyasr
    ${LOG_LIB}
    ${ANDROID_LIB}
    m
    dl
  )
elseif(READWELL_TINYASR_STUB STREQUAL "1")
  message(WARNING "[readwell-tinyasr] READWELL_TINYASR_STUB=1: building unlinked stub for ${ANDROID_ABI}")
  target_link_libraries(readwell_tinyasr_jni
    ${LOG_LIB}
    ${ANDROID_LIB}
  )
else()
  message(FATAL_ERROR
    "libtinyasr.a missing for ${ANDROID_ABI} at ${TINYASR_PREBUILT_LIB}. "
    "Run `node scripts/mobile/build-tinyasr-native.mjs --platform android` "
    "(or set READWELL_TINYASR_STUB=1 for non-ASR local dev)."
  )
endif()
