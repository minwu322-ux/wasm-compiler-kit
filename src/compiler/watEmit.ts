import type { Expr, Program, Stmt } from './parser';
import { parse } from './parser';

const operations: Readonly<Record<string, string>> = {
  '+': 'i32.add',
  '-': 'i32.sub',
  '*': 'i32.mul',
  '/': 'i32.div_s',
  '%': 'i32.rem_s',
  '==': 'i32.eq',
  '!=': 'i32.ne',
  '<': 'i32.lt_s',
  '>': 'i32.gt_s',
  '<=': 'i32.le_s',
  '>=': 'i32.ge_s',
  '&&': 'i32.and',
  '||': 'i32.or',
};

/** Render the supported integer language as folded, readable WebAssembly text. */
export function emitWat(program: Program): string {
  const bindings = new Map<string, string>();
  const declarations: string[] = [];
  let next = 0;
  const expression = (value: Expr): string => {
    if (value.kind === 'number') return `(i32.const ${value.value | 0})`;
    if (value.kind === 'variable') {
      const local = bindings.get(value.name);
      if (local === undefined) throw new TypeError(`Unknown variable ${value.name}`);
      return `(local.get $${local})`;
    }
    if (value.kind === 'call')
      throw new SyntaxError('f64 intrinsics are not supported by the i32 WAT emitter');
    if (value.kind === 'unary')
      return value.op === '-'
        ? `(i32.sub (i32.const 0) ${expression(value.value)})`
        : `(i32.eqz ${expression(value.value)})`;
    const operation = operations[value.op];
    if (operation === undefined) throw new SyntaxError(`Unsupported operator ${value.op}`);
    return `(${operation} ${expression(value.left)} ${expression(value.right)})`;
  };
  const statements = (items: readonly Stmt[], depth = 0): string =>
    items
      .map((item): string => {
        if (item.kind === 'let') {
          const local = `v${next++}`;
          bindings.set(item.name, local);
          declarations.push(`(local $${local} i32)`);
          return `(local.set $${local} ${expression(item.value)})`;
        }
        if (item.kind === 'assign') {
          const local = bindings.get(item.name);
          if (local === undefined) throw new TypeError(`Unknown variable ${item.name}`);
          return `(local.set $${local} ${expression(item.value)})`;
        }
        if (item.kind === 'return') return `(return ${expression(item.value)})`;
        if (item.kind === 'expr') return expression(item.value);
        if (item.kind === 'if')
          return `(if ${expression(item.test)} (then ${statements(item.yes, depth)})${item.no.length ? ` (else ${statements(item.no, depth)})` : ''})`;
        return `(block $exit${depth} (loop $loop${depth} (br_if $exit${depth} (i32.eqz ${expression(item.test)})) ${statements(item.body, depth + 1)} (br $loop${depth})))`;
      })
      .join('\n    ');
  return `(module\n  (func $run (export "run") (result i32)\n    ${declarations.join(' ')}\n    ${statements(program.statements)}\n    (i32.const 0)))\n`;
}

/** Parse source and render it as WebAssembly text. */
export function disassembleWat(source: string): string {
  return emitWat(parse(source));
}
