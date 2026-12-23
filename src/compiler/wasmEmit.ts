import { parse, type Program } from './parser';
import { typecheck } from './typechecker';
import { lower, optimize, type IR, type IRInst } from './ir';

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

const str = (s: string): number[] => {
  const b = [...new TextEncoder().encode(s)];
  return [...uleb(b.length), ...b];
};

const section = (id: number, p: number[]): number[] => [id, ...uleb(p.length), ...p];

const OPCODES: Record<string, number> = {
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

export interface CompileOptions {
  readonly optimize?: boolean;
}

export function emitWasmFromIr(ir: IR): Uint8Array {
  const locals = new Map<string, number>();
  let nextLocal = 0;
  const localFor = (name: string): number => {
    let idx = locals.get(name);
    if (idx === undefined) {
      idx = nextLocal++;
      locals.set(name, idx);
    }
    return idx;
  };
  const scratch = (tag: string): number => localFor(`__scratch_${tag}`);
  const get = (name: string): number[] => [0x20, ...uleb(localFor(name))];
  const set = (name: string): number[] => [0x21, ...uleb(localFor(name))];

  const emitIntrinsic = (name: string, args: readonly string[]): number[] => {
    if (name === 'abs' && args.length === 1) {
      const a = args[0]!;
      return [
        ...get(a),
        0x41,
        0,
        ...get(a),
        0x6b,
        ...get(a),
        0x41,
        0,
        0x4e,
        0x1b,
      ];
    }
    if ((name === 'min' || name === 'max') && args.length === 2) {
      const cmp = name === 'min' ? 0x48 : 0x4a;
      return [...get(args[0]!), ...get(args[1]!), ...get(args[0]!), ...get(args[1]!), cmp, 0x1b];
    }
    if (name === 'clamp' && args.length === 3) {
      const t = scratch('clamp');
      return [
        ...get(args[0]!),
        ...get(args[1]!),
        ...get(args[0]!),
        ...get(args[1]!),
        0x4a,
        0x1b,
        0x22,
        ...uleb(t),
        ...get(args[2]!),
        0x20,
        ...uleb(t),
        ...get(args[2]!),
        0x48,
        0x1b,
      ];
    }
    throw new SyntaxError(`Unsupported intrinsic ${name}`);
  };

  const emitList = (insts: readonly IRInst[]): number[] => {
    const out: number[] = [];
    for (const inst of insts) {
      if (inst.op === 'const') {
        out.push(0x41, ...sleb(inst.value | 0), ...set(inst.dest));
      } else if (inst.op === 'move') {
        out.push(...get(inst.src), ...set(inst.dest));
      } else if (inst.op === 'load') {
        out.push(...get(inst.slot), ...set(inst.dest));
      } else if (inst.op === 'store') {
        out.push(...get(inst.src), ...set(inst.slot));
      } else if (inst.op === 'bin') {
        const op = OPCODES[inst.operator];
        if (op === undefined) throw new SyntaxError(`Unsupported operator ${inst.operator}`);
        out.push(...get(inst.left), ...get(inst.right), op, ...set(inst.dest));
      } else if (inst.op === 'call') {
        out.push(...emitIntrinsic(inst.name, inst.args), ...set(inst.dest));
      } else if (inst.op === 'return') {
        out.push(...get(inst.value), 0x0f);
      } else if (inst.op === 'if') {
        out.push(...get(inst.cond), 0x04, 0x40, ...emitList(inst.thenBody));
        if (inst.elseBody.length) out.push(0x05, ...emitList(inst.elseBody));
        out.push(0x0b);
      } else if (inst.op === 'while') {
        out.push(
          0x02,
          0x40,
          0x03,
          0x40,
          ...emitList(inst.condBody),
          ...get(inst.cond),
          0x45,
          0x0d,
          1,
          ...emitList(inst.body),
          0x0c,
          0,
          0x0b,
          0x0b,
        );
      }
    }
    return out;
  };

  const code = [...emitList(ir.instructions), 0x41, 0, 0x0b];
  const fnBody = [
    ...uleb(nextLocal ? 1 : 0),
    ...(nextLocal ? [...uleb(nextLocal), 0x7f] : []),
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

export function emitWasm(program: Program, options: CompileOptions = {}): Uint8Array {
  const lowered = lower(program);
  const finalIr = options.optimize === false ? lowered : optimize(lowered);
  return emitWasmFromIr(finalIr);
}

export function compile(source: string, options: CompileOptions = {}): Uint8Array {
  const ast = parse(source);
  typecheck(ast);
  return emitWasm(ast, options);
}

export async function execute(source: string, options: CompileOptions = {}): Promise<number> {
  const result = await WebAssembly.instantiate(compile(source, options));
  return (result.instance.exports.run as () => number)();
}
