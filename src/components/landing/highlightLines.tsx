import { defaultHighlighter } from '@tanstack/highlight'
import * as React from 'react'

/** Changes how one token renders, matched by its exact text. */
type TokenMark = { className?: string; text?: string }

/**
 * Highlights code and splits it into lines, so a demo can light up or dim one
 * line at a time. The `th-*` classes take their colors from the site's
 * highlight theme, which follows light and dark mode. `marks` adds a class to
 * a token or shows different text for it, such as an underline under a type
 * error.
 */
export function highlightLines(
  source: string,
  lang: 'ts' | 'tsx' = 'tsx',
  marks: Record<string, TokenMark> = {},
): Array<Array<React.ReactNode>> {
  const lines: Array<Array<React.ReactNode>> = [[]]
  const { tokens } = defaultHighlighter.tokenize(source, { lang })

  tokens.forEach((token, tokenIndex) => {
    const mark = Object.hasOwn(marks, token.value)
      ? marks[token.value]
      : undefined
    const value = mark?.text ?? token.value
    value.split('\n').forEach((part, partIndex) => {
      if (partIndex > 0) lines.push([])
      if (!part) return
      const className = [
        token.className ? `th-${token.className}` : '',
        mark?.className ?? '',
      ]
        .filter(Boolean)
        .join(' ')
      lines[lines.length - 1].push(
        className ? (
          <span key={`${tokenIndex}:${partIndex}`} className={className}>
            {part}
          </span>
        ) : (
          part
        ),
      )
    })
  })

  return lines
}

/** Highlights a fragment of code that fits on one line. */
export function highlightInline(source: string, lang: 'ts' | 'tsx' = 'tsx') {
  return highlightLines(source, lang)[0]
}
