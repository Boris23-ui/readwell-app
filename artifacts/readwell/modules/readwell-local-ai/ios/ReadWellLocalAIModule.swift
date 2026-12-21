import ExpoModulesCore
import Foundation
import Metal
#if canImport(FoundationModels)
import FoundationModels
#endif

internal struct GenerateTextOptions: Record {
  @Field
  var systemPrompt: String = ""

  @Field
  var prompt: String = ""

  @Field
  var maxTokens: Int?

  @Field
  var temperature: Double?
}

public class ReadWellLocalAIModule: Module {
  public func definition() -> ModuleDefinition {
    Name("ReadWellLocalAI")

    AsyncFunction("getCapabilities") { () -> [String: Any] in
      return self.resolveCapabilities()
    }

    AsyncFunction("prepareModel") { () -> [String: Any] in
      #if canImport(FoundationModels)
      if #available(iOS 26.0, *) {
        if case .available = SystemLanguageModel.default.availability {
          let session = LanguageModelSession()
          session.prewarm()
        }
      }
      #endif
      return self.resolveCapabilities()
    }

    AsyncFunction("generateText") { (options: GenerateTextOptions) async -> String? in
      let trimmedPrompt = options.prompt.trimmingCharacters(in: .whitespacesAndNewlines)
      guard !trimmedPrompt.isEmpty else {
        return nil
      }

      #if canImport(FoundationModels)
      if #available(iOS 26.0, *) {
        guard case .available = SystemLanguageModel.default.availability else {
          return nil
        }

        do {
          let trimmedSystem = options.systemPrompt.trimmingCharacters(in: .whitespacesAndNewlines)
          let session = trimmedSystem.isEmpty
            ? LanguageModelSession()
            : LanguageModelSession(instructions: trimmedSystem)

          let clampedTemp = options.temperature.map { max(0.0, min(1.0, $0)) }
          let clampedMaxTokens = options.maxTokens.flatMap { $0 > 0 ? $0 : nil }
          let generationOptions = GenerationOptions(
            temperature: clampedTemp,
            maximumResponseTokens: clampedMaxTokens
          )

          let response = try await session.respond(to: trimmedPrompt, options: generationOptions)
          let content = response.content.trimmingCharacters(in: .whitespacesAndNewlines)
          return content.isEmpty ? nil : content
        } catch {
          return nil
        }
      }
      #endif

      return nil
    }
  }

  private func detectMetalGpuName() -> String? {
    guard let device = MTLCreateSystemDefaultDevice() else {
      return nil
    }
    let name = device.name.trimmingCharacters(in: .whitespacesAndNewlines)
    return name.isEmpty ? nil : name
  }

  private func resolveCapabilities() -> [String: Any] {
    let gpuName = detectMetalGpuName()
    let acceleratorLabel = gpuName.map { "Apple Neural Engine · \($0)" } ?? "Apple Neural Engine"

    #if canImport(FoundationModels)
    if #available(iOS 26.0, *) {
      switch SystemLanguageModel.default.availability {
      case .available:
        return [
          "available": true,
          "status": "ready",
          "engine": "apple-foundation-models",
          "accelerator": acceleratorLabel
        ]
      case .unavailable(let reason):
        switch reason {
        case .appleIntelligenceNotEnabled:
          return [
            "available": false,
            "status": "disabled",
            "engine": "apple-foundation-models",
            "accelerator": gpuName ?? "Apple Silicon",
            "reason": "Enable Apple Intelligence in iOS Settings to run on-device AI."
          ]
        case .modelNotReady:
          return [
            "available": false,
            "status": "downloadable",
            "engine": "apple-foundation-models",
            "accelerator": acceleratorLabel,
            "reason": "Apple Foundation Models are downloading or preparing on this device."
          ]
        case .deviceNotEligible:
          return [
            "available": false,
            "status": "unsupported",
            "engine": "none",
            "accelerator": gpuName ?? "unknown",
            "reason": "This Apple device does not support Apple Intelligence."
          ]
        @unknown default:
          return [
            "available": false,
            "status": "unsupported",
            "engine": "none",
            "accelerator": gpuName ?? "unknown",
            "reason": "Apple on-device AI is currently unavailable."
          ]
        }
      }
    }

    return [
      "available": false,
      "status": "unsupported",
      "engine": "none",
      "accelerator": gpuName ?? "unknown",
      "reason": "Requires iOS 26+ on Apple Intelligence hardware."
    ]
    #else
    return [
      "available": false,
      "status": "unsupported",
      "engine": "none",
      "accelerator": gpuName ?? "unknown",
      "reason": "Rebuild with Xcode 26+ (iOS 26 SDK) to enable Apple Foundation Models."
    ]
    #endif
  }
}
