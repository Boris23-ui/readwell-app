require 'json'

package = JSON.parse(File.read(File.join(__dir__, '..', 'package.json')))

sim_lib = File.join(__dir__, 'prebuilt', 'simulator', 'libtinyasr.a')
dev_lib = File.join(__dir__, 'prebuilt', 'device', 'libtinyasr.a')
stub_mode = ENV['READWELL_TINYASR_STUB'] == '1'
has_prebuilt = File.exist?(sim_lib) && File.exist?(dev_lib)

Pod::Spec.new do |s|
  s.name             = 'ReadWellTinyAsr'
  s.version          = package['version']
  s.summary          = package['description']
  s.description      = package['description']
  s.license          = 'MIT'
  s.author           = 'ReadWell'
  s.homepage         = 'https://github.com/Boris23-ui/readwell-app'
  s.platforms        = {
    :ios => '15.1'
  }
  s.swift_version    = '5.9'
  s.source           = { :path => '.' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.frameworks = 'AVFoundation', 'Accelerate'
  s.libraries = 'z'

  xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }

  if has_prebuilt
    xcconfig['HEADER_SEARCH_PATHS'] = '$(inherited) "$(PODS_TARGET_SRCROOT)/../rust/tinyasr/include"'
    xcconfig['GCC_PREPROCESSOR_DEFINITIONS'] = '$(inherited) TINYASR_LINKED=1'
    xcconfig['OTHER_LDFLAGS[sdk=iphonesimulator*]'] = '$(inherited) -force_load "$(PODS_TARGET_SRCROOT)/prebuilt/simulator/libtinyasr.a"'
    xcconfig['OTHER_LDFLAGS[sdk=iphoneos*]'] = '$(inherited) -force_load "$(PODS_TARGET_SRCROOT)/prebuilt/device/libtinyasr.a"'
  elsif !stub_mode
    Pod::UI.warn '[ReadWellTinyAsr] Prebuilt libtinyasr.a missing; run `node scripts/mobile/build-tinyasr-native.mjs --platform ios` or set READWELL_TINYASR_STUB=1.'
  end

  s.pod_target_xcconfig = xcconfig
  s.source_files = '**/*.{h,m,c,swift}'
  s.public_header_files = 'TinyAsrBridge.h'
end
