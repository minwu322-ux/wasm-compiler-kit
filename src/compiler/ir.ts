import type { Expr, Program } from './parser';

export type IRInst =
  | { op: 'const'; dest: string; value: number }
  | { op: 'move'; dest: string; src: string }
  | { op: 'bin'; dest: string; operator: string; left: string; right: string }
  | { op: 'return'; value: string };
export interface IR {
  readonly instructions: readonly IRInst[];
}

export function lower(program: Program): IR {
  let id = 0;
  const instructions: IRInst[] = [];
  const vars = new Map<string, string>();
  const temp = (): string => `%${id++}`;
  const expr = (e: Expr): string => {
    if (e.kind === 'number') {
      const dest = temp();
      instructions.push({ op: 'const', dest, value: e.value });
      return dest;
    }
    if (e.kind === 'variable') {
      const value = vars.get(e.name);
      if (value === undefined) throw new TypeError(`Unknown variable ${e.name}`);
      return value;
    }
    if (e.kind === 'call')
      throw new SyntaxError('f64 intrinsics are not supported by the integer IR');
    if (e.kind === 'unary') {
      const value = expr(e.value);
      if (e.op === '!') {
        const dest = temp();
        instructions.push({ op: 'bin', dest, operator: '==', left: value, right: zero() });
        return dest;
      }
      const dest = temp();
      instructions.push({ op: 'bin', dest, operator: '-', left: zero(), right: value });
      return dest;
    }
    const left = expr(e.left),
      right = expr(e.right),
      dest = temp();
    instructions.push({ op: 'bin', dest, operator: e.op, left, right });
    return dest;
  };
  const zero = (): string => {
    const dest = temp();
    instructions.push({ op: 'const', dest, value: 0 });
    return dest;
  };
  for (const s of program.statements) {
    if (s.kind === 'let' || s.kind === 'assign') vars.set(s.name, expr(s.value));
    else if (s.kind === 'return') instructions.push({ op: 'return', value: expr(s.value) });
    else if (s.kind === 'expr') expr(s.value);
    else throw new SyntaxError('Control flow is not supported by linear IR');
  }
  if (!instructions.some((x) => x.op === 'return')) {
    const dest = zero();
    instructions.push({ op: 'return', value: dest });
  }
  return { instructions };
}
export function optimize(ir: IR): IR {
  const aliases = new Map<string, string>(),
    constants = new Map<string, number>();
  const resolve = (v: string): string => {
    let x = v;
    while (aliases.has(x)) x = aliases.get(x)!;
    return x;
  };
  const output: IRInst[] = [];
  for (const i of ir.instructions) {
    if (i.op === 'const') {
      constants.set(i.dest, i.value);
      output.push(i);
      continue;
    }
    if (i.op === 'move') {
      aliases.set(i.dest, resolve(i.src));
      output.push({ ...i, src: resolve(i.src) });
      continue;
    }
    if (i.op === 'return') {
      output.push({ ...i, value: resolve(i.value) });
      continue;
    }
    const left = resolve(i.left),
      right = resolve(i.right),
      a = constants.get(left),
      b = constants.get(right);
    let replacement: string | undefined;
    if (a !== undefined && b !== undefined) {
      const folded: Record<string, number> = {
        '+': a + b,
        '-': a - b,
        '*': a * b,
        '/': Math.trunc(a / b),
        '%': a % b,
        '==': Number(a === b),
        '!=': Number(a !== b),
        '<': Number(a < b),
        '>': Number(a > b),
        '<=': Number(a <= b),
        '>=': Number(a >= b),
        '&&': Number(Boolean(a) && Boolean(b)),
        '||': Number(Boolean(a) || Boolean(b)),
      };
      const value = folded[i.operator];
      if (value !== undefined) {
        constants.set(i.dest, value);
        output.push({ op: 'const', dest: i.dest, value });
        continue;
      }
    }
    if (
      (i.operator === '+' && b === 0) ||
      (i.operator === '-' && b === 0) ||
      (i.operator === '*' && b === 1)
    )
      replacement = left;
    else if (i.operator === '*' && a === 1) replacement = right;
    else if (i.operator === '*' && (a === 0 || b === 0)) {
      constants.set(i.dest, 0);
      output.push({ op: 'const', dest: i.dest, value: 0 });
      continue;
    } else if (i.operator === '+' && a === 0) replacement = right;
    if (replacement !== undefined) {
      aliases.set(i.dest, replacement);
      output.push({ op: 'move', dest: i.dest, src: replacement });
    } else output.push({ ...i, left, right });
  }
  const needed = new Set<string>(),
    kept: IRInst[] = [];
  for (let n = output.length - 1; n >= 0; n--) {
    const i = output[n]!;
    if (i.op === 'return') {
      needed.add(i.value);
      kept.push(i);
    } else if (i.op === 'bin' && needed.has(i.dest)) {
      needed.add(i.left);
      needed.add(i.right);
      kept.push(i);
    } else if (i.op === 'const' && needed.has(i.dest)) kept.push(i);
    else if (i.op === 'move' && needed.has(i.dest)) {
      needed.add(i.src);
      kept.push(i);
    }
  }
  return { instructions: kept.reverse() };
}
export function formatIR(ir: IR): string {
  return ir.instructions
    .map((i) =>
      i.op === 'const'
        ? `${i.dest} = const ${i.value}`
        : i.op === 'bin'
          ? `${i.dest} = ${i.left} ${i.operator} ${i.right}`
          : i.op === 'move'
            ? `${i.dest} = ${i.src}`
            : `return ${i.value}`,
    )
    .join('\\n');
}
