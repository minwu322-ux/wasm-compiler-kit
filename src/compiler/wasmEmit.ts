import { parse, type Expr, type Stmt } from './parser';
const uleb = (n: number): number[] => {
  const a: number[] = [];
  do {
    let b = n & 127;
    n >>>= 7;
    if (n) b |= 128;
    a.push(b);
  } while (n);
  return a;
};
const str = (s: string): number[] => {
  const b = [...new TextEncoder().encode(s)];
  return [...uleb(b.length), ...b];
};
const sleb = (n: number): number[] => {
  const a: number[] = [];
  let more = true;
  while (more) {
    let b = n & 127;
    n >>= 7;
    const sign = (b & 64) !== 0;
    more = !((n === 0 && !sign) || (n === -1 && sign));
    if (more) b |= 128;
    a.push(b);
  }
  return a;
};
const section = (id: number, p: number[]): number[] => [id, ...uleb(p.length), ...p];
function expression(e: Expr, locals: Map<string, number>): number[] {
  if (e.kind === 'number') return [0x41, ...sleb(e.value | 0)];
  if (e.kind === 'variable') {
    const i = locals.get(e.name);
    if (i === undefined) throw new TypeError(`Unknown variable ${e.name}`);
    return [0x20, ...uleb(i)];
  }
  if (e.kind === 'call') throw new SyntaxError('f64 intrinsics require f64 backend');
  if (e.kind === 'unary') {
    const x = expression(e.value, locals);
    return e.op === '-' ? [0x41, 0, ...x, 0x6b] : [...x, 0x45];
  }
  const x = [...expression(e.left, locals), ...expression(e.right, locals)];
  const opcode: Record<string, number> = {
    '+': 0x6a,
    '-': 0x6b,
    '*': 0x6c,
    '/': 0x6d,
    '%': 0x6f,
    '==': 0x46,
    '!=': 0x47,
    '<': 0x48,
    '>': 0x4a,
    '<=': 0x4c,
    '>=': 0x4e,
    '&&': 0x71,
    '||': 0x72,
  };
  const op = opcode[e.op];
  if (op === undefined) throw new SyntaxError(`Unsupported operator ${e.op}`);
  return [...x, op];
}
function body(
  ss: readonly Stmt[],
  locals: Map<string, number>,
  next: { value: number },
  breakDepth = 0,
): number[] {
  const out: number[] = [];
  for (const s of ss) {
    if (s.kind === 'let') {
      const i = next.value++;
      locals.set(s.name, i);
      out.push(...expression(s.value, locals), 0x21, ...uleb(i));
    } else if (s.kind === 'assign') {
      const i = locals.get(s.name);
      if (i === undefined) throw new TypeError(`Unknown variable ${s.name}`);
      out.push(...expression(s.value, locals), 0x21, ...uleb(i));
    } else if (s.kind === 'return') out.push(...expression(s.value, locals), 0x0f);
    else if (s.kind === 'expr') out.push(...expression(s.value, locals), 0x1a);
    else if (s.kind === 'if') {
      out.push(
        ...expression(s.test, locals),
        0x04,
        0x40,
        ...body(s.yes, new Map(locals), next, breakDepth),
      );
      if (s.no.length) out.push(0x05, ...body(s.no, new Map(locals), next, breakDepth));
      out.push(0x0b);
    } else {
      out.push(
        0x02,
        0x40,
        0x03,
        0x40,
        ...expression(s.test, locals),
        0x45,
        0x0d,
        1,
        ...body(s.body, new Map(locals), next, breakDepth + 1),
        0x0c,
        0,
        0x0b,
        0x0b,
      );
    }
  }
  return out;
}
export function emitWasm(program: { readonly statements: readonly Stmt[] }): Uint8Array {
  const locals = new Map<string, number>();
  const next = { value: 0 };
  const code = [...body(program.statements, locals, next), 0x41, 0, 0x0b];
  const localCount = next.value;
  const fnBody = [
    ...uleb(localCount ? 1 : 0),
    ...(localCount ? [...uleb(localCount), 0x7f] : []),
    ...code,
  ];
  const type = section(1, [1, 0x60, 0, 1, 0x7f]);
  const func = section(3, [1, 0]);
  const exportSec = section(7, [1, ...str('run'), 0, 0]);
  const codeSec = section(10, [1, ...uleb(fnBody.length), ...fnBody]);
  return new Uint8Array([
    0,
    0x61,
    0x73,
    0x6d,
    1,
    0,
    0,
    0,
    ...type,
    ...func,
    ...exportSec,
    ...codeSec,
  ]);
}
export function compile(source: string): Uint8Array {
  return emitWasm(parse(source));
}
export async function execute(source: string): Promise<number> {
  const result = await WebAssembly.instantiate(compile(source));
  return (result.instance.exports.run as () => number)();
}
