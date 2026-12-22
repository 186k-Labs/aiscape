# Red team

AIscape is tested against the repository it scans: every attack below is a test in test/attacks.test.ts, and each
defence was broken on purpose to check its test fails (a mutation check) before release.

| Attack | Defence | Mutation caught |
|---|---|---|
| package.json scripts, and a .git/config naming fsmonitor, hooksPath and pager commands | git runs with those settings off; nothing is installed or run | fsmonitor left on: 1 test fails |
| Escape codes in job and file names (clearing the screen, fake links) | control characters are removed from all repository text before printing | no cleaning: 1 test fails |
| HTML and script in workflow file names, job names and step names | every value escaped; CSP allows no script or network | < > not escaped: 1 test fails |
| A link from the repository to a key file outside it | links are never followed | (covered by the walk and read checks) |
| Keys making their way into output | findings carry kind and line only, never the key | checked on terminal, JSON and map |
| .env files beside the code | listed by name, never opened (found by this test: the folder walk used to open them) | fixed 2026-12-22 |
| YAML built to break parsers (aliases, deep nesting, tabs, unclosed brackets) | refused, and the door is fogged, never locked | |
| Placeholder private keys in setup guides | a key header needs a real key body after it | check off: 1 test fails |
| A job that checks who commented | still fogged, never locked: it reads others' words | gate always true: 2 tests fail |
| Agent settings that deny reading .env files | only a matching Read() rule locks the door | deny always true: 3 tests fail |
| Secrets handed to a later step of the same job | any step after branch code ran counts | later steps ignored: 3 tests fail |
