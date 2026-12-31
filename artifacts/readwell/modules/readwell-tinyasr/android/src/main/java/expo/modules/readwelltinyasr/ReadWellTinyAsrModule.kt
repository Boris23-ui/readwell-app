package expo.modules.readwelltinyasr

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import androidx.core.content.ContextCompat
import expo.modules.interfaces.permissions.PermissionsResponseListener
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import java.util.zip.GZIPInputStream
import kotlin.math.min
import kotlin.math.sqrt

internal class ModelArchiveSpecRecord : Record {
  @Field var id: String = ""
  @Field var url: String = ""
  @Field var fileName: String = ""
  @Field var sha256: String = ""
  @Field var compressedBytes: Double = 0.0
}

internal class PrepareModelOptionsRecord : Record {
  @Field var model: ModelArchiveSpecRecord = ModelArchiveSpecRecord()
  @Field var vad: ModelArchiveSpecRecord = ModelArchiveSpecRecord()
}

internal class StartSessionOptionsRecord : Record {
  @Field var sessionId: String = ""
  @Field var modelFileName: String = ""
  @Field var vadFileName: String = ""
  @Field var language: String = "en"
  @Field var beam: Int? = 4
  @Field var contextTitle: String? = null
  @Field var contextDescription: String? = null
  @Field var contextCaption: String? = null
  @Field var contextScore: Double? = 1.5
}

class ReadWellTinyAsrModule : Module() {
  private val downloadExecutor = Executors.newSingleThreadExecutor()
  private val downloadCancelled = AtomicBoolean(false)

  private val sessionLock = Any()
  private var loadedModelsHandle: Long = 0L
  private var loadedModelKey: String? = null

  private var activeSessionId: String? = null
  private var activeSessionHandle: Long = 0L
  private var activeAudioRecord: AudioRecord? = null
  private var captureThread: Thread? = null
  private val captureRunning = AtomicBoolean(false)

  private fun requireAppContext(): Context =
    appContext.reactContext?.applicationContext
      ?: throw IllegalStateException("Android context unavailable.")

  private fun cacheDir(): File {
    val dir = File(requireAppContext().noBackupFilesDir, "tinyasr")
    if (!dir.exists()) {
      dir.mkdirs()
    }
    return dir
  }

  private fun sanitizeFileName(name: String): String {
    val clean = name.trim()
    require(clean.isNotEmpty() && !clean.contains("/") && !clean.contains("\\") && !clean.contains("..")) {
      "Invalid model file name: $name"
    }
    return clean
  }

  private fun isCached(fileName: String): Boolean {
    val dir = cacheDir()
    val safe = sanitizeFileName(fileName)
    val dataFile = File(dir, safe)
    val hashFile = File(dir, "$safe.sha256")
    return dataFile.exists() && dataFile.length() > 0L && hashFile.exists()
  }

  private fun sha256Hex(digest: MessageDigest): String =
    digest.digest().joinToString("") { "%02x".format(it) }

