import AVFoundation
import ExpoModulesCore
import Foundation

internal struct SpeakOptionsRecord: Record {
  @Field
  var text: String = ""

  @Field
  var rate: Double?

  @Field
  var pitch: Double?

  @Field
  var language: String?

  @Field
  var utteranceId: String?
}

private final class SpeechDelegate: NSObject, AVSpeechSynthesizerDelegate {
  weak var module: ReadWellSpeechModule?
  private var utteranceIds: [ObjectIdentifier: String] = [:]

  func register(utterance: AVSpeechUtterance, id: String) {
    utteranceIds[ObjectIdentifier(utterance)] = id
  }

  func clear() {
    utteranceIds.removeAll()
  }

  func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
    let key = ObjectIdentifier(utterance)
    guard let id = utteranceIds.removeValue(forKey: key) else {
      return
    }
    module?.sendEvent("onSpeechDone", ["utteranceId": id])
    if !synthesizer.isSpeaking && !synthesizer.isPaused {
      try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }
  }

  func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance) {
    // Intentional cancellation: remove tracking entry silently without emitting done/error.
    utteranceIds.removeValue(forKey: ObjectIdentifier(utterance))
  }
}

public class ReadWellSpeechModule: Module {
  private let synthesizer = AVSpeechSynthesizer()
  private let delegate = SpeechDelegate()
  private var isDelegateAttached = false

  private func ensureDelegateAttached() {
    guard !isDelegateAttached else { return }
    delegate.module = self
    synthesizer.delegate = delegate
    isDelegateAttached = true
  }

  private func mapNormalizedRate(_ rawRate: Double?) -> Float {
    let defaultRate = Double(AVSpeechUtteranceDefaultSpeechRate)
    let minRate = Double(AVSpeechUtteranceMinimumSpeechRate)
    let maxRate = Double(AVSpeechUtteranceMaximumSpeechRate)

    guard let raw = rawRate, raw.isFinite else {
      return AVSpeechUtteranceDefaultSpeechRate
    }

    let clamped = max(0.5, min(2.0, raw))
    let mapped: Double
    if clamped <= 1.0 {
      mapped = defaultRate * clamped
    } else {
      mapped = defaultRate + (clamped - 1.0) * (maxRate - defaultRate)
    }
    return Float(max(minRate, min(maxRate, mapped)))
  }

  public func definition() -> ModuleDefinition {
    Name("ReadWellSpeech")

    Events("onSpeechDone", "onSpeechError")

    Function("isAvailable") { () -> Bool in
      return true
    }

    AsyncFunction("speak") { (options: SpeakOptionsRecord, promise: Promise) in
      let trimmedText = options.text.trimmingCharacters(in: .whitespacesAndNewlines)
      guard !trimmedText.isEmpty else {
        promise.resolve("")
        return
      }

      let requestedId = options.utteranceId?.trimmingCharacters(in: .whitespacesAndNewlines)
      let utteranceId = (requestedId?.isEmpty == false) ? requestedId! : UUID().uuidString
      let mappedRate = self.mapNormalizedRate(options.rate)
      let pitchMultiplier: Float = {
        guard let rawPitch = options.pitch, rawPitch.isFinite else { return 1.0 }
        return Float(max(0.5, min(2.0, rawPitch)))
      }()
      let trimmedLanguage = options.language?.trimmingCharacters(in: .whitespacesAndNewlines)

      DispatchQueue.main.async { [weak self] in
        guard let self = self else {
          promise.resolve(utteranceId)
          return
        }

        self.ensureDelegateAttached()

        do {
          let audioSession = AVAudioSession.sharedInstance()
          try audioSession.setCategory(.playback, mode: .spokenAudio, options: [.duckOthers])
          try audioSession.setActive(true, options: [])
        } catch {
          // Non-fatal: continue attempting synthesis with current audio session.
        }

        if self.synthesizer.isSpeaking || self.synthesizer.isPaused {
          self.synthesizer.stopSpeaking(at: .immediate)
        }

        let utterance = AVSpeechUtterance(string: trimmedText)
        utterance.rate = mappedRate
        utterance.pitchMultiplier = pitchMultiplier
        if let language = trimmedLanguage, !language.isEmpty {
          utterance.voice = AVSpeechSynthesisVoice(language: language)
        }

        self.delegate.register(utterance: utterance, id: utteranceId)
        self.synthesizer.speak(utterance)
        promise.resolve(utteranceId)
      }
    }

    AsyncFunction("stop") { (promise: Promise) in
      DispatchQueue.main.async { [weak self] in
        guard let self = self else {
          promise.resolve(nil)
          return
        }
        if self.synthesizer.isSpeaking || self.synthesizer.isPaused {
          self.synthesizer.stopSpeaking(at: .immediate)
        }
        self.delegate.clear()
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        promise.resolve(nil)
      }
    }

    AsyncFunction("isSpeaking") { (promise: Promise) in
      DispatchQueue.main.async { [weak self] in
        promise.resolve(self?.synthesizer.isSpeaking ?? false)
      }
    }

    OnDestroy {
      let cleanup = { [weak self] in
        guard let self = self else { return }
        if self.synthesizer.isSpeaking || self.synthesizer.isPaused {
          self.synthesizer.stopSpeaking(at: .immediate)
        }
        self.delegate.clear()
        self.synthesizer.delegate = nil
        self.isDelegateAttached = false
      }
      if Thread.isMainThread {
        cleanup()
      } else {
        DispatchQueue.main.async(execute: cleanup)
      }
    }
  }
}
