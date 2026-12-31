package expo.modules.readwelltinyasr

internal object TinyAsrJni {
  val libraryLoaded: Boolean = runCatching {
    System.loadLibrary("readwell_tinyasr_jni")
    true
  }.getOrDefault(false)

  fun isLinked(): Boolean = libraryLoaded && runCatching { nativeIsLinked() }.getOrDefault(false)

  external fun nativeIsLinked(): Boolean
  external fun nativeLoadModels(asrPath: String, vadPath: String): Long
  external fun nativeFreeModels(modelsHandle: Long)
  external fun nativeSessionNew(
    modelsHandle: Long,
    lang: String,
    beam: Int,
    title: String?,
    description: String?,
    caption: String?,
    score: Float,
  ): Long
  external fun nativeSessionPush(sessionHandle: Long, pcm: FloatArray, length: Int): String
  external fun nativeSessionFinish(sessionHandle: Long): String
  external fun nativeSessionFree(sessionHandle: Long)
}
