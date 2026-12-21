require 'json'

package = JSON.parse(File.read(File.join(__dir__, '..', 'package.json')))

Pod::Spec.new do |s|
  s.name           = 'ReadWellLocalAI'
  s.version        = package['version']
  s.summary        = package['description']
  s.description    = package['description']
  s.license        = 'MIT'
  s.author         = 'ReadWell'
  s.homepage       = 'https://github.com/Boris23-ui/readwell-app'
  s.platforms      = {
    :ios => '15.1'
  }
  s.swift_version  = '5.9'
  s.source         = { :path => '.' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  # Swift automatically weak-links FoundationModels when compiled with Xcode 26+
  # (via `#if canImport(FoundationModels)` and `#available(iOS 26.0, *)`) while
  # remaining buildable on older Xcode SDKs and runnable on iOS 15.1+.
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }

  s.source_files = '**/*.{h,m,swift}'
end
