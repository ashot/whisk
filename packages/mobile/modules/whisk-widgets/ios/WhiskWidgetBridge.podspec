Pod::Spec.new do |s|
  s.name           = 'WhiskWidgetBridge'
  s.version        = '1.0.0'
  s.summary        = 'Hands the widget snapshot to the WhiskWidgets extension'
  s.description    = 'Writes the snapshot into the shared App Group and reloads the widget timelines.'
  s.author         = ''
  s.homepage       = 'https://whisk.email'
  s.license        = 'Apache-2.0'
  s.platforms      = { :ios => '15.1' }
  s.source         = { git: '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
  s.source_files = "**/*.swift"
end
