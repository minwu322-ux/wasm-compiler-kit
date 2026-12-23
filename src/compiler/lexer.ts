export type TokenKind = 'number' | 'identifier' | 'keyword' | 'operator' | 'punctuation' | 'eof';
export interface Token {
  readonly kind: TokenKind;
  readonly value: string;
  readonly offset: number;
}
const keywords = new Set([
  'let',
  'fn',
  'if',
  'else',
  'while',
  'return',
  'i32',
  'f64',
  'true',
  'false',
]);
export function lex(source: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < source.length) {
    const c = source[i]!;
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    if (c === '/' && source[i + 1] === '/') {
      while (i < source.length && source[i] !== '\n') i++;
      continue;
    }
    const start = i;
    if (/[0-9]/.test(c)) {
      i++;
      while (i < source.length && /[0-9.]/.test(source[i]!)) i++;
      out.push({ kind: 'number', value: source.slice(start, i), offset: start });
      continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      i++;
      while (i < source.length && /[A-Za-z0-9_]/.test(source[i]!)) i++;
      const value = source.slice(start, i);
      out.push({ kind: keywords.has(value) ? 'keyword' : 'identifier', value, offset: start });
      continue;
    }
    const op = ['==', '!=', '<=', '>=', '&&', '||', '->'].find((x) => source.startsWith(x, i));
    if (op) {
      out.push({ kind: 'operator', value: op, offset: i });
      i += op.length;
      continue;
    }
    if ('+-*/%<>=!'.includes(c)) {
      out.push({ kind: 'operator', value: c, offset: i++ });
      continue;
    }
    if ('(){}[],;:'.includes(c)) {
      out.push({ kind: 'punctuation', value: c, offset: i++ });
      continue;
    }
    throw new SyntaxError(`Unexpected character ${JSON.stringify(c)} at ${i}`);
  }
  out.push({ kind: 'eof', value: '', offset: source.length });
  return out;
}
