import { anchorIsValid } from '../doc/anchors.ts'
import type { Document } from '../doc/Document.ts'
import type { FlowScalar } from '../parse/cst.ts'
import type { StringifyContext } from '../stringify/stringify.ts'
import { getAliasResolveCache } from './aliasResolveCache.ts'
import { ALIAS, isAlias, isCollection, isPair, NODE_TYPE } from './identity.ts'
import type { Range } from './Node.ts'
import { NodeBase } from './Node.ts'
import type { Scalar } from './Scalar.ts'
import type { ToJSContext } from './toJS.ts'
import { toJS } from './toJS.ts'
import type { YAMLMap } from './YAMLMap.ts'
import type { YAMLSeq } from './YAMLSeq.ts'

export declare namespace Alias {
  interface Parsed extends Alias {
    range: Range
    srcToken?: FlowScalar & { type: 'alias' }
  }
}

export class Alias extends NodeBase {
  source: string

  declare anchor?: never

  constructor(source: string) {
    super()
    this.source = source
  }

  /**
   * Resolve the value of this alias within `doc`, finding the last
   * instance of the `source` anchor before this node.
   */
  resolve(
    doc: Document,
    ctx?: ToJSContext
  ): Scalar | YAMLMap | YAMLSeq | undefined {
    if (ctx?.maxAliasCount === 0)
      throw new ReferenceError('Alias resolution is disabled')

    const cache = getAliasResolveCache(doc, ctx)
    const found = cache.targets.has(this)
      ? cache.targets.get(this)
      : cache.lastAnchors.get(this.source)

    if (found && ctx) {
      const { anchors, doc, maxAliasCount } = ctx
      let data = anchors.get(found)
      if (!data) {
        // Resolve anchors for Node.prototype.toJS()
        toJS(found, null, ctx)
        data = anchors.get(found)
      }
      /* istanbul ignore if */
      if (data?.res === undefined) {
        const msg = 'This should not happen: Alias anchor was not resolved?'
        throw new ReferenceError(msg)
      }
      if (maxAliasCount >= 0) {
        data.count += 1
        if (
          data.aliasCount === 0 &&
          !data.isEmpty &&
          data.zeroCheckedAt !== cache.countVersion
        ) {
          cache.metUnsettled = false
          data.aliasCount = getAliasCount(doc, found, ctx)
          if (data.aliasCount > 0) cache.countVersion += 1
          else data.isEmpty = !cache.metUnsettled
          data.zeroCheckedAt = cache.countVersion
        }
        if (data.count * data.aliasCount > maxAliasCount) {
          const msg =
            'Excessive alias count indicates a resource exhaustion attack'
          throw new ReferenceError(msg)
        }
      }
    }

    return found
  }

  toJSON(_arg?: unknown, ctx?: ToJSContext): unknown {
    if (!ctx) return { source: this.source }
    const source = this.resolve(ctx.doc, ctx)
    if (!source) {
      const msg = `Unresolved alias (the anchor must be set before the alias): ${this.source}`
      throw new ReferenceError(msg)
    }
    return ctx.anchors.get(source)!.res
  }

  toString(
    ctx?: StringifyContext,
    _onComment?: () => void,
    _onChompKeep?: () => void
  ): string {
    const src = `*${this.source}`
    if (ctx) {
      anchorIsValid(this.source)
      if (ctx.options.verifyAliasOrder && !ctx.anchors.has(this.source)) {
        const msg = `Unresolved alias (the anchor must be set before the alias): ${this.source}`
        throw new Error(msg)
      }
      if (ctx.implicitKey) return `${src} `
    }
    return src
  }
}

Object.defineProperty(Alias.prototype, NODE_TYPE, { value: ALIAS })
Object.defineProperty(Alias.prototype, 'tag', {
  set() {
    throw new Error('Alias nodes cannot have tags')
  }
})

function getAliasCount(doc: Document, node: unknown, ctx: ToJSContext): number {
  if (isAlias(node)) {
    const cache = getAliasResolveCache(doc, ctx)
    const source = cache.targets.has(node)
      ? cache.targets.get(node)
      : cache.lastAnchors.get(node.source)
    const anchor = source && ctx.anchors.get(source)
    if (!anchor?.aliasCount && !anchor?.isEmpty) cache.metUnsettled = true
    return anchor ? anchor.count * anchor.aliasCount : 0
  } else if (isCollection(node)) {
    let count = 0
    for (const item of node.items) {
      const c = getAliasCount(doc, item, ctx)
      if (c > count) count = c
    }
    return count
  } else if (isPair(node)) {
    const kc = getAliasCount(doc, node.key, ctx)
    const vc = getAliasCount(doc, node.value, ctx)
    return Math.max(kc, vc)
  }
  return 1
}