  private fun downloadAndExtractArchive(
    spec: ModelArchiveSpecRecord,
    baseProgress: Double,
    weight: Double,
  ) {
    val dir = cacheDir()
    val safe = sanitizeFileName(spec.fileName)
    val targetFile = File(dir, safe)
    val hashFile = File(dir, "$safe.sha256")
    val expectedSha = spec.sha256.trim().lowercase()

    if (targetFile.exists() && targetFile.length() > 0L && hashFile.exists()) {
      val storedSha = runCatching { hashFile.readText().trim().lowercase() }.getOrDefault("")
      if (storedSha == expectedSha) {
        return
      }
    }

    val gzPart = File(dir, "$safe.gz.part")
    val outPart = File(dir, "$safe.part")
    gzPart.delete()
    outPart.delete()

    val totalBytes = spec.compressedBytes.toLong().coerceAtLeast(1L)
    var conn: HttpURLConnection? = null
    try {
      var currentUrl = spec.url
      var redirects = 0
      while (redirects < 5) {
        conn = (URL(currentUrl).openConnection() as HttpURLConnection).apply {
          instanceFollowRedirects = true
          connectTimeout = 20_000
          readTimeout = 30_000
          requestMethod = "GET"
        }
        val code = conn.responseCode
        if (code in listOf(301, 302, 303, 307, 308)) {
          val location = conn.getHeaderField("Location") ?: break
          conn.disconnect()
          currentUrl = location
          redirects++
        } else {
          break
        }
      }

      val activeConn = conn ?: throw IllegalStateException("Failed to open download connection.")
      val status = activeConn.responseCode
      if (status !in 200..299) {
        throw IllegalStateException("Model download failed (HTTP $status) for ${spec.id}.")
      }

      val contentLength = activeConn.contentLengthLong.takeIf { it > 0L } ?: totalBytes
      val digest = MessageDigest.getInstance("SHA-256")
      var downloaded = 0L
      var lastEmit = 0L

      BufferedInputStream(activeConn.inputStream, 32 * 1024).use { input ->
        BufferedOutputStream(FileOutputStream(gzPart), 32 * 1024).use { output ->
          val buffer = ByteArray(16 * 1024)
          while (true) {
            if (downloadCancelled.get()) {
              throw InterruptedException("Model download cancelled.")
            }
            val read = input.read(buffer)
            if (read <= 0) break
            digest.update(buffer, 0, read)
            output.write(buffer, 0, read)
            downloaded += read

            val now = System.currentTimeMillis()
            if (now - lastEmit >= 100L) {
              lastEmit = now
              val fraction = (downloaded.toDouble() / contentLength.toDouble()).coerceIn(0.0, 1.0)
              sendEvent(
                "onModelDownloadProgress",
                mapOf(
                  "modelId" to spec.id,
                  "phase" to "downloading",
                  "bytesDownloaded" to downloaded,
                  "totalBytes" to contentLength,
                  "progress" to (baseProgress + fraction * weight * 0.85).coerceIn(0.0, 0.99),
                ),
              )
            }
          }
        }
      }

      sendEvent(
        "onModelDownloadProgress",
        mapOf(
          "modelId" to spec.id,
          "phase" to "verifying",
          "bytesDownloaded" to downloaded,
          "totalBytes" to contentLength,
          "progress" to (baseProgress + weight * 0.9).coerceIn(0.0, 0.99),
        ),
      )

      val actualSha = sha256Hex(digest)
      if (actualSha != expectedSha) {
        throw SecurityException("Checksum mismatch for ${spec.id}. Expected $expectedSha, got $actualSha.")
      }

      sendEvent(
        "onModelDownloadProgress",
        mapOf(
          "modelId" to spec.id,
          "phase" to "extracting",
          "bytesDownloaded" to downloaded,
          "totalBytes" to contentLength,
          "progress" to (baseProgress + weight * 0.95).coerceIn(0.0, 0.99),
        ),
      )

      GZIPInputStream(BufferedInputStream(FileInputStream(gzPart), 32 * 1024)).use { gzipIn ->
        BufferedOutputStream(FileOutputStream(outPart), 32 * 1024).use { out ->
          val buf = ByteArray(32 * 1024)
          while (true) {
            if (downloadCancelled.get()) {
              throw InterruptedException("Model extraction cancelled.")
            }
            val n = gzipIn.read(buf)
            if (n <= 0) break
            out.write(buf, 0, n)
          }
        }
      }

      if (targetFile.exists()) targetFile.delete()
      if (!outPart.renameTo(targetFile)) {
        throw IllegalStateException("Failed to finalize model file ${spec.fileName}.")
      }
      hashFile.writeText(actualSha)
    } catch (err: Throwable) {
      outPart.delete()
      throw err
    } finally {
      gzPart.delete()
      runCatching { conn?.disconnect() }
    }
  }

  private fun permissionStatus(): String {
    val ctx = appContext.reactContext ?: return "undetermined"
    return when (ContextCompat.checkSelfPermission(ctx, Manifest.permission.RECORD_AUDIO)) {
      PackageManager.PERMISSION_GRANTED -> "granted"
      else -> "denied"
    }
  }

