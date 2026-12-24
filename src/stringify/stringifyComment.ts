/**
 * Stringifies a comment.
 *
 * Empty comment lines are left empty,
 * lines consisting of a single space are replaced by `#`,
 * and all other lines are prefixed with a `#`.
 */
export const stringifyComment = (str: string) => {
  if (isSingleLine(str)) return str === ' ' ? '#' : str && `#${str}`
  return str.replace(/(^|[\r\n])(?=[^\r\n])(?: (?=[\r\n]|$))?/g, '$1#')
}

const isSingleLine = (str: string) => !str.includes('\n') && !str.includes('\r')

export function indentComment(comment: string, indent: string) {
  if (/^\n+$/.test(comment)) return comment.substring(1)
  if (!indent) return comment
  if (isSingleLine(comment) && comment[0] === '#') return indent + comment
  return comment.replace(/(^|[\r\n])(?! *(?:[\r\n]|$))/g, `$1${indent}`)
}

export const lineComment = (str: string, indent: string, comment: string) =>
  str.endsWith('\n')
    ? indentComment(comment, indent)
    : comment.includes('\n')
      ? '\n' + indentComment(comment, indent)
      : (str.endsWith(' ') ? '' : ' ') + comment
