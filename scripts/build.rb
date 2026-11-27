# One build step. Run from the tool folder:
#   ruby scripts/build.rb        → build everything
#   ruby scripts/build.rb test   → build, then run all tests
#
#  1. Copies the dummy data this tool needs into data/
#  2. Builds preview/standalone.html (opens by double-click, no server)
#  3. Builds apps-script/WordScan.gs (one paste-ready file for Google Sheets)
#  4. (test) runs the tests with macOS's built-in JavaScript engine (no install needed)
require 'json'
require 'fileutils'
Encoding.default_external = Encoding::UTF_8
Encoding.default_internal = Encoding::UTF_8

root = File.expand_path('..', __dir__)
shared = File.expand_path('../data/clean', root)
path = ->(rel) { File.join(root, rel) }

# 1. Data
FileUtils.mkdir_p(path.('data'))
%w[search_terms_daily negative_keywords dim_campaigns targets_monthly].each do |f|
  src = File.join(shared, "#{f}.csv")
  FileUtils.cp(src, path.("data/#{f}.csv")) if File.exist?(src)
end

# 2. Standalone preview
csv = ->(f) { File.read(path.("data/#{f}.csv")) }
data_js = 'window.WORDSCAN_DATA = ' + JSON.generate(
  'searchTerms' => csv.('search_terms_daily'), 'negatives' => csv.('negative_keywords'),
  'campaigns' => csv.('dim_campaigns'), 'targets' => csv.('targets_monthly')
) + ";\n"
File.write(path.('preview/data.js'), data_js)
safe = ->(s) { s.gsub('</', '<\/') }
page = File.read(path.('preview/index.html'))
{
  '../src/settings.js' => 'src/settings.js', '../src/core.js' => 'src/core.js', '../src/layout.js' => 'src/layout.js',
  'data.js' => 'preview/data.js', 'preview.js' => 'preview/preview.js'
}.each do |ref, file|
  page = page.sub(%(<script src="#{ref}"></script>)) { "<script>\n#{safe.(File.read(path.(file)))}\n</script>" }
end
File.write(path.('preview/standalone.html'), page)
File.write(path.('index.html'), page)   # the page Vercel serves (same file, at the root)

# Paste-ready files are plain ASCII: every special character (₹, emojis, dashes) is written as a \uXXXX escape,
# so copying and pasting can never garble it. JavaScript turns the escapes back into the same characters.
ascii = lambda do |s|
  s.gsub(/[^\x00-\x7F]/) do |ch|
    cp = ch.ord
    if cp > 0xFFFF
      cp -= 0x10000
      format('\u%04X\u%04X', 0xD800 + (cp >> 10), 0xDC00 + (cp & 0x3FF))
    else
      format('\u%04X', cp)
    end
  end
end

# 3. Paste-ready Apps Script
gs = "// Search-term word scan - paste this whole file into Extensions > Apps Script (Code.gs).\n" \
     "// Built by scripts/build.rb from src/ and apps-script/Sheet.js. Do not edit here.\n\n"
%w[src/settings.js src/core.js src/layout.js apps-script/Sheet.js].each { |f| gs << File.read(path.(f)) << "\n" }
File.write(path.('apps-script/WordScan.gs'), ascii.(gs))

# 3b. Paste-ready Google Ads Script (same core and sheet writer, plus the GAQL reader)
ads = "// Search-term word scan - Google Ads Script. Paste this whole file into Tools > Bulk actions > Scripts.\n" \
      "// Fill CONFIG near the end of the file (search for \"var CONFIG\"). Built by scripts/build.rb; do not edit here.\n\n"
%w[src/settings.js src/core.js src/layout.js apps-script/Sheet.js google-ads-script/ads.js].each { |f| ads << File.read(path.(f)) << "\n" }
File.write(path.('google-ads-script/word_scan_ads_script.js'), ascii.(ads))

puts 'Built: data/, index.html + preview/standalone.html, apps-script/WordScan.gs, google-ads-script/word_scan_ads_script.js'

# 4. Tests
if ARGV.include?('test')
  jsc = '/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc'
  Dir.chdir(root) do
    base = [jsc, 'src/settings.js', 'src/core.js', 'src/layout.js']
    runs = [base + ['tests/tests.js'], base + ['apps-script/Sheet.js', 'tests/sheet_writer_test.js'],
            base + ['apps-script/Sheet.js', 'google-ads-script/ads.js', 'tests/ads_script_test.js'],
            # the exact paste-ready files, too
            [jsc, 'apps-script/WordScan.gs', 'tests/sheet_writer_test.js'],
            [jsc, 'google-ads-script/word_scan_ads_script.js', 'tests/ads_script_test.js']]
    ok = runs.all? do |cmd|
      out = IO.popen(cmd, err: [:child, :out], &:read)
      puts out
      $?.success? && !out.include?('FAIL') && !out.include?('Exception')
    end
    puts(ok ? 'ALL TESTS PASS' : 'SOME TESTS FAILED')
    exit(ok ? 0 : 1)
  end
end
