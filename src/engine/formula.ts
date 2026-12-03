/**
 * Formula fields. A small, safe expression language (no eval): a tokenizer, a Pratt parser and a
 * tree-walking evaluator.
 *
 *   {Budget} * (100 - {Progress}) / 100
 *   IF({Due date} < TODAY(), "Late", "On track")
 *   DAYS({Due date}, {Start date})
 *   CONCAT(UPPER(LEFT({Title}, 1)), " – ", {Customer})
 *
 * Stored expressions reference fields by id ({8c0f…}) so renaming a field never breaks a formula;
 * the editor shows names and converts with toStoredExpression / toDisplayExpression.
 */

export type FormulaValue = number | string | boolean | Date | null;

type Token =
  | { t: 'num'; v: number }
  | { t: 'str'; v: string }
  | { t: 'ref'; v: string }
  | { t: 'ident'; v: string }
  | { t: 'op'; v: string }
  | { t: 'lparen' }
  | { t: 'rparen' }
  | { t: 'comma' }
  | { t: 'eof' };

export type Ast =
  | { k: 'num'; v: number }
  | { k: 'str'; v: string }
  | { k: 'bool'; v: boolean }
  | { k: 'ref'; id: string }
  | { k: 'unary'; op: string; arg: Ast }
  | { k: 'binary'; op: string; left: Ast; right: Ast }
  | { k: 'call'; name: string; args: Ast[] };

export class FormulaError extends Error {}

function tokenize(src: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i]!;
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    if (/[0-9.]/.test(c)) {
      const m = /^\d*\.?\d+(?:e[+-]?\d+)?/i.exec(src.slice(i));
      if (!m) throw new FormulaError(`Unexpected "${c}"`);
      out.push({ t: 'num', v: Number(m[0]) });
      i += m[0].length;
      continue;
    }
    if (c === '"' || c === "'") {
      let j = i + 1;
      let s = '';
      while (j < src.length && src[j] !== c) {
        if (src[j] === '\\' && j + 1 < src.length) {
          s += src[j + 1];
          j += 2;
        } else s += src[j++];
      }
      if (j >= src.length) throw new FormulaError('Unclosed text');
      out.push({ t: 'str', v: s });
      i = j + 1;
      continue;
    }
    if (c === '{') {
      const j = src.indexOf('}', i);
      if (j < 0) throw new FormulaError('Unclosed field reference');
      out.push({ t: 'ref', v: src.slice(i + 1, j).trim() });
      i = j + 1;
      continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i))!;
      out.push({ t: 'ident', v: m[0] });
      i += m[0].length;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (['<=', '>=', '!=', '<>', '==', '&&', '||'].includes(two)) {
      out.push({ t: 'op', v: two === '<>' ? '!=' : two === '==' ? '=' : two });
      i += 2;
      continue;
    }
    if ('+-*/%^<>=!&'.includes(c)) {
      out.push({ t: 'op', v: c });
      i++;
      continue;
    }
    if (c === '(') out.push({ t: 'lparen' });
    else if (c === ')') out.push({ t: 'rparen' });
    else if (c === ',') out.push({ t: 'comma' });
    else throw new FormulaError(`Unexpected "${c}"`);
    i++;
  }
  out.push({ t: 'eof' });
  return out;
}

const BINARY: Record<string, [number, 'l' | 'r']> = {
  '||': [1, 'l'],
  '&&': [2, 'l'],
  '=': [3, 'l'],
  '!=': [3, 'l'],
  '<': [4, 'l'],
  '<=': [4, 'l'],
  '>': [4, 'l'],
  '>=': [4, 'l'],
  '&': [5, 'l'],
  '+': [6, 'l'],
  '-': [6, 'l'],
  '*': [7, 'l'],
  '/': [7, 'l'],
  '%': [7, 'l'],
  '^': [9, 'r'],
};

