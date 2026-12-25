import { isScalar, SCALAR } from '../nodes/identity.ts'
import { Scalar } from '../nodes/Scalar.ts'
import type { BlockScalar, FlowScalar, SourceToken } from '../parse/cst.ts'
import { CHUNK_LENGTH, copyString } from '../parse/lexer.ts'
import { resolveString } from '../schema/common/string.ts'
import type { Schema } from '../schema/Schema.ts'
import { mayMatchBuiltinTag } from '../schema/tags.ts'
import type { CollectionTag, ScalarTag } from '../schema/types.ts'
import type { ComposeContext } from './compose-node.ts'
import type { ComposeErrorHandler } from './composer.ts'
import { resolveBlockScalar } from './resolve-block-scalar.ts'
import { resolveFlowScalar } from './resolve-flow-scalar.ts'

export function composeScalar(
  ctx: ComposeContext,
  token: FlowScalar | BlockScalar,
  tagToken: SourceToken | null,
  onError: ComposeErrorHandler
) {
  const resolved =
    token.type === 'block-scalar'
      ? resolveBlockScalar(ctx, token, onError)
      : resolveFlowScalar(token, ctx.options.strict, onError)
  const { type, comment, range } = resolved
  let { value } = resolved
  // The value may consist of slices that keep a much longer token in memory
  if (token.source.length - value.length > CHUNK_LENGTH)
    value = copyString(value)

  const tagName = tagToken ? resolveTagName(ctx, tagToken, onError) : null

  let tag: ScalarTag
  if (ctx.options.stringKeys && ctx.atKey) {
    tag = ctx.schema[SCALAR]
  } else if (tagName)
    tag = findScalarTagByName(ctx.schema, value, tagName, tagToken!, onError)
  else if (token.type === 'scalar')
    tag = findScalarTagByTest(ctx, value, token, onError)
  else tag = ctx.schema[SCALAR]

  const scalar =
    tag === ctx.schema[SCALAR] && tag.resolve === resolveString
      ? new Scalar<unknown>(value)
      : resolveScalar(ctx, tag, value, tagToken ?? token, onError)
  scalar.range = range
  scalar.source = value
  if (type) scalar.type = type
  if (tagName) scalar.tag = tagName
  if (tag.format) scalar.format = tag.format
  if (comment) scalar.comment = comment

  return scalar as Scalar.Parsed
}

// These are separate functions, as the closures in them would otherwise make
// each call of their callers slower.

export function resolveTagName(
  { directives }: ComposeContext,
  tagToken: SourceToken,
  onError: ComposeErrorHandler
) {
  return directives.tagName(tagToken.source, msg =>
    onError(tagToken, 'TAG_RESOLVE_FAILED', msg)
  )
}

function resolveScalar(
  { options }: ComposeContext,
  tag: ScalarTag,
  value: string,
  token: FlowScalar | BlockScalar | SourceToken,
  onError: ComposeErrorHandler
): Scalar {
  try {
    const res = tag.resolve(
      value,
      msg => onError(token, 'TAG_RESOLVE_FAILED', msg),
      options
    )
    return isScalar(res) ? res : new Scalar(res)
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error)
    onError(token, 'TAG_RESOLVE_FAILED', msg)
    return new Scalar(value)
  }
}

function findScalarTagByName(
  schema: Schema,
  value: string,
  tagName: string,
  tagToken: SourceToken,
  onError: ComposeErrorHandler
) {
  if (tagName === '!') return schema[SCALAR] // non-specific tag
  const matchWithTest: ScalarTag[] = []
  for (const tag of schema.tags) {
    if (!tag.collection && tag.tag === tagName) {
      if (tag.default && tag.test) matchWithTest.push(tag)
      else return tag
    }
  }
  for (const tag of matchWithTest) if (tag.test?.test(value)) return tag
  const kt = schema.knownTags[tagName]
  if (kt && !kt.collection) {
    // Ensure that the known tag is available for stringifying,
    // but does not get used by default.
    schema.tags.push(Object.assign({}, kt, { default: false, test: undefined }))
    return kt
  }
  onError(
    tagToken,
    'TAG_RESOLVE_FAILED',
    `Unresolved tag: ${tagName}`,
    tagName !== 'tag:yaml.org,2002:str'
  )
  return schema[SCALAR]
}

function findScalarTagByTest(
  { atKey, directives, onlyBuiltinTests, schema }: ComposeContext,
  value: string,
  token: FlowScalar,
  onError: ComposeErrorHandler
) {
  if (!schema.compat && onlyBuiltinTests && !mayMatchBuiltinTag(value))
    return schema[SCALAR]

  const tag =
    (schema.tags.find(
      tag =>
        (tag.default === true || (atKey && tag.default === 'key')) &&
        tag.test?.test(value)
    ) as ScalarTag) || schema[SCALAR]

  if (schema.compat) {
    const compat = findCompatTag(schema.compat, value) ?? schema[SCALAR]
    if (tag.tag !== compat.tag) {
      const ts = directives.tagString(tag.tag)
      const cs = directives.tagString(compat.tag)
      const msg = `Value may be parsed as either ${ts} or ${cs}`
      onError(token, 'TAG_RESOLVE_FAILED', msg, true)
    }
  }

  return tag
}

/** Finds the tag of a plain scalar without a tag in the compatible schema. */
export function findCompatTag(
  compat: ReadonlyArray<CollectionTag | ScalarTag>,
  value: string
) {
  return compat.find(tag => tag.default && tag.test?.test(value))
}