  private fun stopActiveCaptureLocked(): String {
    captureRunning.set(false)
    val record = activeAudioRecord
    activeAudioRecord = null
    runCatching { record?.stop() }

    val thread = captureThread
    captureThread = null
    if (thread != null && thread !== Thread.currentThread()) {
      runCatching { thread.join(1500) }
    }
    runCatching { record?.release() }

    val session = activeSessionHandle
    activeSessionHandle = 0L
    activeSessionId = null
    if (session == 0L) {
      return "[]"
    }
    val finalJson = runCatching { TinyAsrJni.nativeSessionFinish(session) }.getOrDefault("[]")
    runCatching { TinyAsrJni.nativeSessionFree(session) }
    return finalJson
  }

  private fun cancelActiveCaptureLocked() {
    captureRunning.set(false)
    val record = activeAudioRecord
    activeAudioRecord = null
    runCatching { record?.stop() }

    val thread = captureThread
    captureThread = null
    if (thread != null && thread !== Thread.currentThread()) {
      runCatching { thread.join(1500) }
    }
    runCatching { record?.release() }

    val session = activeSessionHandle
    activeSessionHandle = 0L
    activeSessionId = null
    if (session != 0L) {
      runCatching { TinyAsrJni.nativeSessionFree(session) }
    }
  }

  @SuppressLint("MissingPermission")
  private fun createAudioRecord(frameSize: Int): Pair<AudioRecord, Boolean> {
    val sampleRate = 16000
    val floatMin = AudioRecord.getMinBufferSize(
      sampleRate,
      AudioFormat.CHANNEL_IN_MONO,
      AudioFormat.ENCODING_PCM_FLOAT,
    )
    if (floatMin > 0) {
      val rec = AudioRecord(
        MediaRecorder.AudioSource.VOICE_RECOGNITION,
        sampleRate,
        AudioFormat.CHANNEL_IN_MONO,
        AudioFormat.ENCODING_PCM_FLOAT,
        maxOf(floatMin, frameSize * 4 * 2),
      )
      if (rec.state == AudioRecord.STATE_INITIALIZED) {
        return Pair(rec, true)
      }
      rec.release()
    }

    val pcm16Min = AudioRecord.getMinBufferSize(
      sampleRate,
      AudioFormat.CHANNEL_IN_MONO,
      AudioFormat.ENCODING_PCM_16BIT,
    )
    val rec16 = AudioRecord(
      MediaRecorder.AudioSource.VOICE_RECOGNITION,
      sampleRate,
      AudioFormat.CHANNEL_IN_MONO,
      AudioFormat.ENCODING_PCM_16BIT,
      maxOf(pcm16Min.coerceAtLeast(frameSize * 2), frameSize * 2 * 2),
    )
    if (rec16.state != AudioRecord.STATE_INITIALIZED) {
      rec16.release()
      throw IllegalStateException("AudioRecord failed to initialize at 16 kHz mono.")
    }
    return Pair(rec16, false)
  }

