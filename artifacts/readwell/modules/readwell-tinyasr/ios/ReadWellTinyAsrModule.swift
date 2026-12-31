import AVFoundation
import CryptoKit
import ExpoModulesCore
import Foundation

internal struct ModelArchiveSpecRecord: Record {
  @Field var id: String = ""
  @Field var url: String = ""
  @Field var fileName: String = ""
  @Field var sha256: String = ""
  @Field var compressedBytes: Double = 0
}

internal struct PrepareModelOptionsRecord: Record {
  @Field var model: ModelArchiveSpecRecord = ModelArchiveSpecRecord()
  @Field var vad: ModelArchiveSpecRecord = ModelArchiveSpecRecord()
}

internal struct StartSessionOptionsRecord: Record {
  @Field var sessionId: String = ""
  @Field var modelFileName: String = ""
  @Field var vadFileName: String = ""
  @Field var language: String = "en"
  @Field var beam: Int? = 4
  @Field var contextTitle: String?
  @Field var contextDescription: String?
  @Field var contextCaption: String?
  @Field var contextScore: Double? = 1.5
}

public class ReadWellTinyAsrModule: Module {
  private let asrQueue = DispatchQueue(label: "com.readwell.tinyasr.inference", qos: .userInitiated)
  private let downloadQueue = DispatchQueue(label: "com.readwell.tinyasr.download", qos: .utility)

  private var loadedModels: UnsafeMutableRawPointer?
  private var loadedModelKey: String?
  private var activeSession: UnsafeMutableRawPointer?
  private var activeSessionId: String?

  private var audioEngine: AVAudioEngine?
  private var activeDownloadTask: URLSessionDownloadTask?
  private var downloadCancelled = false

  private func cacheDirectory() throws -> URL {
    let base = try FileManager.default.url(
      for: .applicationSupportDirectory,
      in: .userDomainMask,
      appropriateFor: nil,
      create: true
    )
    var dir = base.appendingPathComponent("tinyasr", isDirectory: true)
    if !FileManager.default.fileExists(atPath: dir.path) {
      try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    }
    var values = URLResourceValues()
    values.isExcludedFromBackup = true
    try? dir.setResourceValues(values)
    return dir
  }

  private func sanitizeFileName(_ name: String) throws -> String {
    let clean = name.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !clean.isEmpty, !clean.contains("/"), !clean.contains("\\"), !clean.contains("..") else {
      throw NSError(domain: "ReadWellTinyAsr", code: 1, userInfo: [NSLocalizedDescriptionKey: "Invalid model file name: \(name)"])
    }
    return clean
  }

  private func isCached(fileName: String) -> Bool {
    guard let dir = try? cacheDirectory(), let safe = try? sanitizeFileName(fileName) else {
      return false
    }
    let dataUrl = dir.appendingPathComponent(safe)
    let shaUrl = dir.appendingPathComponent("\(safe).sha256")
    guard let attrs = try? FileManager.default.attributesOfItem(atPath: dataUrl.path),
          let size = attrs[.size] as? NSNumber else {
      return false
    }
    return size.int64Value > 0 && FileManager.default.fileExists(atPath: shaUrl.path)
  }

  private func permissionStatus() -> String {
    switch AVAudioSession.sharedInstance().recordPermission {
    case .granted:
      return "granted"
    case .denied:
      return "denied"
    case .undetermined:
      return "undetermined"
    @unknown default:
      return "undetermined"
    }
  }

  private func sha256HexOfFile(_ fileUrl: URL) throws -> String {
    let handle = try FileHandle(forReadingFrom: fileUrl)
    defer { try? handle.close() }
    var hasher = SHA256()
    while autoreleasepool(invoking: {
      let chunk = handle.readData(ofLength: 64 * 1024)
      guard !chunk.isEmpty else { return false }
      hasher.update(data: chunk)
      return true
    }) {}
    return hasher.finalize().map { String(format: "%02x", $0) }.joined()
  }

