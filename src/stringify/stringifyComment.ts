/**
 * Stringifies a comment.
 *
 * Empty comment lines are left empty,
 * lines consisting of a single space are replaced by `#`,
 * and all other lines are prefixed with a `#`.
 */
export const stringifyComment = (str: string) => {
  if (isSingleLine(str)) return str === ' ' ? '#' : str && `#${str}`
  return hasOnlyLineFeeds(str)
    ? str.replace(/^(?!$)(?: $)?/gm, '#')
    : str.replace(/(^|[\r\n])(?=[^\r\n])(?: (?=[\r\n]|$))?/g, '$1#')
}

const isSingleLine = (str: string) => !str.includes('\n') && !str.includes('\r')

// With the `m` flag, which makes a RegExp faster here, `^` and `$` match at each
// of these characters, but only the first one breaks lines in YAML
const hasOnlyLineFeeds = (str: string) =>
  !str.includes('\r') && !str.includes('\u2028') && !str.includes('\u2029')

export function indentComment(comment: string, indent: string) {
  if (comment[0] === '\n' && /^\n+$/.test(comment)) return comment.substring(1)
  if (!indent) return comment
  if (comment[0] === '#' && isSingleLine(comment)) return indent + comment
  return hasOnlyLineFeeds(comment)
    ? comment.replace(/^(?! *$)/gm, indent)
    : comment.replace(/(^|[\r\n])(?! *(?:[\r\n]|$))/g, `$1${indent}`)
}

export const lineComment = (str: string, indent: string, comment: string) =>
  str.endsWith('\n')
    ? indentComment(comment, indent)
    : comment.includes('\n')
      ? '\n' + indentComment(comment, indent)
      : (str.endsWith(' ') ? '' : ' ') + comment
