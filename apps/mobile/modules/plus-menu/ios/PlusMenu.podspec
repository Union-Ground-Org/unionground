Pod::Spec.new do |s|
  s.name           = 'PlusMenu'
  s.version        = '1.0.0'
  s.summary        = 'Union Ground phone + button with the system menu'
  s.description    = 'A button for the iOS 26 tab bar accessory whose tap opens the system menu of things to add (record #13762).'
  s.author         = 'Union Ground'
  s.homepage       = 'https://unionground.org'
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { :git => '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
  }

  s.source_files = '**/*.{h,m,mm,swift}'
end
