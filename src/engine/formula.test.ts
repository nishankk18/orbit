import { describe, expect, it } from 'vitest';

import { compile, evaluate, formulaRefs, FormulaError, parseFormula, toDisplayExpression, toStoredExpression } from './formula';

const NOW = new Date('2026-10-08T15:00:00Z');
const run = (src: string, values: Record<string, unknown> = {}) => {
  const ast = compile(src);
  if (ast instanceof FormulaError) throw ast;
  return evaluate(ast, (id) => (values[id] ?? null) as never, NOW);
};

describe('formula language', () => {
  it('does arithmetic with precedence', () => {
    expect(run('1 + 2 * 3')).toBe(7);
    expect(run('(1 + 2) * 3')).toBe(9);
    expect(run('2 ^ 3 ^ 2')).toBe(512);
    expect(run('-4 + 10 % 3')).toBe(-3);
    expect(run('10 / 0')).toBeNull();
  });

  it('reads fields', () => {
    expect(run('{budget} * (100 - {progress}) / 100', { budget: 4000, progress: 40 })).toBe(2400);
    expect(run('{missing} + 1')).toBeNull();
  });

  it('compares and branches', () => {
    expect(run('IF({x} > 5, "big", "small")', { x: 9 })).toBe('big');
    expect(run('{x} >= 5 AND {x} < 10', { x: 5 })).toBe(true);
    expect(run('NOT({x} = 1) || false', { x: 1 })).toBe(false);
    expect(run('"a" <> "b"')).toBe(true);
    expect(run('IFBLANK({x}, "none")')).toBe('none');
  });

  it('handles text', () => {
    expect(run('CONCAT(UPPER(LEFT({t}, 1)), "-", LEN({t}))', { t: 'orbit' })).toBe('O-5');
    expect(run('"Hello " & {name}', { name: 'Sam' })).toBe('Hello Sam');
    expect(run('CONTAINS({t}, "BIT")', { t: 'orbit' })).toBe(true);
  });

  it('handles dates', () => {
    const due = new Date('2026-10-20T00:00:00Z');
    expect(run('DAYS({due}, TODAY())', { due })).toBe(12);
    expect(run('{due} - 5', { due })).toEqual(new Date('2026-10-15T00:00:00Z'));
    expect(run('DATEADD({due}, 1, "month")', { due })).toEqual(new Date('2026-11-20T00:00:00Z'));
    expect(run('WEEKDAY({due})', { due })).toBe(2);
  });

  it('aggregates arguments', () => {
    expect(run('SUM(1, {a}, 3)', { a: 2 })).toBe(6);
    expect(run('AVG(2, 4)')).toBe(3);
    expect(run('MAX({a}, {b})', { a: 2 })).toBe(2);
    expect(run('ROUND(3.14159, 2)')).toBe(3.14);
  });

  it('reports mistakes clearly', () => {
    expect(() => parseFormula('1 +')).toThrow(FormulaError);
    expect(() => parseFormula('budget * 2')).toThrow(/braces/);
    expect(() => parseFormula('IF(1, 2')).toThrow(/Missing \)/);
    expect(compile('(')).toBeInstanceOf(FormulaError);
  });

  it('lists references and converts between names and ids', () => {
    expect([...formulaRefs(parseFormula('{a} + IF({b}, {c}, 1)'))]).toEqual(['a', 'b', 'c']);
    const fields = [{ id: 'f1', name: 'Budget' }, { id: 'f2', name: 'Progress' }];
    const stored = toStoredExpression('{budget} * {Progress}', fields);
    expect(stored).toBe('{f1} * {f2}');
    expect(toDisplayExpression(stored, fields)).toBe('{Budget} * {Progress}');
  });
});
