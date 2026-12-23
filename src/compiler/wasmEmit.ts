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

function encodeBody(
  params: readonly string[],
  insts: readonly IRInst[],
  fnIndex: ReadonlyMap<string, number>,
): number[] {
  const locals = new Map<string, number>();
  params.forEach((p, idx) => locals.set(p, idx));
  let nextLocal = params.length;
  const localFor = (name: string): number => {
    let idx = locals.get(name);
    if (idx === undefined) {
      idx = nextLocal++;
      locals.set(name, idx);
    }
    return idx;
  };
  const get = (name: string): number[] => [0x20, ...uleb(localFor(name))];
  const set = (name: string): number[] => [0x21, ...uleb(localFor(name))];

  const emitIntrinsic = (name: string, args: readonly string[]): number[] => {
    if (name === 'abs' && args.length === 1) {
      const a = args[0]!;
      return [...get(a), 0x41, 0, ...get(a), 0x6b, ...get(a), 0x41, 0, 0x4e, 0x1b];
    }
    if ((name === 'min' || name === 'max') && args.length === 2) {
      const cmp = name === 'min' ? 0x48 : 0x4a;
      return [...get(args[0]!), ...get(args[1]!), ...get(args[0]!), ...get(args[1]!), cmp, 0x1b];
    }
    if (name === 'clamp' && args.length === 3) {
      const t = localFor('__scratch_clamp');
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
    if (name === 'sqrt' && args.length === 1) {
      return [...get(args[0]!), 0xb7, 0x9f, 0xaa];
    }
    if (name === 'peek' && args.length === 1) {
      return [...get(args[0]!), 0x28, 0x02, 0x00];
    }
    if (name === 'poke' && args.length === 2) {
      return [...get(args[0]!), ...get(args[1]!), 0x36, 0x02, 0x00, ...get(args[1]!)];
    }
    throw new SyntaxError(`Unsupported intrinsic ${name}`);
  };

  const emitList = (list: readonly IRInst[]): number[] => {
    const out: number[] = [];
    for (const inst of list) {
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
        const targetIdx = fnIndex.get(inst.name);
        if (targetIdx !== undefined) {
          for (const a of inst.args) out.push(...get(a));
          out.push(0x10, ...uleb(targetIdx), ...set(inst.dest));
        } else {
          out.push(...emitIntrinsic(inst.name, inst.args), ...set(inst.dest));
        }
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

  const code = [...emitList(insts), 0x41, 0, 0x0b];
  const extraCount = nextLocal - params.length;
  return [
    ...uleb(extraCount > 0 ? 1 : 0),
    ...(extraCount > 0 ? [...uleb(extraCount), 0x7f] : []),
    ...code,
  ];
}

export function emitWasmFromIr(ir: IR): Uint8Array {
  const userFns = ir.functions ?? [];
  const fnIndex = new Map<string, number>();
  userFns.forEach((fn, idx) => fnIndex.set(fn.name, idx));
  const runIdx = userFns.length;

  const typeMap = new Map<number, number>();
  const typeEntries: number[] = [];
  const typeForArity = (arity: number): number => {
    const existing = typeMap.get(arity);
    if (existing !== undefined) return existing;
    const id = typeMap.size;
    typeMap.set(arity, id);
    typeEntries.push(0x60, ...uleb(arity), ...Array<number>(arity).fill(0x7f), 1, 0x7f);
    return id;
  };

  const funcTypeIds: number[] = [];
  const bodies: number[][] = [];
  for (const fn of userFns) {
    funcTypeIds.push(typeForArity(fn.params.length));
    bodies.push(encodeBody(fn.params, fn.instructions, fnIndex));
  }
  funcTypeIds.push(typeForArity(0));
  bodies.push(encodeBody([], ir.instructions, fnIndex));

  const typeSec = section(1, [...uleb(typeMap.size), ...typeEntries]);
  const funcSec = section(3, [...uleb(funcTypeIds.length), ...funcTypeIds]);
  const memSec = section(5, [1, 0, 1]);
  const exportSec = section(7, [
    2,
    ...str('run'),
    0,
    ...uleb(runIdx),
    ...str('memory'),
    2,
    0,
  ]);
  const codePayload: number[] = [...uleb(bodies.length)];
  for (const b of bodies) codePayload.push(...uleb(b.length), ...b);
  const codeSec = section(10, codePayload);

  return new Uint8Array([
    0,
    0x61,
    0x73,
    0x6d,
    1,
    0,
    0,
    0,
    ...typeSec,
    ...funcSec,
    ...memSec,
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
