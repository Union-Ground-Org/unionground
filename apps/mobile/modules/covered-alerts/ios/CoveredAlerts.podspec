Pod::Spec.new do |s|
  s.name           = 'CoveredAlerts'
  s.version        = '1.0.0'
  s.summary        = 'Union Ground alerts under the app lock'
  s.description    = 'Hides an open system alert while the app is locked.'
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
