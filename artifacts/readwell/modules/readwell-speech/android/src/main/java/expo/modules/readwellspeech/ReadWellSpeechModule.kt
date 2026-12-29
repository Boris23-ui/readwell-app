package expo.modules.readwellspeech

import android.os.Handler
import android.os.Looper
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import java.io.Serializable
import java.util.Locale
import java.util.UUID

internal class SpeakOptionsRecord : Record, Serializable {
  @Field
  var text: String = ""

  @Field
  var rate: Double? = null

  @Field
  var pitch: Double? = null

  @Field
  var language: String? = null

  @Field
  var utteranceId: String? = null
}

private data class PendingSpeakRequest(
  val text: String,
  val rate: Float,
  val pitch: Float,
  val language: String?,
  val utteranceId: String
)

class ReadWellSpeechModule : Module() {
  private val mainHandler = Handler(Looper.getMainLooper())
  private var tts: TextToSpeech? = null
  private var isInitializing = false
  private var isReady = false
  private var isDestroyed = false
  private var pendingRequest: PendingSpeakRequest? = null
  private var activeUtteranceId: String? = null

  private fun runOnMain(block: () -> Unit) {
    if (Looper.myLooper() == Looper.getMainLooper()) {
      block()
    } else {
      mainHandler.post(block)
    }
  }