export function parseFormula(src: string): Ast {
  const tokens = tokenize(src);
  let pos = 0;
  const peek = () => tokens[pos]!;
  const next = () => tokens[pos++]!;

  function primary(): Ast {
    const tok = next();
    switch (tok.t) {
      case 'num':
        return { k: 'num', v: tok.v };
      case 'str':
        return { k: 'str', v: tok.v };
      case 'ref':
        return { k: 'ref', id: tok.v };
      case 'lparen': {
        const e = expr(0);
        if (next().t !== 'rparen') throw new FormulaError('Missing )');
        return e;
      }
      case 'op':
        if (tok.v === '-' || tok.v === '!' || tok.v === '+') return { k: 'unary', op: tok.v, arg: expr(8) };
        throw new FormulaError(`Unexpected "${tok.v}"`);
      case 'ident': {
        const upper = tok.v.toUpperCase();
        if (upper === 'TRUE' || upper === 'FALSE') return { k: 'bool', v: upper === 'TRUE' };
        if (upper === 'NOT' && peek().t !== 'lparen') return { k: 'unary', op: '!', arg: expr(8) };
        if (peek().t !== 'lparen') throw new FormulaError(`Unknown name "${tok.v}". Put field names in {braces}.`);
        next();
        const args: Ast[] = [];
        if (peek().t !== 'rparen') {
          for (;;) {
            args.push(expr(0));
            if (peek().t === 'comma') {
              next();
              continue;
            }
            break;
          }
        }
        if (next().t !== 'rparen') throw new FormulaError(`Missing ) after ${tok.v}(`);
        return { k: 'call', name: upper, args };
      }
      default:
        throw new FormulaError('Incomplete formula');
    }
  }

  function expr(minPrec: number): Ast {
    let left = primary();
    for (;;) {
      const tok = peek();
      let op: string | null = null;
      if (tok.t === 'op' && BINARY[tok.v]) op = tok.v;
      else if (tok.t === 'ident' && ['AND', 'OR'].includes(tok.v.toUpperCase())) op = tok.v.toUpperCase() === 'AND' ? '&&' : '||';
      if (!op) break;
      const [prec, assoc] = BINARY[op]!;
      if (prec < minPrec) break;
      next();
      const right = expr(assoc === 'l' ? prec + 1 : prec);
      left = { k: 'binary', op, left, right };
    }
    return left;
  }

  const ast = expr(0);
  if (peek().t !== 'eof') throw new FormulaError('Unexpected text after the formula');
  return ast;
}

/** Every field id an expression reads. */
export function formulaRefs(ast: Ast, out = new Set<string>()): Set<string> {
  switch (ast.k) {
    case 'ref':
      out.add(ast.id);
      break;
    case 'unary':
      formulaRefs(ast.arg, out);
      break;
    case 'binary':
      formulaRefs(ast.left, out);
      formulaRefs(ast.right, out);
      break;
    case 'call':
      ast.args.forEach((a) => formulaRefs(a, out));
      break;
  }
  return out;
}

const MS_DAY = 86_400_000;

const isBlank = (v: FormulaValue) => v === null || v === '' || (typeof v === 'number' && Number.isNaN(v));