  private func downloadAndExtract(
    spec: ModelArchiveSpecRecord,
    baseProgress: Double,
    weight: Double
  ) throws {
    let dir = try cacheDirectory()
    let safe = try sanitizeFileName(spec.fileName)
    let targetUrl = dir.appendingPathComponent(safe)
    let shaUrl = dir.appendingPathComponent("\(safe).sha256")
    let expectedSha = spec.sha256.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()

    if FileManager.default.fileExists(atPath: targetUrl.path),
       let existingSha = try? String(contentsOf: shaUrl, encoding: .utf8).trimmingCharacters(in: .whitespacesAndNewlines).lowercased(),
       existingSha == expectedSha {
      return
    }

    guard let url = URL(string: spec.url) else {
      throw NSError(domain: "ReadWellTinyAsr", code: 2, userInfo: [NSLocalizedDescriptionKey: "Invalid model URL."])
    }

    let gzPartUrl = dir.appendingPathComponent("\(safe).gz.part")
    let outPartUrl = dir.appendingPathComponent("\(safe).part")
    try? FileManager.default.removeItem(at: gzPartUrl)
    try? FileManager.default.removeItem(at: outPartUrl)

    let totalBytes = max(1, Int64(spec.compressedBytes))
    let semaphore = DispatchSemaphore(value: 0)
    var downloadError: Error?
    var tempFileUrl: URL?

    let config = URLSessionConfiguration.ephemeral
    config.timeoutIntervalForRequest = 30
    config.timeoutIntervalForResource = 300

    let delegate = DownloadProgressDelegate { [weak self] written, expected in
      let denom = expected > 0 ? expected : totalBytes
      let frac = min(1.0, max(0.0, Double(written) / Double(denom)))
      self?.sendEvent("onModelDownloadProgress", [
        "modelId": spec.id,
        "phase": "downloading",
        "bytesDownloaded": written,
        "totalBytes": denom,
        "progress": min(0.99, baseProgress + frac * weight * 0.85),
      ])
    }

    let session = URLSession(configuration: config, delegate: delegate, delegateQueue: nil)
    let task = session.downloadTask(with: url) { localUrl, response, error in
      if let error = error {
        downloadError = error
      } else if let http = response as? HTTPURLResponse, !(200...299).contains(http.statusCode) {
        downloadError = NSError(
          domain: "ReadWellTinyAsr",
          code: http.statusCode,
          userInfo: [NSLocalizedDescriptionKey: "Model download failed (HTTP \(http.statusCode))."]
        )
      } else if let localUrl = localUrl {
        do {
          try FileManager.default.moveItem(at: localUrl, to: gzPartUrl)
          tempFileUrl = gzPartUrl
        } catch {
          downloadError = error
        }
      }
      semaphore.signal()
    }
    activeDownloadTask = task
    task.resume()
    semaphore.wait()
    activeDownloadTask = nil
    session.invalidateAndCancel()

    if downloadCancelled {
      try? FileManager.default.removeItem(at: gzPartUrl)
      throw NSError(domain: "ReadWellTinyAsr", code: NSUserCancelledError, userInfo: [NSLocalizedDescriptionKey: "Model download cancelled."])
    }
    if let err = downloadError {
      try? FileManager.default.removeItem(at: gzPartUrl)
      throw err
    }
    guard let downloadedGz = tempFileUrl else {
      throw NSError(domain: "ReadWellTinyAsr", code: 3, userInfo: [NSLocalizedDescriptionKey: "Downloaded archive missing."])
    }

    defer {
      try? FileManager.default.removeItem(at: downloadedGz)
    }

    sendEvent("onModelDownloadProgress", [
      "modelId": spec.id,
      "phase": "verifying",
      "bytesDownloaded": totalBytes,
      "totalBytes": totalBytes,
      "progress": min(0.99, baseProgress + weight * 0.9),
    ])

    let actualSha = try sha256HexOfFile(downloadedGz)
    guard actualSha == expectedSha else {
      throw NSError(
        domain: "ReadWellTinyAsr",
        code: 4,
        userInfo: [NSLocalizedDescriptionKey: "Checksum mismatch for \(spec.id)."]
      )
    }

    sendEvent("onModelDownloadProgress", [
      "modelId": spec.id,
      "phase": "extracting",
      "bytesDownloaded": totalBytes,
      "totalBytes": totalBytes,
      "progress": min(0.99, baseProgress + weight * 0.95),
    ])

    let gunzipOk = downloadedGz.path.withCString { srcPtr in
      outPartUrl.path.withCString { dstPtr in
        rw_gunzip_file(srcPtr, dstPtr)
      }
    }
    guard gunzipOk == 1 else {
      try? FileManager.default.removeItem(at: outPartUrl)
      throw NSError(
        domain: "ReadWellTinyAsr",
        code: 5,
        userInfo: [NSLocalizedDescriptionKey: "Failed to decompress \(spec.fileName)."]
      )
    }

    try? FileManager.default.removeItem(at: targetUrl)
    try FileManager.default.moveItem(at: outPartUrl, to: targetUrl)
    try actualSha.write(to: shaUrl, atomically: true, encoding: .utf8)
  }

