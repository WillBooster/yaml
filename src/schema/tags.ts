import { isCollection } from '../nodes/identity.ts'
import type { Node } from '../nodes/Node.ts'
import type { SchemaOptions } from '../options.ts'
import { map } from './common/map.ts'
import { nullTag } from './common/null.ts'
import { seq } from './common/seq.ts'
import { string } from './common/string.ts'
import { boolTag } from './core/bool.ts'
import { float, floatExp, floatNaN } from './core/float.ts'
import { int, intHex, intOct } from './core/int.ts'
import { schema as core } from './core/schema.ts'
import { schema as json } from './json/schema.ts'
import type { CollectionTag, ScalarTag } from './types.ts'
import { binary } from './yaml-1.1/binary.ts'
import { merge } from './yaml-1.1/merge.ts'
import { omap } from './yaml-1.1/omap.ts'
import { pairs } from './yaml-1.1/pairs.ts'
import { schema as yaml11 } from './yaml-1.1/schema.ts'
import { set } from './yaml-1.1/set.ts'
import { floatTime, intTime, timestamp } from './yaml-1.1/timestamp.ts'

const schemas = new Map<string, Array<CollectionTag | ScalarTag>>([
  ['core', core],
  ['failsafe', [map, seq, string]],
  ['json', json],
  ['yaml11', yaml11],
  ['yaml-1.1', yaml11]
])

// Users may edit built-in tags, or use a part of one in a tag of their own
const builtinTags: ReadonlyMap<
  CollectionTag | ScalarTag,
  Pick<CollectionTag | ScalarTag, 'resolve' | 'stringify' | 'tag'>
> = new Map(
  Array.from(schemas.values())
    .flat()
    .map(tag => [
      tag,
      { resolve: tag.resolve, stringify: tag.stringify, tag: tag.tag }
    ])
)

/** @returns `true` if `str` is a value that the built-in `tag` left as it was, since it can't resolve it */
export function isUnresolvedBy(tag: CollectionTag | ScalarTag, str: string) {
  const builtin = builtinTags.get(tag)
  return (
    builtin !== undefined &&
    builtin.resolve === tag.resolve &&
    builtin.stringify === tag.stringify &&
    builtin.tag === tag.tag &&
    tag.test?.test(str) === false
  )
}

// Users may replace the test of a built-in tag
const builtinTests = new Set(
  [...core, ...yaml11, merge].map(tag => tag.default && tag.test)
)

const builtinWriters = new Set<unknown>(
  [...core, ...json, ...yaml11, merge].flatMap(
    (tag: CollectionTag | ScalarTag) => [
      tag.stringify,
      (tag.nodeClass as { prototype: object } | undefined)?.prototype.toString
    ]
  )
)

/** @returns `true` if `node` is written by custom code, which may write any YAML */
export const hasCustomWriter = (tag: CollectionTag | ScalarTag, node: Node) =>
  tag.stringify
    ? !builtinWriters.has(tag.stringify)
    : isCollection(node) && !builtinWriters.has(node.toString)

/** @returns `true` if no custom code writes a scalar with one of the `tags` */
export const hasOnlyBuiltinWriters = (tags: Array<CollectionTag | ScalarTag>) =>
  tags.every(tag => !tag.stringify || builtinWriters.has(tag.stringify))

/** @returns `true` if `mayMatchBuiltinTag()` covers the tests of all `tags` */
export const hasOnlyBuiltinTests = (tags: Array<CollectionTag | ScalarTag>) =>
  tags.every(tag => !tag.default || !tag.test || builtinTests.has(tag.test))

/**
 * A single check to avoid testing most strings with each of the tags.
 *
 * @returns `false` only if `str` matches no test of a tag in the core and
 *   YAML 1.1 schemas; `true` does not mean that it matches one
 */
export const mayMatchBuiltinTag = (str: string) =>
  /^(?:$|[-+.0-9~<]|[fFnNoOtTyY][a-zA-Z]{0,4}$)/.test(str)

const tagsByName = {
  binary,
  bool: boolTag,
  float,
  floatExp,
  floatNaN,
  floatTime,
  int,
  intHex,
  intOct,
  intTime,
  map,
  merge,
  null: nullTag,
  omap,
  pairs,
  seq,
  set,
  timestamp
}

export type TagId = keyof typeof tagsByName

export type Tags = Array<ScalarTag | CollectionTag | TagId>

export const coreKnownTags = {
  'tag:yaml.org,2002:binary': binary,
  'tag:yaml.org,2002:merge': merge,
  'tag:yaml.org,2002:omap': omap,
  'tag:yaml.org,2002:pairs': pairs,
  'tag:yaml.org,2002:set': set,
  'tag:yaml.org,2002:timestamp': timestamp
}

export function getTags(
  customTags: SchemaOptions['customTags'] | undefined,
  schemaName: string,
  addMergeTag?: boolean
) {
  const schemaTags = schemas.get(schemaName)
  if (schemaTags && !customTags) {
    return addMergeTag && !schemaTags.includes(merge)
      ? schemaTags.concat(merge)
      : schemaTags.slice()
  }

  let tags: Tags | undefined = schemaTags
  if (!tags) {
    if (Array.isArray(customTags)) tags = []
    else {
      const keys = Array.from(schemas.keys())
        .filter(key => key !== 'yaml11')
        .map(key => JSON.stringify(key))
        .join(', ')
      throw new Error(
        `Unknown schema "${schemaName}"; use one of ${keys} or define customTags array`
      )
    }
  }

  if (Array.isArray(customTags)) {
    for (const tag of customTags) tags = tags.concat(tag)
  } else if (typeof customTags === 'function') {
    tags = customTags(tags.slice())
  }
  if (addMergeTag) tags = tags.concat(merge)

  return tags.reduce<(CollectionTag | ScalarTag)[]>((tags, tag) => {
    const tagObj = typeof tag === 'string' ? tagsByName[tag] : tag
    if (!tagObj) {
      const tagName = JSON.stringify(tag)
      const keys = Object.keys(tagsByName)
        .map(key => JSON.stringify(key))
        .join(', ')
      throw new Error(`Unknown custom tag ${tagName}; use one of ${keys}`)
    }
    if (!tags.includes(tagObj)) tags.push(tagObj)
    return tags
  }, [])
}