function num(v: FormulaValue): number | null {
  if (v === null || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (v instanceof Date) return v.getTime();
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function str(v: FormulaValue): string {
  if (v === null) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'number') return String(Math.round(v * 1e10) / 1e10);
  return String(v);
}

function truthy(v: FormulaValue): boolean {
  if (v === null || v === '' || v === 0 || v === false) return false;
  return true;
}

function date(v: FormulaValue): Date | null {
  if (v instanceof Date) return v;
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v)) {
    const d = new Date(v.length === 10 ? `${v}T00:00:00Z` : v);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

function compare(a: FormulaValue, b: FormulaValue): number | null {
  if (a instanceof Date || b instanceof Date) {
    const da = date(a);
    const db = date(b);
    if (!da || !db) return null;
    return da.getTime() - db.getTime();
  }
  if (typeof a === 'string' && typeof b === 'string') return a.localeCompare(b);
  const na = num(a);
  const nb = num(b);
  if (na === null || nb === null) return null;
  return na - nb;
}

type Resolver = (id: string) => FormulaValue;

const FUNCTIONS: Record<string, (args: FormulaValue[], now: Date) => FormulaValue> = {
  IF: ([c, a, b]) => (truthy(c ?? null) ? (a ?? null) : (b ?? null)),
  AND: (args) => args.every(truthy),
  OR: (args) => args.some(truthy),
  NOT: ([a]) => !truthy(a ?? null),
  EMPTY: ([a]) => isBlank(a ?? null),
  COALESCE: (args) => args.find((a) => !isBlank(a)) ?? null,
  IFBLANK: ([a, b]) => (isBlank(a ?? null) ? (b ?? null) : (a ?? null)),
  ROUND: ([a, d]) => {
    const n = num(a ?? null);
    if (n === null) return null;
    const p = 10 ** (num(d ?? null) ?? 0);
    return Math.round(n * p) / p;
  },
  FLOOR: ([a]) => (num(a ?? null) === null ? null : Math.floor(num(a!)!)),
  CEIL: ([a]) => (num(a ?? null) === null ? null : Math.ceil(num(a!)!)),
  ABS: ([a]) => (num(a ?? null) === null ? null : Math.abs(num(a!)!)),
  SQRT: ([a]) => (num(a ?? null) === null ? null : Math.sqrt(num(a!)!)),
  POW: ([a, b]) => (num(a ?? null) === null || num(b ?? null) === null ? null : num(a!)! ** num(b!)!),
  MIN: (args) => {
    const ns = args.map(num).filter((n): n is number => n !== null);
    return ns.length ? Math.min(...ns) : null;
  },
  MAX: (args) => {
    const ns = args.map(num).filter((n): n is number => n !== null);
    return ns.length ? Math.max(...ns) : null;
  },
  SUM: (args) => args.map(num).reduce<number>((s, n) => s + (n ?? 0), 0),
  AVG: (args) => {
    const ns = args.map(num).filter((n): n is number => n !== null);
    return ns.length ? ns.reduce((s, n) => s + n, 0) / ns.length : null;
  },
  CONCAT: (args) => args.map(str).join(''),
  LEN: ([a]) => str(a ?? null).length,
  UPPER: ([a]) => str(a ?? null).toUpperCase(),
  LOWER: ([a]) => str(a ?? null).toLowerCase(),
  TRIM: ([a]) => str(a ?? null).trim(),
  LEFT: ([a, n]) => str(a ?? null).slice(0, num(n ?? null) ?? 1),
  RIGHT: ([a, n]) => {
    const s = str(a ?? null);
    return s.slice(Math.max(0, s.length - (num(n ?? null) ?? 1)));
  },
  CONTAINS: ([a, b]) => str(a ?? null).toLowerCase().includes(str(b ?? null).toLowerCase()),
  REPLACE: ([a, b, c]) => str(a ?? null).split(str(b ?? null)).join(str(c ?? null)),
  TEXT: ([a]) => str(a ?? null),
  NUMBER: ([a]) => num(a ?? null),
  TODAY: (_args, now) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())),
  NOW: (_args, now) => now,
  DAYS: ([a, b]) => {
    const da = date(a ?? null);
    const db = date(b ?? null);
    if (!da || !db) return null;
    return Math.round((da.getTime() - db.getTime()) / MS_DAY);
  },
  DATEADD: ([d, n, unit]) => {
    const base = date(d ?? null);
    const amount = num(n ?? null);
    if (!base || amount === null) return null;
    const u = str(unit ?? 'days').toLowerCase();
    const out = new Date(base);
    if (u.startsWith('week')) out.setUTCDate(out.getUTCDate() + amount * 7);
    else if (u.startsWith('month')) out.setUTCMonth(out.getUTCMonth() + amount);
    else if (u.startsWith('year')) out.setUTCFullYear(out.getUTCFullYear() + amount);
    else if (u.startsWith('hour')) out.setTime(out.getTime() + amount * 3_600_000);
    else out.setUTCDate(out.getUTCDate() + amount);
    return out;
  },
  YEAR: ([d]) => date(d ?? null)?.getUTCFullYear() ?? null,
  MONTH: ([d]) => {
    const x = date(d ?? null);
    return x ? x.getUTCMonth() + 1 : null;
  },
  DAY: ([d]) => date(d ?? null)?.getUTCDate() ?? null,
  WEEKDAY: ([d]) => {
    const x = date(d ?? null);
    if (!x) return null;
    const w = x.getUTCDay();
    return w === 0 ? 7 : w;
  },
};

export const FORMULA_FUNCTIONS = Object.keys(FUNCTIONS).sort();

