# Security

## What counts

AIscape reads repositories that may be hostile, so these are security problems, not just bugs:

- A way to make AIscape run code from the repository it scans, or have git run a command the repository names.
- A way to write into the terminal (escape codes) or into the map (HTML or script) through a file, job or step name.
- A way to make any output (terminal, JSON or map) show a key, or open a `.env` file that isn't committed.
- A way to make it read outside the folder, or send anything anywhere other than what the README lists.
- A way to make an open door report as locked.

## Reporting

Please use GitHub's private reporting: the **Security** tab of this repository, then **Report a vulnerability**. Don't
open a public issue or pull request for it.

Include the files that cause it (the smallest repository you can make) and, if you can, a test in the style of
`test/attacks.test.ts`. Every hole that gets fixed becomes a test there, so it stays fixed.

This is a small project. We'll acknowledge a report within a week and tell you what we decide.

## Supported versions

Only the latest release.
