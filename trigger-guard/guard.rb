# Fails when a workflow that names a model key also runs on an event an outsider can start.
# A fork's pull request never sees secrets under `pull_request`; under these events it would.
require "yaml"

OUTSIDER_EVENTS = %w[pull_request_target issue_comment issues pull_request_review
                     pull_request_review_comment discussion discussion_comment workflow_run].freeze
KEY = /CLAUDE_CODE_OAUTH_TOKEN|ANTHROPIC_API_KEY/

files = Dir[".github/workflows/*.{yml,yaml}"].sort
abort "::error::No workflow found in .github/workflows. Check the repository out before this step." if files.empty?

bad = files.flat_map do |file|
  source = File.read(file, encoding: "UTF-8")
  next [] unless source.match?(KEY)

  workflow = YAML.safe_load(source, aliases: true) || {}
  on = workflow.key?("on") ? workflow["on"] : workflow[true] # YAML 1.1 reads a bare `on` key as true
  events = on.is_a?(Hash) ? on.keys : Array(on)
  (events.map(&:to_s) & OUTSIDER_EVENTS).map do |event|
    "::error file=#{file}::`#{event}` lets an outsider start a run that holds the Claude token"
  end
end

puts bad
puts "No workflow with a Claude token runs on an outsider's event (#{files.size} read)." if bad.empty?
exit(bad.empty? ? 0 : 1)