  private func stopAudioEngine() {
    if let engine = audioEngine {
      engine.inputNode.removeTap(onBus: 0)
      engine.stop()
      audioEngine = nil
    }
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
  }

  public func definition() -> ModuleDefinition {
    Name("ReadWellTinyAsr")

    Events("onModelDownloadProgress", "onAsrEvents", "onAsrLevel", "onAsrError")

    AsyncFunction("getCapabilities") { (promise: Promise) in
      let linked = rw_tinyasr_is_linked()
      promise.resolve([
        "available": linked,
        "linkedNativeEngine": linked,
        "reason": linked ? NSNull() : "TinyASR native library was not linked in this build.",
      ])
    }

    AsyncFunction("getMicrophonePermission") { (promise: Promise) in
      promise.resolve(self.permissionStatus())
    }

    AsyncFunction("requestMicrophonePermission") { (promise: Promise) in
      AVAudioSession.sharedInstance().requestRecordPermission { granted in
        promise.resolve(granted ? "granted" : "denied")
      }
    }

    AsyncFunction("getModelStatus") { (modelFileName: String, vadFileName: String, promise: Promise) in
      let modelCached = self.isCached(fileName: modelFileName)
      let vadCached = self.isCached(fileName: vadFileName)
      promise.resolve([
        "ready": modelCached && vadCached,
        "modelCached": modelCached,
        "vadCached": vadCached,
      ])
    }

    AsyncFunction("prepareModel") { (options: PrepareModelOptionsRecord, promise: Promise) in
      self.downloadCancelled = false
      self.downloadQueue.async {
        do {
          let vadNeeds = !self.isCached(fileName: options.vad.fileName)
          let modelNeeds = !self.isCached(fileName: options.model.fileName)
          let vadWeight = (vadNeeds && modelNeeds) ? 0.1 : (vadNeeds ? 1.0 : 0.0)
          let modelWeight = modelNeeds ? (1.0 - vadWeight) : 0.0

          if vadNeeds {
            try self.downloadAndExtract(spec: options.vad, baseProgress: 0.0, weight: vadWeight)
          }
          if modelNeeds {
            try self.downloadAndExtract(spec: options.model, baseProgress: vadWeight, weight: modelWeight)
          }

          self.sendEvent("onModelDownloadProgress", [
            "modelId": options.model.id,
            "phase": "ready",
            "bytesDownloaded": Int64(options.model.compressedBytes),
            "totalBytes": Int64(options.model.compressedBytes),
            "progress": 1.0,
          ])
          promise.resolve(["ready": true, "modelCached": true, "vadCached": true])
        } catch {
          let nsErr = error as NSError
          let code = nsErr.code == NSUserCancelledError ? "DOWNLOAD_CANCELLED" : "DOWNLOAD_FAILED"
          promise.reject(code, error.localizedDescription)
        }
      }
    }

    AsyncFunction("cancelModelDownload") { (promise: Promise) in
      self.downloadCancelled = true
      self.activeDownloadTask?.cancel()
      promise.resolve(nil)
    }

    AsyncFunction("deleteCachedModels") { (promise: Promise) in
      self.asrQueue.async {
        self.stopAudioEngine()
        if let s = self.activeSession {
          rw_tinyasr_session_free(s)
          self.activeSession = nil
          self.activeSessionId = nil
        }
        if let m = self.loadedModels {
          rw_tinyasr_free_models(m)
          self.loadedModels = nil
          self.loadedModelKey = nil
        }
        if let dir = try? self.cacheDirectory(),
           let items = try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil) {
          for item in items {
            try? FileManager.default.removeItem(at: item)
          }
        }
        promise.resolve(nil)
      }
    }

