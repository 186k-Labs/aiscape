// Copyright 2026 186k Labs. Licensed under the Apache License, Version 2.0.
/*
 * A small YAML reader for the files AIscape looks at: GitHub workflows, deploy specs. It reads block maps and
 * sequences, plain, quoted and block scalars (| and >), and flow [ ] and { }. Anything else (anchors, aliases, tags,
 * complex keys, tabs, multi-line quoted strings) is refused with a YamlError rather than guessed: the caller then marks
 * what depended on the file as fogged, never as locked. No third-party code, so AIscape has no supply chain of its own.
 * Keys are set with defineProperty, so a key named __proto__ is only a key.
 */

export class YamlError extends Error {
  line: number
  constructor(message: string, line: number) { super(`${message} (line ${line + 1})`); this.line = line }
}

interface Line { indent: number; text: string }

const setKey = (o: Record<string, unknown>, k: string, v: unknown) =>
  Object.defineProperty(o, k, { value: v, enumerable: true, writable: true, configurable: true })

const isSeqItem = (t: string) => t === '-' || t.startsWith('- ')

/** Cuts a trailing comment: a # at the start or after whitespace, outside quotes. */
function stripComment(s: string): string {
  let q: string | null = null
  for (let k = 0; k < s.length; k++) {
    const ch = s[k]
    if (q === '"') { if (ch === '\\') k++; else if (ch === '"') q = null; continue }
    if (q === "'") { if (ch === "'") { if (s[k + 1] === "'") k++; else q = null } continue }
    if (ch === '"' || ch === "'") { if (k === 0 || /[\s[{,:-]/.test(s[k - 1])) q = ch; continue }
    if (ch === '#' && (k === 0 || /\s/.test(s[k - 1]))) return s.slice(0, k).trimEnd()
  }
  return s.trimEnd()
}

/** Where the key's colon is: outside quotes and brackets, followed by a space or the end. -1 when there is none. */
function findColon(s: string): number {
  let q: string | null = null, depth = 0
  for (let k = 0; k < s.length; k++) {
    const ch = s[k]
    if (q === '"') { if (ch === '\\') k++; else if (ch === '"') q = null; continue }
    if (q === "'") { if (ch === "'") { if (s[k + 1] === "'") k++; else q = null } continue }
    if ((ch === '"' || ch === "'") && (k === 0 || /[\s[{,]/.test(s[k - 1]))) { q = ch; continue }
    if (ch === '[' || ch === '{') { if (k === 0 || depth > 0) depth++; continue }
    if (ch === ']' || ch === '}') { if (depth > 0) depth--; continue }
    if (ch === ':' && depth === 0 && (k + 1 === s.length || s[k + 1] === ' ')) return k
  }
  return -1
}

function typed(s: string): unknown {
  if (/^(true|True|TRUE)$/.test(s)) return true
  if (/^(false|False|FALSE)$/.test(s)) return false
  if (/^(null|Null|NULL|~)$/.test(s) || s === '') return null
  if (/^[-+]?\d+$/.test(s)) { const n = Number(s); return Number.isSafeInteger(n) ? n : s }
  if (/^[-+]?(\d+\.\d*|\.\d+)([eE][-+]?\d+)?$/.test(s)) return Number(s)
  return s
}

const ESC: Record<string, string> = { '\\': '\\', '"': '"', '/': '/', n: '\n', t: '\t', r: '\r', '0': '\0', ' ': ' ', b: '\b', e: '\x1b', a: '\x07' }

/** A quoted scalar starting at s[k]; returns the value and the index after its closing quote. */
function quoted(s: string, k: number, no: number): [string, number] {
  const qc = s[k]
  let out = ''
  for (let p = k + 1; p < s.length; p++) {
    const ch = s[p]
    if (qc === "'") {
      if (ch === "'") { if (s[p + 1] === "'") { out += "'"; p++; continue } return [out, p + 1] }
      out += ch; continue
    }
    if (ch === '"') return [out, p + 1]
    if (ch !== '\\') { out += ch; continue }
    const e = s[++p]
    if (e in ESC) { out += ESC[e]; continue }
    const len = e === 'x' ? 2 : e === 'u' ? 4 : e === 'U' ? 8 : 0
    const hex = s.slice(p + 1, p + 1 + len)
    if (!len || !/^[0-9a-fA-F]+$/.test(hex) || hex.length !== len) throw new YamlError(`unsupported escape \\${e ?? ''}`, no)
    out += String.fromCodePoint(parseInt(hex, 16)); p += len
  }
  throw new YamlError('a quoted string that goes on past its line (not supported)', no)
}

/** A flow collection or scalar starting at s[k]. */
function flow(s: string, k: number, no: number, inMap: boolean): [unknown, number] {
  while (s[k] === ' ') k++
  const ch = s[k]
  if (ch === '[') {
    const out: unknown[] = []
    k++
    for (;;) {
      while (s[k] === ' ') k++
      if (s[k] === ']') return [out, k + 1]
      const [v, n] = flow(s, k, no, false); out.push(v); k = n
      while (s[k] === ' ') k++
      if (s[k] === ',') { k++; continue }
      if (s[k] === ']') return [out, k + 1]
      throw new YamlError('a [ list that isn’t closed', no)
    }
  }
  if (ch === '{') {
    const out: Record<string, unknown> = {}
    k++
    for (;;) {
      while (s[k] === ' ') k++
      if (s[k] === '}') return [out, k + 1]
      const [key, n] = flow(s, k, no, true); k = n
      while (s[k] === ' ') k++
      let v: unknown = null
      if (s[k] === ':') { const [val, m] = flow(s, k + 1, no, false); v = val; k = m }
      setKey(out, String(key ?? ''), v)
      while (s[k] === ' ') k++
      if (s[k] === ',') { k++; continue }
      if (s[k] === '}') return [out, k + 1]
      throw new YamlError('a { map that isn’t closed', no)
    }
  }
  if (ch === '"' || ch === "'") return quoted(s, k, no)
  if (ch === '&' || ch === '*' || ch === '!') throw new YamlError('anchors, aliases and tags are not supported', no)
  let p = k
  while (p < s.length && !',[]{}'.includes(s[p]) && !(s[p] === ':' && (inMap || s[p + 1] === ' ' || p + 1 === s.length))) p++
  return [typed(s.slice(k, p).trim()), p]
}

export function parseYaml(src: string): unknown {
  const raw = src.replace(/^﻿/, '').replace(/\r\n?/g, '\n').split('\n')
  raw.forEach((l, n) => { if (/^ *\t/.test(l)) throw new YamlError('tabs for indentation are not supported', n) })
  const over = new Map<number, Line>()
  let i = 0, ended = false, started = false

  const lineAt = (j: number): Line => over.get(j) ?? (() => {
    const l = raw[j], indent = l.length - l.trimStart().length
    return { indent, text: stripComment(l.slice(indent)) }
  })()

  /** The next line with content, or -1. Skips blanks, comments and a leading document marker. */
  const next = (): number => {
    if (ended) return -1
    for (let j = i; j < raw.length; j++) {
      if (over.has(j)) return j
      const t = raw[j].trim()
      if (t === '' || t.startsWith('#')) continue
      if (/^---(\s|$)/.test(raw[j])) {
        if (raw[j].slice(3).trim() && !raw[j].slice(3).trim().startsWith('#')) throw new YamlError('content on a document marker is not supported', j)
        if (started) { ended = true; return -1 }
        i = j + 1; continue
      }
      if (/^\.\.\.(\s|$)/.test(raw[j])) { ended = true; return -1 }
      started = true
      return j
    }
    return -1
  }

  const block = (ind: number, head: string, j: number): string => {
    const m = /^([|>])([-+]?)(\d*)([-+]?)$/.exec(head)!
    const style = m[1], chomp = m[2] || m[4]
    const lines: string[] = []
    let k = j + 1, blockIndent = -1
    for (; k < raw.length; k++) {
      const l = raw[k]
      if (l.trim() === '') { lines.push(''); continue }
      const indent = l.length - l.trimStart().length
      if (blockIndent < 0) { if (indent <= ind) break; blockIndent = m[3] ? ind + Number(m[3]) : indent }
      if (indent < blockIndent) break
      lines.push(l.slice(blockIndent))
    }
    // Trailing blank lines belong to the block only for chomping; the next node starts after them either way.
    i = k
    let body = lines.join('\n')
    if (style === '>') body = body.replace(/([^\n])\n(?=[^\n ])/g, '$1 ')
    const trimmed = body.replace(/\n+$/, '')
    return chomp === '-' ? trimmed : chomp === '+' ? body + '\n' : trimmed + (trimmed ? '\n' : '')
  }

  /** A value after "key:" or "- ". Moves i past what it reads. */
  const value = (rest: string, ind: number, j: number): unknown => {
    i = j + 1
    if (rest === '') {
      const k = next()
      if (k < 0) return null
      const l = lineAt(k)
      if (l.indent > ind) return node(ind + 1)
      if (l.indent === ind && isSeqItem(l.text)) return seq(ind)
      return null
    }
    if (/^[|>][-+]?\d*[-+]?$/.test(rest)) return block(ind, rest, j)
    if (/^[&*!]/.test(rest)) throw new YamlError('anchors, aliases and tags are not supported', j)
    if (rest[0] === '[' || rest[0] === '{' || rest[0] === '"' || rest[0] === "'") {
      const [v, end] = flow(rest, 0, j, false)
      if (rest.slice(end).trim()) throw new YamlError('unexpected text after a value', j)
      return v
    }
    // A plain scalar may go on over more-indented lines: folded with spaces.
    let s = rest
    for (let k = next(); k >= 0 && lineAt(k).indent > ind; k = next()) {
      // A "key: value" can't continue a plain scalar: it is a mis-indented key, and guessing would hide it.
      if (findColon(lineAt(k).text) >= 0 || isSeqItem(lineAt(k).text)) throw new YamlError('unexpected indentation', k)
      s += ' ' + lineAt(k).text; i = k + 1
    }
    return typed(s)
  }

  const map = (ind: number): Record<string, unknown> => {
    const out: Record<string, unknown> = {}
    for (let j = next(); j >= 0; j = next()) {
      const { indent, text } = lineAt(j)
      if (indent < ind || (indent === ind && isSeqItem(text))) break
      if (indent > ind) throw new YamlError('unexpected indentation', j)
      const c = findColon(text)
      if (c < 0) throw new YamlError('expected "key: value"', j)
      let key = text.slice(0, c).trim()
      if (/^[?&*!]/.test(key)) throw new YamlError('complex keys, anchors, aliases and tags are not supported', j)
      if (key[0] === '"' || key[0] === "'") key = quoted(key, 0, j)[0]
      setKey(out, key, value(text.slice(c + 1).trim(), ind, j))
    }
    return out
  }

  const seq = (ind: number): unknown[] => {
    const out: unknown[] = []
    for (let j = next(); j >= 0; j = next()) {
      const { indent, text } = lineAt(j)
      if (indent < ind || (indent === ind && !isSeqItem(text))) break
      if (indent > ind) throw new YamlError('unexpected indentation', j)
      const after = text === '-' ? '' : text.slice(2)
      const c = after.trimStart(), inner = ind + 2 + (after.length - c.length)
      if (c === '') { out.push(value('', ind, j)); continue }
      if (isSeqItem(c) || (findColon(c) >= 0 && !/^[[{]/.test(c))) {
        // "- key: value" or "- - x": the rest of the line is the first line of a nested node at its own column.
        over.set(j, { indent: inner, text: c })
        out.push(isSeqItem(c) ? seq(inner) : map(inner))
        continue
      }
      out.push(value(c, ind, j))
    }
    return out
  }

  const node = (min: number): unknown => {
    const j = next()
    if (j < 0) return null
    const { indent, text } = lineAt(j)
    if (indent < min) return null
    if (/^[?:](\s|$)/.test(text)) throw new YamlError('complex keys are not supported', j)
    if (isSeqItem(text)) return seq(indent)
    if (findColon(text) >= 0 && !/^[[{]/.test(text)) return map(indent)
    return value(text, indent - 1, j)
  }

  const result = node(0)
  const left = next()
  if (left >= 0) throw new YamlError('unexpected content (check the indentation)', left)
  return result
}