export function evaluate(ast: Ast, resolve: Resolver, now: Date): FormulaValue {
  switch (ast.k) {
    case 'num':
      return ast.v;
    case 'str':
      return ast.v;
    case 'bool':
      return ast.v;
    case 'ref':
      return resolve(ast.id);
    case 'unary': {
      const v = evaluate(ast.arg, resolve, now);
      if (ast.op === '!') return !truthy(v);
      const n = num(v);
      if (n === null) return null;
      return ast.op === '-' ? -n : n;
    }
    case 'binary': {
      if (ast.op === '&&') return truthy(evaluate(ast.left, resolve, now)) && truthy(evaluate(ast.right, resolve, now));
      if (ast.op === '||') return truthy(evaluate(ast.left, resolve, now)) || truthy(evaluate(ast.right, resolve, now));
      const l = evaluate(ast.left, resolve, now);
      const r = evaluate(ast.right, resolve, now);
      switch (ast.op) {
        case '&':
          return str(l) + str(r);
        case '=':
          return isBlank(l) && isBlank(r) ? true : compare(l, r) === 0;
        case '!=':
          return isBlank(l) && isBlank(r) ? false : compare(l, r) !== 0;
        case '<':
        case '<=':
        case '>':
        case '>=': {
          const c = compare(l, r);
          if (c === null) return null;
          return ast.op === '<' ? c < 0 : ast.op === '<=' ? c <= 0 : ast.op === '>' ? c > 0 : c >= 0;
        }
      }
      // Date arithmetic: date + days, date - days, date - date (days).
      const dl = l instanceof Date ? l : null;
      const dr = r instanceof Date ? r : null;
      if (dl && dr && ast.op === '-') return Math.round((dl.getTime() - dr.getTime()) / MS_DAY);
      if (dl && !dr && (ast.op === '+' || ast.op === '-')) {
        const n = num(r);
        if (n === null) return null;
        return new Date(dl.getTime() + (ast.op === '+' ? n : -n) * MS_DAY);
      }
      if (ast.op === '+' && (typeof l === 'string' || typeof r === 'string') && (num(l) === null || num(r) === null)) {
        return str(l) + str(r);
      }
      const a = num(l);
      const b = num(r);
      if (a === null || b === null) return null;
      switch (ast.op) {
        case '+':
          return a + b;
        case '-':
          return a - b;
        case '*':
          return a * b;
        case '/':
          return b === 0 ? null : a / b;
        case '%':
          return b === 0 ? null : a % b;
        case '^':
          return a ** b;
      }
      return null;
    }
    case 'call': {
      const fn = FUNCTIONS[ast.name];
      if (!fn) throw new FormulaError(`Unknown function ${ast.name}()`);
      if (ast.name === 'IF') {
        const [c, a, b] = ast.args;
        return truthy(c ? evaluate(c, resolve, now) : null) ? (a ? evaluate(a, resolve, now) : null) : b ? evaluate(b, resolve, now) : null;
      }
      return fn(
        ast.args.map((a) => evaluate(a, resolve, now)),
        now,
      );
    }
  }
}

const compiled = new Map<string, Ast | FormulaError>();

/** Parse once per expression; a broken expression is cached as its error. */
export function compile(expression: string): Ast | FormulaError {
  let hit = compiled.get(expression);
  if (!hit) {
    try {
      hit = parseFormula(expression);
    } catch (e) {
      hit = e instanceof FormulaError ? e : new FormulaError(String(e));
    }
    compiled.set(expression, hit);
  }
  return hit;
}

/** {Field name} → {field-id}, for saving what someone typed. */
export function toStoredExpression(display: string, fields: { id: string; name: string }[]): string {
  return display.replace(/\{([^}]+)\}/g, (whole, name: string) => {
    const f = fields.find((x) => x.name.trim().toLowerCase() === name.trim().toLowerCase()) ?? fields.find((x) => x.id === name.trim());
    return f ? `{${f.id}}` : whole;
  });
}

/** {field-id} → {Field name}, for editing. */
export function toDisplayExpression(stored: string, fields: { id: string; name: string }[]): string {
  return stored.replace(/\{([^}]+)\}/g, (whole, id: string) => {
    const f = fields.find((x) => x.id === id.trim());
    return f ? `{${f.name}}` : whole;
  });
}