  private fun attachProgressListener(engine: TextToSpeech) {
    engine.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
      override fun onStart(utteranceId: String?) {
        // No-op
      }

      override fun onDone(utteranceId: String?) {
        val id = utteranceId ?: return
        runOnMain {
          if (isDestroyed) return@runOnMain
          if (activeUtteranceId == id) {
            activeUtteranceId = null
          }
          sendEvent("onSpeechDone", mapOf("utteranceId" to id))
        }
      }

      @Deprecated("Deprecated in Java")
      override fun onError(utteranceId: String?) {
        val id = utteranceId ?: return
        runOnMain {
          if (isDestroyed) return@runOnMain
          if (activeUtteranceId == id) {
            activeUtteranceId = null
          }
          sendEvent(
            "onSpeechError",
            mapOf("utteranceId" to id, "error" to "Text-to-speech synthesis failed.")
          )
        }
      }

      override fun onError(utteranceId: String?, errorCode: Int) {
        val id = utteranceId ?: return
        runOnMain {
          if (isDestroyed) return@runOnMain
          if (activeUtteranceId == id) {
            activeUtteranceId = null
          }
          sendEvent(
            "onSpeechError",
            mapOf("utteranceId" to id, "error" to "Text-to-speech error (code $errorCode).")
          )
        }
      }

      override fun onStop(utteranceId: String?, interrupted: Boolean) {
        val id = utteranceId ?: return
        runOnMain {
          if (activeUtteranceId == id) {
            activeUtteranceId = null
          }
        }
      }
    })
  }

  private fun performSpeak(engine: TextToSpeech, request: PendingSpeakRequest) {
    activeUtteranceId = request.utteranceId
    runCatching { engine.setSpeechRate(request.rate) }
    runCatching { engine.setPitch(request.pitch) }
    if (!request.language.isNullOrBlank()) {
      runCatching {
        engine.language = Locale.forLanguageTag(request.language.trim())
      }
    }

    val result = runCatching {
      engine.speak(request.text, TextToSpeech.QUEUE_FLUSH, null, request.utteranceId)
    }.getOrDefault(TextToSpeech.ERROR)

    if (result == TextToSpeech.ERROR) {
      if (activeUtteranceId == request.utteranceId) {
        activeUtteranceId = null
      }
      sendEvent(
        "onSpeechError",
        mapOf(
          "utteranceId" to request.utteranceId,
          "error" to "TextToSpeech failed to enqueue utterance."
        )
      )
    }
  }

  private fun ensureInitializedAndSpeak(request: PendingSpeakRequest) {
    val existing = tts
    if (isReady && existing != null) {
      performSpeak(existing, request)
      return
    }

    pendingRequest = request
    if (isInitializing) {
      return
    }

    val context = appContext.reactContext?.applicationContext ?: appContext.reactContext
    if (context == null) {
      pendingRequest = null
      sendEvent(
        "onSpeechError",
        mapOf(
          "utteranceId" to request.utteranceId,
          "error" to "Android context is unavailable for TextToSpeech."
        )
      )
      return
    }

    isInitializing = true
    try {
      var createdEngine: TextToSpeech? = null
      createdEngine = TextToSpeech(context) { status ->
        runOnMain {
          isInitializing = false
          if (isDestroyed) {
            runCatching { createdEngine?.stop() }
            runCatching { createdEngine?.shutdown() }
            return@runOnMain
          }

          val pending = pendingRequest
          pendingRequest = null

          if (status == TextToSpeech.SUCCESS) {
            val engine = tts ?: createdEngine
            if (engine != null) {
              tts = engine
              isReady = true
              attachProgressListener(engine)
              if (pending != null) {
                performSpeak(engine, pending)
              }
            }
          } else {
            isReady = false
            runCatching { tts?.shutdown() }
            runCatching { createdEngine?.shutdown() }
            tts = null
            if (pending != null) {
              sendEvent(
                "onSpeechError",
                mapOf(
                  "utteranceId" to pending.utteranceId,
                  "error" to "TextToSpeech initialization failed (status $status)."
                )
              )
            }
          }
        }
      }
      tts = createdEngine
    } catch (err: Throwable) {
      isInitializing = false
      isReady = false
      val failedPending = pendingRequest
      pendingRequest = null
      if (failedPending != null) {
        sendEvent(
          "onSpeechError",
          mapOf(
            "utteranceId" to failedPending.utteranceId,
            "error" to (err.message ?: "Failed to initialize TextToSpeech.")
          )
        )
      }
    }
  }

  override fun definition() = ModuleDefinition {
    Name("ReadWellSpeech")

    Events("onSpeechDone", "onSpeechError")

    Function("isAvailable") {
      appContext.reactContext != null
    }

    AsyncFunction("speak") { options: SpeakOptionsRecord, promise: Promise ->
      val trimmedText = options.text.trim()
      if (trimmedText.isEmpty()) {
        promise.resolve("")
        return@AsyncFunction
      }

      val rate = options.rate?.takeIf { it.isFinite() }?.coerceIn(0.5, 2.0)?.toFloat() ?: 1.0f
      val pitch = options.pitch?.takeIf { it.isFinite() }?.coerceIn(0.5, 2.0)?.toFloat() ?: 1.0f
      val language = options.language?.trim()?.takeIf { it.isNotEmpty() }
      val utteranceId = options.utteranceId?.trim()?.takeIf { it.isNotEmpty() }
        ?: UUID.randomUUID().toString()

      val request = PendingSpeakRequest(
        text = trimmedText,
        rate = rate,
        pitch = pitch,
        language = language,
        utteranceId = utteranceId
      )

      runOnMain {
        if (isDestroyed) {
          promise.resolve(utteranceId)
          return@runOnMain
        }
        ensureInitializedAndSpeak(request)
        promise.resolve(utteranceId)
      }
    }

    AsyncFunction("stop") { promise: Promise ->
      runOnMain {
        pendingRequest = null
        activeUtteranceId = null
        runCatching { tts?.stop() }
        promise.resolve(null)
      }
    }

    AsyncFunction("isSpeaking") { promise: Promise ->
      runOnMain {
        val speaking = runCatching { tts?.isSpeaking == true }.getOrDefault(false) ||
          pendingRequest != null
        promise.resolve(speaking)
      }
    }

    OnDestroy {
      runOnMain {
        isDestroyed = true
        pendingRequest = null
        activeUtteranceId = null
        isInitializing = false
        isReady = false
        runCatching { tts?.stop() }
        runCatching { tts?.shutdown() }
        tts = null
      }
    }
  }
}
