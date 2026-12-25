import { stringifyString } from '../../stringify/stringifyString.ts'
import type { ScalarTag } from '../types.ts'

/** Allows for skipping the call, unless a user has replaced it */
export const resolveString = (str: string) => str

export const string: ScalarTag = {
  identify: value => typeof value === 'string',
  default: true,
  tag: 'tag:yaml.org,2002:str',
  resolve: resolveString,
  stringify(item, ctx, onComment, onChompKeep) {
    return stringifyString(
      item,
      { ...ctx, actualString: ctx.actualString ?? true },
      onComment,
      onChompKeep
    )
  }
}
