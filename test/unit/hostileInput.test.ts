import { describe, expect, test } from 'vitest';
import * as YAML from 'yaml';

const repeat = (count: number, item: (index: number) => string): string =>
  Array.from({ length: count }, (_, index) => item(index)).join('');

const quiet = { logLevel: 'silent' } as const;

/**
 * Each case took quadratic time or worse in `yaml` 2.9.1. For the ordered map and the errors on one line, that only
 * exceeds the limit of the test at larger sizes. The exception is the case of comments after nested collections: it
 * guards the parser against scanning the comments again for each collection that it moves them out of.
 */
const cases: Record<string, (size: number) => () => unknown> = {
  'block map keys': (size) => prepareParse(repeat(size, (i) => `k${i}: 1\n`)),
  'flow map keys': (size) => prepareParse(`{${repeat(size, (i) => `k${i}: 1, `)}}`),
  'ordered map keys': (size) => prepareParse(`!!omap\n${repeat(size, (i) => `- k${i}: 1\n`)}`, { version: '1.1' }),
  'aliases to one anchor': (size) => prepareParse(`- &a x\n${repeat(size, () => '- *a\n')}`, { maxAliasCount: -1 }),
  'aliases to many anchors': (size) => prepareParse(repeat(size, (i) => `- &a${i} x\n- *a${i}\n`)),
  'aliases to a collection of aliases': (size) =>
    prepareParse(`- &b x\n- &a [${'*b,'.repeat(size)}]\n- *a\n`, { maxAliasCount: size * 4 }),
  'aliases to a collection without scalars': (size) =>
    prepareParse(`- &a [${'[],'.repeat(size)}]\n${'- *a\n'.repeat(size)}`),
  'merged aliases': (size) =>
    prepareParse(`a: &a {x: 1}\nb:\n${'  - <<: *a\n'.repeat(size)}`, { maxAliasCount: -1, merge: true }),
  'anchored collection keys': (size) =>
    prepareParse(
      repeat(size, (i) => `? [&a${i} x]\n: 1\n`),
      quiet
    ),
  'comments after nested collections': (size) => {
    const source = `${'- '.repeat(size / 4)}\n${'# x\n'.repeat(size * 4)}- 1\n`;
    return () => [...new YAML.Parser().parse(source)];
  },
  'errors on one line': (size) => () => YAML.parseDocument(`[${'@a, '.repeat(size)}]`),
  'repeated objects to write': (size) => {
    const items = Array.from({ length: size }, () => ({}));
    return () => YAML.stringify([...items, ...items]);
  },
};

describe('takes about linear time', () => {
  test.each(Object.entries(cases))(
    '%s',
    (_name, prepare) => {
      prepare(1000)();
      const baseSize = 2000;
      const factor = 8;
      const baseTime = measure(prepare(baseSize));
      const time = measure(prepare(baseSize * factor));
      // Quadratic time would be 64 times as much. The constant absorbs noise in short measurements.
      expect(time).toBeLessThan(baseTime * factor * 3 + 100);
    },
    120_000
  );
});

test('nested collection keys do not take cubic time', () => {
  const depth = 200;
  const time = measure(prepareParse(`${'[{'.repeat(depth)}a${'}]'.repeat(depth)}`, quiet));
  expect(time).toBeLessThan(500);
});

test.each([
  ['flow sequences', '[', ']'],
  ['flow maps', '{a: ', '}'],
  ['block sequences', '- ', ''],
])('rejects deeply nested %s with a parse error', (_name, open, close) => {
  for (const depth of [5000, 100_000]) {
    const source = `${open.repeat(depth)}a${close.repeat(depth)}`;
    expect(() => YAML.parse(source)).toThrow(expect.objectContaining({ code: 'RESOURCE_EXHAUSTION' }));
  }
});

test('collection keys within an unused value keep the values of aliases and anchors', () => {
  const source = '? {[a]: 1, &x {[c]: 1}: 2}\n: *x\n';
  const [value] = Object.values(YAML.parse(source, quiet));
  expect(value).toEqual({ '[ c ]': 1 });
  const anchored: unknown[] = [];
  YAML.parseDocument('? &x {[a]: 1}\n: 2\n', quiet).toJS({ onAnchor: (anchor) => anchored.push(anchor) });
  expect(anchored).toEqual([{ '[ a ]': 1 }]);
});

test('duplicate keys are still found', () => {
  expect(errorCodesOf('a: 1\nb: 2\n"a": 3\n')).toEqual(['DUPLICATE_KEY']);
  expect(errorCodesOf('{1: a, 0x1: b, null: c, ~: d}')).toEqual(['DUPLICATE_KEY', 'DUPLICATE_KEY']);
  expect(errorCodesOf('1: a\n"1": b\n.nan: c\n.NaN: d\n[a]: e\n[a]: f\n')).toEqual([]);
});

function errorCodesOf(source: string): string[] {
  return YAML.parseDocument(source).errors.map((error) => error.code);
}

function prepareParse(
  source: string,
  options?: YAML.ParseOptions & YAML.DocumentOptions & YAML.SchemaOptions & YAML.ToJSOptions
): () => unknown {
  return () => YAML.parse(source, options);
}

function measure(run: () => unknown): number {
  let best = Infinity;
  for (let i = 0; i < 3; i++) {
    // CPU time does not depend on the other processes of the machine.
    const start = process.cpuUsage();
    run();
    const { system, user } = process.cpuUsage(start);
    best = Math.min(best, (system + user) / 1000);
  }
  return best;
}