    AsyncFunction("startSession") { (options: StartSessionOptionsRecord, promise: Promise) in
      guard rw_tinyasr_is_linked() else {
        promise.reject("TINYASR_UNAVAILABLE", "TinyASR native library is not linked in this build.")
        return
      }
      guard self.permissionStatus() == "granted" else {
        promise.reject("MIC_PERMISSION_DENIED", "Microphone permission is required.")
        return
      }

      self.asrQueue.async {
        do {
          let dir = try self.cacheDirectory()
          let modelUrl = dir.appendingPathComponent(try self.sanitizeFileName(options.modelFileName))
          let vadUrl = dir.appendingPathComponent(try self.sanitizeFileName(options.vadFileName))
          guard FileManager.default.fileExists(atPath: modelUrl.path),
                FileManager.default.fileExists(atPath: vadUrl.path) else {
            promise.reject("MODEL_NOT_CACHED", "Speech model files are not downloaded yet.")
            return
          }

          self.stopAudioEngine()
          if let old = self.activeSession {
            rw_tinyasr_session_free(old)
            self.activeSession = nil
            self.activeSessionId = nil
          }

          let key = "\(modelUrl.path)|\(vadUrl.path)"
          if self.loadedModels == nil || self.loadedModelKey != key {
            if let oldModels = self.loadedModels {
              rw_tinyasr_free_models(oldModels)
              self.loadedModels = nil
              self.loadedModelKey = nil
            }
            var errBuf = [CChar](repeating: 0, count: 512)
            let loaded = modelUrl.path.withCString { asrPtr in
              vadUrl.path.withCString { vadPtr in
                rw_tinyasr_load_models(asrPtr, vadPtr, &errBuf, errBuf.count)
              }
            }
            guard let modelsPtr = loaded else {
              let reason = String(cString: errBuf)
              throw NSError(domain: "ReadWellTinyAsr", code: 6, userInfo: [NSLocalizedDescriptionKey: reason.isEmpty ? "Failed to load model." : reason])
            }
            self.loadedModels = modelsPtr
            self.loadedModelKey = key
          }

          var errBuf = [CChar](repeating: 0, count: 512)
          let beam = UInt32(max(1, options.beam ?? 4))
          let score = Float(options.contextScore ?? 1.5)
          let sessionPtr = options.language.withCString { langPtr -> UnsafeMutableRawPointer? in
            let call = { (t: UnsafePointer<CChar>?, d: UnsafePointer<CChar>?, c: UnsafePointer<CChar>?) in
              rw_tinyasr_session_new(self.loadedModels, langPtr, beam, t, d, c, score, &errBuf, errBuf.count)
            }
            let title = options.contextTitle
            let desc = options.contextDescription
            let caption = options.contextCaption
            if let title = title, let desc = desc, let caption = caption {
              return title.withCString { tp in desc.withCString { dp in caption.withCString { cp in call(tp, dp, cp) } } }
            } else if let title = title {
              return title.withCString { tp in call(tp, nil, nil) }
            } else {
              return call(nil, nil, nil)
            }
          }
          guard let newSession = sessionPtr else {
            let reason = String(cString: errBuf)
            throw NSError(domain: "ReadWellTinyAsr", code: 7, userInfo: [NSLocalizedDescriptionKey: reason.isEmpty ? "Failed to start session." : reason])
          }

          self.activeSession = newSession
          self.activeSessionId = options.sessionId

          let audioSession = AVAudioSession.sharedInstance()
          try audioSession.setCategory(.playAndRecord, mode: .measurement, options: [.defaultToSpeaker, .allowBluetooth])
          try audioSession.setActive(true)

          let engine = AVAudioEngine()
          let inputNode = engine.inputNode
          let inputFormat = inputNode.outputFormat(forBus: 0)
          guard let targetFormat = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: 16_000, channels: 1, interleaved: false),
                let converter = AVAudioConverter(from: inputFormat, to: targetFormat) else {
            throw NSError(domain: "ReadWellTinyAsr", code: 8, userInfo: [NSLocalizedDescriptionKey: "Failed to configure 16 kHz audio converter."])
          }

          let sessionId = options.sessionId
          inputNode.installTap(onBus: 0, bufferSize: 4096, format: inputFormat) { [weak self] buffer, _ in
            guard let self = self else { return }
            let ratio = targetFormat.sampleRate / max(1.0, inputFormat.sampleRate)
            let capacity = AVAudioFrameCount(max(1, Int(Double(buffer.frameLength) * ratio) + 32))
            guard let outBuffer = AVAudioPCMBuffer(pcmFormat: targetFormat, frameCapacity: capacity) else { return }

            var error: NSError?
            var consumed = false
            converter.convert(to: outBuffer, error: &error) { _, outStatus in
              if consumed {
                outStatus.pointee = .noDataNow
                return nil
              }
              consumed = true
              outStatus.pointee = .haveData
              return buffer
            }
            guard error == nil, outBuffer.frameLength > 0, let channelData = outBuffer.floatChannelData?[0] else { return }
            let count = Int(outBuffer.frameLength)
            let samples = Array(UnsafeBufferPointer(start: channelData, count: count))

            var sumSq = 0.0
            for s in samples { sumSq += Double(s * s) }
            let level = min(1.0, sqrt(sumSq / Double(count)) * 3.5)
            self.sendEvent("onAsrLevel", ["sessionId": sessionId, "level": level])

            self.asrQueue.async {
              guard self.activeSessionId == sessionId, let active = self.activeSession else { return }
              let jsonStr = samples.withUnsafeBufferPointer { buf -> String in
                guard let base = buf.baseAddress else { return "[]" }
                if let cPtr = rw_tinyasr_session_push(active, base, buf.count) {
                  return String(cString: cPtr)
                }
                return "[]"
              }
              if !jsonStr.isEmpty && jsonStr != "[]" {
                self.sendEvent("onAsrEvents", ["sessionId": sessionId, "eventsJson": jsonStr])
              }
            }
          }

          engine.prepare()
          try engine.start()
          self.audioEngine = engine
          promise.resolve(nil)
        } catch {
          self.stopAudioEngine()
          if let s = self.activeSession {
            rw_tinyasr_session_free(s)
            self.activeSession = nil
            self.activeSessionId = nil
          }
          self.sendEvent("onAsrError", [
            "sessionId": options.sessionId,
            "code": "SESSION_START_FAILED",
            "message": error.localizedDescription,
          ])
          promise.reject("SESSION_START_FAILED", error.localizedDescription)
        }
      }
    }

    AsyncFunction("stopSession") { (sessionId: String, promise: Promise) in
      self.asrQueue.async {
        self.stopAudioEngine()
        guard self.activeSessionId == sessionId, let active = self.activeSession else {
          promise.resolve("[]")
          return
        }
        let finalJson: String
        if let cPtr = rw_tinyasr_session_finish(active) {
          finalJson = String(cString: cPtr)
        } else {
          finalJson = "[]"
        }
        rw_tinyasr_session_free(active)
        self.activeSession = nil
        self.activeSessionId = nil
        promise.resolve(finalJson)
      }
    }

    AsyncFunction("cancelSession") { (sessionId: String, promise: Promise) in
      self.asrQueue.async {
        if self.activeSessionId == nil || self.activeSessionId == sessionId {
          self.stopAudioEngine()
          if let active = self.activeSession {
            rw_tinyasr_session_free(active)
            self.activeSession = nil
            self.activeSessionId = nil
          }
        }
        promise.resolve(nil)
      }
    }

    OnDestroy {
      self.downloadCancelled = true
      self.activeDownloadTask?.cancel()
      self.stopAudioEngine()
      self.asrQueue.sync {
        if let active = self.activeSession {
          rw_tinyasr_session_free(active)
          self.activeSession = nil
          self.activeSessionId = nil
        }
        if let m = self.loadedModels {
          rw_tinyasr_free_models(m)
          self.loadedModels = nil
          self.loadedModelKey = nil
        }
      }
    }
  }
}

private final class DownloadProgressDelegate: NSObject, URLSessionDownloadDelegate {
  private let onProgress: (Int64, Int64) -> Void
  private var lastEmit: CFAbsoluteTime = 0

  init(onProgress: @escaping (Int64, Int64) -> Void) {
    self.onProgress = onProgress
  }

  func urlSession(
    _ session: URLSession,
    downloadTask: URLSessionDownloadTask,
    didWriteData bytesWritten: Int64,
    totalBytesWritten: Int64,
    totalBytesExpectedToWrite: Int64
  ) {
    let now = CFAbsoluteTimeGetCurrent()
    if now - lastEmit >= 0.1 {
      lastEmit = now
      onProgress(totalBytesWritten, totalBytesExpectedToWrite)
    }
  }

  func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didFinishDownloadingTo location: URL) {
    // Handled via completion handler in URLSession.downloadTask(with:completionHandler:)
  }
}
