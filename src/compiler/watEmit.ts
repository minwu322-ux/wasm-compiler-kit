import type { Program } from './parser';
import { parse } from './parser';
import { lower, optimize, type IR, type IRInst } from './ir';

const WAT_OPS: Readonly<Record<string, string>> = {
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

function sanitize(name: string): string {
  return name.replace(/[^A-Za-z0-9_]/g, '_');
}

function emitWatBody(
  name: string,
  params: readonly string[],
  insts: readonly IRInst[],
  exported: boolean,
  userFns: ReadonlySet<string>,
): string {
  const localNames = new Set<string>(params);
  const collect = (list: readonly IRInst[]): void => {
    for (const i of list) {
      if ('dest' in i) localNames.add(i.dest);
      if (i.op === 'store') localNames.add(i.slot);
      if (i.op === 'load') localNames.add(i.slot);
      if (i.op === 'if') {
        collect(i.thenBody);
        collect(i.elseBody);
      } else if (i.op === 'while') {
        collect(i.condBody);
        collect(i.body);
      }
    }
  };
  collect(insts);
  const decls = [...localNames]
    .filter((n) => !params.includes(n))
    .map((n) => `(local $${sanitize(n)} i32)`)
    .join(' ');
  const paramSig = params.map((p) => `(param $${sanitize(p)} i32)`).join(' ');

  const render = (list: readonly IRInst[], indent: string): string =>
    list
      .map((i) => {
        if (i.op === 'const')
          return `${indent}(local.set $${sanitize(i.dest)} (i32.const ${i.value | 0}))`;
        if (i.op === 'move')
          return `${indent}(local.set $${sanitize(i.dest)} (local.get $${sanitize(i.src)}))`;
        if (i.op === 'load')
          return `${indent}(local.set $${sanitize(i.dest)} (local.get $${sanitize(i.slot)}))`;
        if (i.op === 'store')
          return `${indent}(local.set $${sanitize(i.slot)} (local.get $${sanitize(i.src)}))`;
        if (i.op === 'bin')
          return `${indent}(local.set $${sanitize(i.dest)} (${WAT_OPS[i.operator] ?? 'i32.add'} (local.get $${sanitize(i.left)}) (local.get $${sanitize(i.right)})))`;
        if (i.op === 'call') {
          const args = i.args.map((a) => `(local.get $${sanitize(a)})`).join(' ');
          const target = userFns.has(i.name) ? `call $${sanitize(i.name)}` : `call $builtin_${i.name}`;
          return `${indent}(local.set $${sanitize(i.dest)} (${target}${args ? ' ' + args : ''}))`;
        }
        if (i.op === 'return') return `${indent}(return (local.get $${sanitize(i.value)}))`;
        if (i.op === 'if') {
          const t = render(i.thenBody, indent + '  ');
          const e = i.elseBody.length ? `\n${indent}  (else\n${render(i.elseBody, indent + '    ')})` : '';
          return `${indent}(if (local.get $${sanitize(i.cond)})\n${indent}  (then\n${t})${e})`;
        }
        return `${indent}(block $exit\n${indent}  (loop $loop\n${render(i.condBody, indent + '    ')}\n${indent}    (br_if $exit (i32.eqz (local.get $${sanitize(i.cond)})))\n${render(i.body, indent + '    ')}\n${indent}    (br $loop)))`;
      })
      .join('\n');

  const header = `(func $${sanitize(name)}${exported ? ` (export "${name}")` : ''}${paramSig ? ' ' + paramSig : ''} (result i32)`;
  const body = render(insts, '    ');
  return `  ${header}${decls ? `\n    ${decls}` : ''}${body ? `\n${body}` : ''}\n    (i32.const 0))`;
}

export function emitWatFromIr(ir: IR): string {
  const userFns = new Set((ir.functions ?? []).map((f) => f.name));
  const blocks: string[] = [];
  for (const fn of ir.functions ?? []) {
    blocks.push(emitWatBody(fn.name, fn.params, fn.instructions, false, userFns));
  }
  blocks.push(emitWatBody('run', [], ir.instructions, true, userFns));
  return `(module\n  (memory (export "memory") 1)\n${blocks.join('\n')}\n)\n`;
}

export function emitWat(program: Program): string {
  return emitWatFromIr(optimize(lower(program)));
}

export function disassembleWat(source: string): string {
  return emitWat(parse(source));
}
