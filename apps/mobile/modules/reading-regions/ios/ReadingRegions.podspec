Pod::Spec.new do |s|
  s.name           = 'ReadingRegions'
  s.version        = '1.0.0'
  s.summary        = 'Union Ground scene geometry'
  s.description    = 'Tracks active occlusions and display divisions for the iPhone app.'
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