  override fun definition() = ModuleDefinition {
    Name("ReadWellTinyAsr")

    Events("onModelDownloadProgress", "onAsrEvents", "onAsrLevel", "onAsrError")

    AsyncFunction("getCapabilities") { promise: Promise ->
      val linked = TinyAsrJni.isLinked()
      promise.resolve(
        mapOf(
          "available" to linked,
          "linkedNativeEngine" to linked,
          "reason" to if (linked) null else "TinyASR native library was not linked in this build.",
        ),
      )
    }

    AsyncFunction("getMicrophonePermission") { promise: Promise ->
      promise.resolve(permissionStatus())
    }

    AsyncFunction("requestMicrophonePermission") { promise: Promise ->
      if (permissionStatus() == "granted") {
        promise.resolve("granted")
        return@AsyncFunction
      }
      val permissionsManager = appContext.permissions
      if (permissionsManager == null) {
        promise.resolve("denied")
        return@AsyncFunction
      }
      permissionsManager.askForPermissions(
        PermissionsResponseListener { result ->
          val granted = result[Manifest.permission.RECORD_AUDIO]?.status?.name == "GRANTED"
          promise.resolve(if (granted) "granted" else "denied")
        },
        Manifest.permission.RECORD_AUDIO,
      )
    }

    AsyncFunction("getModelStatus") { modelFileName: String, vadFileName: String, promise: Promise ->
      val modelCached = runCatching { isCached(modelFileName) }.getOrDefault(false)
      val vadCached = runCatching { isCached(vadFileName) }.getOrDefault(false)
      promise.resolve(
        mapOf(
          "ready" to (modelCached && vadCached),
          "modelCached" to modelCached,
          "vadCached" to vadCached,
        ),
      )
    }

    AsyncFunction("prepareModel") { options: PrepareModelOptionsRecord, promise: Promise ->
      downloadCancelled.set(false)
      downloadExecutor.execute {
        try {
          val vadNeeds = !isCached(options.vad.fileName)
          val modelNeeds = !isCached(options.model.fileName)
          val vadWeight = if (vadNeeds && modelNeeds) 0.1 else if (vadNeeds) 1.0 else 0.0
          val modelWeight = if (modelNeeds) 1.0 - vadWeight else 0.0

          if (vadNeeds) {
            downloadAndExtractArchive(options.vad, 0.0, vadWeight)
          }
          if (modelNeeds) {
            downloadAndExtractArchive(options.model, vadWeight, modelWeight)
          }

          sendEvent(
            "onModelDownloadProgress",
            mapOf(
              "modelId" to options.model.id,
              "phase" to "ready",
              "bytesDownloaded" to options.model.compressedBytes.toLong(),
              "totalBytes" to options.model.compressedBytes.toLong(),
              "progress" to 1.0,
            ),
          )
          promise.resolve(mapOf("ready" to true, "modelCached" to true, "vadCached" to true))
        } catch (err: InterruptedException) {
          promise.reject("DOWNLOAD_CANCELLED", err.message ?: "Model download cancelled.", err)
        } catch (err: Throwable) {
          promise.reject("DOWNLOAD_FAILED", err.message ?: "Failed to download speech model.", err)
        }
      }
    }

    AsyncFunction("cancelModelDownload") { promise: Promise ->
      downloadCancelled.set(true)
      promise.resolve(null)
    }

    AsyncFunction("deleteCachedModels") { promise: Promise ->
      synchronized(sessionLock) {
        cancelActiveCaptureLocked()
        if (loadedModelsHandle != 0L) {
          runCatching { TinyAsrJni.nativeFreeModels(loadedModelsHandle) }
          loadedModelsHandle = 0L
          loadedModelKey = null
        }
      }
      runCatching {
        cacheDir().listFiles()?.forEach { it.delete() }
      }
      promise.resolve(null)
    }

    AsyncFunction("startSession") { options: StartSessionOptionsRecord, promise: Promise ->
      if (!TinyAsrJni.isLinked()) {
        promise.reject("TINYASR_UNAVAILABLE", "TinyASR native library is not linked in this build.", null)
        return@AsyncFunction
      }
      if (permissionStatus() != "granted") {
        promise.reject("MIC_PERMISSION_DENIED", "Microphone permission is required.", null)
        return@AsyncFunction
      }

      downloadExecutor.execute {
        try {
          val dir = cacheDir()
          val modelFile = File(dir, sanitizeFileName(options.modelFileName))
          val vadFile = File(dir, sanitizeFileName(options.vadFileName))
          if (!modelFile.exists() || !vadFile.exists()) {
            promise.reject("MODEL_NOT_CACHED", "Speech model files are not downloaded yet.", null)
            return@execute
          }

          val key = "${modelFile.absolutePath}|${vadFile.absolutePath}"
          val frameSize = 1600 // 100 ms @ 16 kHz

          synchronized(sessionLock) {
            cancelActiveCaptureLocked()

            if (loadedModelsHandle == 0L || loadedModelKey != key) {
              if (loadedModelsHandle != 0L) {
                runCatching { TinyAsrJni.nativeFreeModels(loadedModelsHandle) }
                loadedModelsHandle = 0L
                loadedModelKey = null
              }
              loadedModelsHandle = TinyAsrJni.nativeLoadModels(modelFile.absolutePath, vadFile.absolutePath)
              loadedModelKey = key
            }

            val sessionHandle = TinyAsrJni.nativeSessionNew(
              loadedModelsHandle,
              options.language,
              options.beam ?: 4,
              options.contextTitle,
              options.contextDescription,
              options.contextCaption,
              (options.contextScore ?: 1.5).toFloat(),
            )

            val (audioRecord, isFloat) = createAudioRecord(frameSize)
            activeSessionId = options.sessionId
            activeSessionHandle = sessionHandle
            activeAudioRecord = audioRecord
            captureRunning.set(true)

            audioRecord.startRecording()

            val sessionId = options.sessionId
            val thread = Thread({
              val floatBuf = FloatArray(frameSize)
              val shortBuf = ShortArray(frameSize)
              while (captureRunning.get()) {
                val readCount = if (isFloat) {
                  audioRecord.read(floatBuf, 0, frameSize, AudioRecord.READ_BLOCKING)
                } else {
                  val n = audioRecord.read(shortBuf, 0, frameSize)
                  if (n > 0) {
                    for (i in 0 until n) {
                      floatBuf[i] = shortBuf[i] / 32768.0f
                    }
                  }
                  n
                }
                if (readCount <= 0) continue

                var sumSq = 0.0
                for (i in 0 until readCount) {
                  val sample = floatBuf[i].toDouble()
                  sumSq += sample * sample
                }
                val rms = sqrt(sumSq / readCount.toDouble())
                val level = min(1.0, rms * 3.5)
                sendEvent(
                  "onAsrLevel",
                  mapOf("sessionId" to sessionId, "level" to level),
                )

                val eventsJson = synchronized(sessionLock) {
                  if (!captureRunning.get() || activeSessionHandle != sessionHandle || sessionHandle == 0L) {
                    null
                  } else {
                    TinyAsrJni.nativeSessionPush(sessionHandle, floatBuf, readCount)
                  }
                }
                if (!eventsJson.isNullOrBlank() && eventsJson != "[]") {
                  sendEvent(
                    "onAsrEvents",
                    mapOf("sessionId" to sessionId, "eventsJson" to eventsJson),
                  )
                }
              }
            }, "ReadWellTinyAsr-Capture")
            thread.priority = Thread.MAX_PRIORITY
            captureThread = thread
            thread.start()
          }

          promise.resolve(null)
        } catch (err: Throwable) {
          synchronized(sessionLock) {
            cancelActiveCaptureLocked()
          }
          sendEvent(
            "onAsrError",
            mapOf(
              "sessionId" to options.sessionId,
              "code" to "SESSION_START_FAILED",
              "message" to (err.message ?: "Failed to start voice recognition."),
            ),
          )
          promise.reject("SESSION_START_FAILED", err.message ?: "Failed to start voice recognition.", err)
        }
      }
    }

    AsyncFunction("stopSession") { sessionId: String, promise: Promise ->
      downloadExecutor.execute {
        val json = synchronized(sessionLock) {
          if (activeSessionId != null && activeSessionId != sessionId) {
            "[]"
          } else {
            stopActiveCaptureLocked()
          }
        }
        promise.resolve(json)
      }
    }

    AsyncFunction("cancelSession") { sessionId: String, promise: Promise ->
      downloadExecutor.execute {
        synchronized(sessionLock) {
          if (activeSessionId == null || activeSessionId == sessionId) {
            cancelActiveCaptureLocked()
          }
        }
        promise.resolve(null)
      }
    }

    OnDestroy {
      downloadCancelled.set(true)
      synchronized(sessionLock) {
        cancelActiveCaptureLocked()
        if (loadedModelsHandle != 0L) {
          runCatching { TinyAsrJni.nativeFreeModels(loadedModelsHandle) }
          loadedModelsHandle = 0L
          loadedModelKey = null
        }
      }
      runCatching { downloadExecutor.shutdownNow() }
    }
  }
}
