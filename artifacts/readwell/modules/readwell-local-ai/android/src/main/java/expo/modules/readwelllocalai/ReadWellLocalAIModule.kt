package expo.modules.readwelllocalai

import com.google.mlkit.genai.common.DownloadStatus
import com.google.mlkit.genai.common.FeatureStatus
import com.google.mlkit.genai.prompt.Generation
import com.google.mlkit.genai.prompt.GenerativeModel
import com.google.mlkit.genai.prompt.TextPart
import com.google.mlkit.genai.prompt.generateContentRequest
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.Serializable

internal class GenerateTextOptions : Record, Serializable {
  @Field
  var systemPrompt: String = ""

  @Field
  var prompt: String = ""

  @Field
  var maxTokens: Int? = null

  @Field
  var temperature: Double? = null
}

class ReadWellLocalAIModule : Module() {
  @Volatile
  private var generativeModel: GenerativeModel? = null

  private fun getOrCreateModel(): GenerativeModel? {
    val existing = generativeModel
    if (existing != null) return existing
    return synchronized(this) {
      generativeModel ?: runCatching { Generation.getClient() }
        .getOrNull()
        ?.also { generativeModel = it }
    }
  }

  override fun definition() = ModuleDefinition {
    Name("ReadWellLocalAI")

    OnDestroy {
      runCatching { generativeModel?.close() }
      generativeModel = null
    }

    AsyncFunction("getCapabilities") Coroutine {
      resolveCapabilities()
    }

    AsyncFunction("prepareModel") Coroutine {
      val model = getOrCreateModel()
      if (model != null) {
        withContext(Dispatchers.IO) {
          val status = runCatching { model.checkStatus() }.getOrNull()
          if (status == FeatureStatus.DOWNLOADABLE) {
            runCatching {
              model.download().collect { downloadStatus ->
                if (downloadStatus is DownloadStatus.DownloadFailed) {
                  throw downloadStatus.e
                }
              }
            }
          }
        }
      }
      resolveCapabilities()
    }

    AsyncFunction("generateText") Coroutine { options: GenerateTextOptions ->
      val trimmedPrompt = options.prompt.trim()
      if (trimmedPrompt.isEmpty()) {
        return@Coroutine null
      }

      val model = getOrCreateModel() ?: return@Coroutine null
      withContext(Dispatchers.IO) {
        val status = runCatching { model.checkStatus() }.getOrNull()
        if (status != FeatureStatus.AVAILABLE) {
          return@withContext null
        }

        val trimmedSystem = options.systemPrompt.trim()
        val combinedPrompt = if (trimmedSystem.isNotEmpty()) {
          "$trimmedSystem\n\n$trimmedPrompt"
        } else {
          trimmedPrompt
        }

        val request = generateContentRequest(TextPart(combinedPrompt)) {
          options.temperature?.let { temp ->
            temperature = temp.coerceIn(0.0, 1.0).toFloat()
          }
          options.maxTokens?.let { max ->
            if (max > 0) {
              maxOutputTokens = max
            }
          }
        }

        runCatching {
          val response = model.generateContent(request)
          response.candidates.firstOrNull()?.text?.trim()?.takeIf { it.isNotEmpty() }
        }.getOrNull()
      }
    }
  }

  private suspend fun resolveCapabilities(): Map<String, Any> = withContext(Dispatchers.IO) {
    val model = getOrCreateModel()
      ?: return@withContext mapOf(
        "available" to false,
        "status" to "unsupported",
        "engine" to "none",
        "accelerator" to "unknown",
        "reason" to "Android AICore / Gemini Nano is unavailable on this device."
      )

    val status = runCatching { model.checkStatus() }.getOrElse {
      return@withContext mapOf(
        "available" to false,
        "status" to "unsupported",
        "engine" to "none",
        "accelerator" to "unknown",
        "reason" to "Android AICore is not installed or supported on this hardware."
      )
    }

    when (status) {
      FeatureStatus.AVAILABLE -> mapOf(
        "available" to true,
        "status" to "ready",
        "engine" to "android-aicore-gemini-nano",
        "accelerator" to "Android AICore NPU/GPU"
      )
      FeatureStatus.DOWNLOADABLE -> mapOf(
        "available" to false,
        "status" to "downloadable",
        "engine" to "android-aicore-gemini-nano",
        "accelerator" to "Android AICore NPU/GPU",
        "reason" to "Gemini Nano is supported and ready to download via Android AICore."
      )
      FeatureStatus.DOWNLOADING -> mapOf(
        "available" to false,
        "status" to "downloading",
        "engine" to "android-aicore-gemini-nano",
        "accelerator" to "Android AICore NPU/GPU",
        "reason" to "Gemini Nano is currently downloading via Android AICore."
      )
      else -> mapOf(
        "available" to false,
        "status" to "unsupported",
        "engine" to "none",
        "accelerator" to "unknown",
        "reason" to "This Android device does not support Gemini Nano via AICore."
      )
    }
  }
}
