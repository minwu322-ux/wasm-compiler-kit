import type { Expr, Program, Stmt } from './parser';

export type IRInst =
  | { op: 'const'; dest: string; value: number }
  | { op: 'move'; dest: string; src: string }
  | { op: 'bin'; dest: string; operator: string; left: string; right: string }
  | { op: 'store'; slot: string; src: string }
  | { op: 'load'; dest: string; slot: string }
  | { op: 'call'; dest: string; name: string; args: readonly string[] }
  | { op: 'if'; cond: string; thenBody: readonly IRInst[]; elseBody: readonly IRInst[] }
  | { op: 'while'; condBody: readonly IRInst[]; cond: string; body: readonly IRInst[] }
  | { op: 'return'; value: string };

export interface IRFunction {
  readonly name: string;
  readonly params: readonly string[];
  readonly instructions: readonly IRInst[];
}

export interface IR {
  readonly functions?: readonly IRFunction[];
  readonly instructions: readonly IRInst[];
}

function hasControlFlow(stmts: readonly Stmt[]): boolean {
  return stmts.some((s) => s.kind === 'if' || s.kind === 'while');
}

function evalIntrinsic(name: string, args: readonly number[]): number | undefined {
  if (name === 'abs' && args.length === 1) return Math.abs(args[0]! | 0);
  if (name === 'sqrt' && args.length === 1) return Math.trunc(Math.sqrt(Math.max(0, args[0]! | 0)));
  if (name === 'min' && args.length === 2) return Math.min(args[0]! | 0, args[1]! | 0);
  if (name === 'max' && args.length === 2) return Math.max(args[0]! | 0, args[1]! | 0);
  if (name === 'clamp' && args.length === 3) {
    const [x, lo, hi] = [args[0]! | 0, args[1]! | 0, args[2]! | 0];
    return Math.min(Math.max(x, lo), hi);
  }
  return undefined;
}

const PURE_BUILTINS = new Set(['abs', 'min', 'max', 'clamp', 'sqrt', 'peek']);

export function lower(program: Program): IR {
  let id = 0;
  let slotId = 0;
  const temp = (): string => `%${id++}`;
  const useSlots = hasControlFlow(program.statements);

  const linearVars = new Map<string, string>();
  const scopes: Array<Map<string, string>> = [new Map()];
  const lookupSlot = (name: string): string => {
    for (let i = scopes.length - 1; i >= 0; i--) {
      const slot = scopes[i]!.get(name);
      if (slot) return slot;
    }
    throw new TypeError(`Unknown variable ${name}`);
  };
  const zero = (out: IRInst[]): string => {
    const dest = temp();
    out.push({ op: 'const', dest, value: 0 });
    return dest;
  };
  const lowerExpr = (e: Expr, out: IRInst[]): string => {
    if (e.kind === 'number') {
      const dest = temp();
      out.push({ op: 'const', dest, value: e.value | 0 });
      return dest;
    }
    if (e.kind === 'variable') {
      if (!useSlots) {
        const value = linearVars.get(e.name);
        if (value === undefined) throw new TypeError(`Unknown variable ${e.name}`);
        return value;
      }
      const slot = lookupSlot(e.name);
      const dest = temp();
      out.push({ op: 'load', dest, slot });
      return dest;
    }
    if (e.kind === 'call') {
      const args = e.args.map((arg) => lowerExpr(arg, out));
      const dest = temp();
      out.push({ op: 'call', dest, name: e.name, args });
      return dest;
    }
    if (e.kind === 'unary') {
      const value = lowerExpr(e.value, out);
      const dest = temp();
      if (e.op === '!') {
        out.push({ op: 'bin', dest, operator: '==', left: value, right: zero(out) });
      } else {
        out.push({ op: 'bin', dest, operator: '-', left: zero(out), right: value });
      }
      return dest;
    }
    const left = lowerExpr(e.left, out);
    const right = lowerExpr(e.right, out);
    const dest = temp();
    out.push({ op: 'bin', dest, operator: e.op, left, right });
    return dest;
  };
  const lowerBlock = (stmts: readonly Stmt[], out: IRInst[], pushScope: boolean): void => {
    if (pushScope) scopes.push(new Map());
    for (const s of stmts) {
      if (s.kind === 'let') {
        const val = lowerExpr(s.value, out);
        if (!useSlots) linearVars.set(s.name, val);
        else {
          const slot = `$${s.name}_${slotId++}`;
          scopes.at(-1)!.set(s.name, slot);
          out.push({ op: 'store', slot, src: val });
        }
      } else if (s.kind === 'assign') {
        const val = lowerExpr(s.value, out);
        if (!useSlots) linearVars.set(s.name, val);
        else out.push({ op: 'store', slot: lookupSlot(s.name), src: val });
      } else if (s.kind === 'return') {
        out.push({ op: 'return', value: lowerExpr(s.value, out) });
      } else if (s.kind === 'expr') {
        lowerExpr(s.value, out);
      } else if (s.kind === 'if') {
        const cond = lowerExpr(s.test, out);
        const thenBody: IRInst[] = [];
        const elseBody: IRInst[] = [];
        lowerBlock(s.yes, thenBody, true);
        if (s.no.length) lowerBlock(s.no, elseBody, true);
        out.push({ op: 'if', cond, thenBody, elseBody });
      } else {
        const condBody: IRInst[] = [];
        const cond = lowerExpr(s.test, condBody);
        const body: IRInst[] = [];
        lowerBlock(s.body, body, true);
        out.push({ op: 'while', condBody, cond, body });
      }
    }
    if (pushScope) scopes.pop();
  };

  const functions: IRFunction[] = [];
  for (const fn of program.functions ?? []) {
    const fnScopes: Array<Map<string, string>> = [new Map()];
    const fnParams: string[] = [];
    for (const p of fn.params) {
      const slot = `$${p}_${slotId++}`;
      fnScopes[0]!.set(p, slot);
      fnParams.push(slot);
    }
    const prevUseSlots = useSlots;
    const prevScopes = scopes;
    // Lower function body using slot-based locals so parameters bind cleanly to WASM locals 0..k-1
    const fnInsts: IRInst[] = [];
    const fnLower = (stmts: readonly Stmt[], out: IRInst[]): void => {
      for (const s of stmts) {
        if (s.kind === 'let') {
          const val = lowerFnExpr(s.value, out);
          const slot = `$${s.name}_${slotId++}`;
          fnScopes.at(-1)!.set(s.name, slot);
          out.push({ op: 'store', slot, src: val });
        } else if (s.kind === 'assign') {
          const val = lowerFnExpr(s.value, out);
          out.push({ op: 'store', slot: lookupIn(fnScopes, s.name), src: val });
        } else if (s.kind === 'return') {
          out.push({ op: 'return', value: lowerFnExpr(s.value, out) });
        } else if (s.kind === 'expr') {
          lowerFnExpr(s.value, out);
        } else if (s.kind === 'if') {
          const cond = lowerFnExpr(s.test, out);
          const thenBody: IRInst[] = [];
          const elseBody: IRInst[] = [];
          fnScopes.push(new Map());
          fnLower(s.yes, thenBody);
          fnScopes.pop();
          if (s.no.length) {
            fnScopes.push(new Map());
            fnLower(s.no, elseBody);
            fnScopes.pop();
          }
          out.push({ op: 'if', cond, thenBody, elseBody });
        } else {
          const condBody: IRInst[] = [];
          const cond = lowerFnExpr(s.test, condBody);
          const body: IRInst[] = [];
          fnScopes.push(new Map());
          fnLower(s.body, body);
          fnScopes.pop();
          out.push({ op: 'while', condBody, cond, body });
        }
      }
    };
    const lookupIn = (sc: Array<Map<string, string>>, name: string): string => {
      for (let i = sc.length - 1; i >= 0; i--) {
        const hit = sc[i]!.get(name);
        if (hit) return hit;
      }
      throw new TypeError(`Unknown variable ${name}`);
    };
    const lowerFnExpr = (e: Expr, out: IRInst[]): string => {
      if (e.kind === 'number') {
        const d = temp();
        out.push({ op: 'const', dest: d, value: e.value | 0 });
        return d;
      }
      if (e.kind === 'variable') {
        const d = temp();
        out.push({ op: 'load', dest: d, slot: lookupIn(fnScopes, e.name) });
        return d;
      }
      if (e.kind === 'call') {
        const args = e.args.map((a) => lowerFnExpr(a, out));
        const d = temp();
        out.push({ op: 'call', dest: d, name: e.name, args });
        return d;
      }
      if (e.kind === 'unary') {
        const v = lowerFnExpr(e.value, out);
        const d = temp();
        out.push({
          op: 'bin',
          dest: d,
          operator: e.op === '!' ? '==' : '-',
          left: e.op === '!' ? v : zero(out),
          right: e.op === '!' ? zero(out) : v,
        });
        return d;
      }
      const l = lowerFnExpr(e.left, out);
      const r = lowerFnExpr(e.right, out);
      const d = temp();
      out.push({ op: 'bin', dest: d, operator: e.op, left: l, right: r });
      return d;
    };
    void prevUseSlots;
    void prevScopes;
    fnLower(fn.body, fnInsts);
    if (!fnInsts.some((x) => x.op === 'return')) {
      const dest = zero(fnInsts);
      fnInsts.push({ op: 'return', value: dest });
    }
    functions.push({ name: fn.name, params: fnParams, instructions: fnInsts });
  }

  const instructions: IRInst[] = [];
  lowerBlock(program.statements, instructions, false);
  if (!instructions.some((x) => x.op === 'return')) {
    const dest = zero(instructions);
    instructions.push({ op: 'return', value: dest });
  }
  return functions.length ? { functions, instructions } : { instructions };
}

function foldBin(op: string, a: number, b: number): number | undefined {
  const ai = a | 0;
  const bi = b | 0;
  switch (op) {
    case '+':
      return (ai + bi) | 0;
    case '-':
      return (ai - bi) | 0;
    case '*':
      return Math.imul(ai, bi);
    case '/':
      return bi === 0 ? undefined : (ai / bi) | 0;
    case '%':
      return bi === 0 ? undefined : (ai % bi) | 0;
    case '==':
      return Number(ai === bi);
    case '!=':
      return Number(ai !== bi);
    case '<':
      return Number(ai < bi);
    case '>':
      return Number(ai > bi);
    case '<=':
      return Number(ai <= bi);
    case '>=':
      return Number(ai >= bi);
    case '&&':
      return Number(Boolean(ai) && Boolean(bi));
    case '||':
      return Number(Boolean(ai) || Boolean(bi));
    default:
      return undefined;
  }
}

function collectMutatedSlots(insts: readonly IRInst[], target: Set<string>): void {
  for (const inst of insts) {
    if (inst.op === 'store') target.add(inst.slot);
    else if (inst.op === 'if') {
      collectMutatedSlots(inst.thenBody, target);
      collectMutatedSlots(inst.elseBody, target);
    } else if (inst.op === 'while') {
      collectMutatedSlots(inst.condBody, target);
      collectMutatedSlots(inst.body, target);
    }
  }
}

function markNeeded(insts: readonly IRInst[], needed: Set<string>): void {
  for (let n = insts.length - 1; n >= 0; n--) {
    const i = insts[n]!;
    if (i.op === 'return') needed.add(i.value);
    else if (i.op === 'store') needed.add(i.src);
    else if (i.op === 'if') {
      needed.add(i.cond);
      markNeeded(i.thenBody, needed);
      markNeeded(i.elseBody, needed);
    } else if (i.op === 'while') {
      needed.add(i.cond);
      markNeeded(i.body, needed);
      markNeeded(i.condBody, needed);
    } else if (i.op === 'bin' && needed.has(i.dest)) {
      needed.add(i.left);
      needed.add(i.right);
    } else if (i.op === 'call' && (needed.has(i.dest) || !PURE_BUILTINS.has(i.name))) {
      for (const a of i.args) needed.add(a);
    } else if (i.op === 'move' && needed.has(i.dest)) {
      needed.add(i.src);
    }
  }
}

function dceBlock(insts: readonly IRInst[], needed: Set<string>): IRInst[] {
  const kept: IRInst[] = [];
  for (let n = insts.length - 1; n >= 0; n--) {
    const i = insts[n]!;
    if (i.op === 'return' || i.op === 'store') {
      if (i.op === 'return') needed.add(i.value);
      else needed.add(i.src);
      kept.push(i);
    } else if (i.op === 'if') {
      needed.add(i.cond);
      const elseBody = dceBlock(i.elseBody, needed);
      const thenBody = dceBlock(i.thenBody, needed);
      kept.push({ ...i, thenBody, elseBody });
    } else if (i.op === 'while') {
      needed.add(i.cond);
      const body = dceBlock(i.body, needed);
      const condBody = dceBlock(i.condBody, needed);
      kept.push({ ...i, condBody, body });
    } else if (i.op === 'bin' && needed.has(i.dest)) {
      needed.add(i.left);
      needed.add(i.right);
      kept.push(i);
    } else if (i.op === 'call' && (needed.has(i.dest) || !PURE_BUILTINS.has(i.name))) {
      for (const a of i.args) needed.add(a);
      kept.push(i);
    } else if (i.op === 'const' && needed.has(i.dest)) {
      kept.push(i);
    } else if (i.op === 'load' && needed.has(i.dest)) {
      kept.push(i);
    } else if (i.op === 'move' && needed.has(i.dest)) {
      needed.add(i.src);
      kept.push(i);
    }
  }
  return kept.reverse();
}

export function optimize(ir: IR): IR {
  const aliases = new Map<string, string>();
  const constants = new Map<string, number>();
  const resolve = (v: string): string => {
    let x = v;
    while (aliases.has(x)) x = aliases.get(x)!;
    return x;
  };
  const optBlock = (insts: readonly IRInst[], slotConsts: Map<string, number>): IRInst[] => {
    const out: IRInst[] = [];
    for (const i of insts) {
      if (i.op === 'const') {
        constants.set(i.dest, i.value);
        out.push(i);
      } else if (i.op === 'move') {
        const src = resolve(i.src);
        aliases.set(i.dest, src);
        out.push({ ...i, src });
      } else if (i.op === 'store') {
        const src = resolve(i.src);
        const c = constants.get(src);
        if (c !== undefined) slotConsts.set(i.slot, c);
        else slotConsts.delete(i.slot);
        out.push({ ...i, src });
      } else if (i.op === 'load') {
        const c = slotConsts.get(i.slot);
        if (c !== undefined) {
          constants.set(i.dest, c);
          out.push({ op: 'const', dest: i.dest, value: c });
        } else {
          out.push(i);
        }
      } else if (i.op === 'return') {
        out.push({ ...i, value: resolve(i.value) });
      } else if (i.op === 'call') {
        const args = i.args.map(resolve);
        const constArgs = args.map((a) => constants.get(a));
        if (constArgs.every((v) => v !== undefined)) {
          const folded = evalIntrinsic(i.name, constArgs as number[]);
          if (folded !== undefined) {
            constants.set(i.dest, folded);
            out.push({ op: 'const', dest: i.dest, value: folded });
            continue;
          }
        }
        out.push({ ...i, args });
      } else if (i.op === 'bin') {
        const left = resolve(i.left);
        const right = resolve(i.right);
        const a = constants.get(left);
        const b = constants.get(right);
        if (a !== undefined && b !== undefined) {
          const folded = foldBin(i.operator, a, b);
          if (folded !== undefined) {
            constants.set(i.dest, folded);
            out.push({ op: 'const', dest: i.dest, value: folded });
            continue;
          }
        }
        if (i.operator === '-' && left === right) {
          constants.set(i.dest, 0);
          out.push({ op: 'const', dest: i.dest, value: 0 });
        } else if (
          (i.operator === '+' && b === 0) ||
          (i.operator === '-' && b === 0) ||
          (i.operator === '*' && b === 1)
        ) {
          aliases.set(i.dest, left);
          out.push({ op: 'move', dest: i.dest, src: left });
        } else if ((i.operator === '*' && a === 1) || (i.operator === '+' && a === 0)) {
          aliases.set(i.dest, right);
          out.push({ op: 'move', dest: i.dest, src: right });
        } else if (i.operator === '*' && (a === 0 || b === 0)) {
          constants.set(i.dest, 0);
          out.push({ op: 'const', dest: i.dest, value: 0 });
        } else {
          out.push({ ...i, left, right });
        }
      } else if (i.op === 'if') {
        const cond = resolve(i.cond);
        const c = constants.get(cond);
        if (c !== undefined) {
          const chosen = c !== 0 ? i.thenBody : i.elseBody;
          out.push(...optBlock(chosen, slotConsts));
        } else {
          const thenBody = optBlock(i.thenBody, new Map(slotConsts));
          const elseBody = optBlock(i.elseBody, new Map(slotConsts));
          const mutated = new Set<string>();
          collectMutatedSlots(thenBody, mutated);
          collectMutatedSlots(elseBody, mutated);
          for (const slot of mutated) slotConsts.delete(slot);
          out.push({ op: 'if', cond, thenBody, elseBody });
        }
      } else {
        const mutated = new Set<string>();
        collectMutatedSlots(i.condBody, mutated);
        collectMutatedSlots(i.body, mutated);
        for (const slot of mutated) slotConsts.delete(slot);
        const condBody = optBlock(i.condBody, new Map(slotConsts));
        const body = optBlock(i.body, new Map(slotConsts));
        out.push({ op: 'while', condBody, cond: resolve(i.cond), body });
      }
    }
    return out;
  };
  const optFunc = (insts: readonly IRInst[]): IRInst[] => {
    const folded = optBlock(insts, new Map());
    const needed = new Set<string>();
    markNeeded(folded, needed);
    return dceBlock(folded, needed);
  };
  const optFunctions = ir.functions?.map((fn) => ({
    ...fn,
    instructions: optFunc(fn.instructions),
  }));
  const mainInsts = optFunc(ir.instructions);
  return optFunctions?.length
    ? { functions: optFunctions, instructions: mainInsts }
    : { instructions: mainInsts };
}

function fmtList(insts: readonly IRInst[], indent: string): string {
  const lines: string[] = [];
  for (const i of insts) {
    if (i.op === 'const') lines.push(`${indent}${i.dest} = const ${i.value}`);
    else if (i.op === 'bin') lines.push(`${indent}${i.dest} = ${i.left} ${i.operator} ${i.right}`);
    else if (i.op === 'move') lines.push(`${indent}${i.dest} = ${i.src}`);
    else if (i.op === 'store') lines.push(`${indent}store ${i.slot} <- ${i.src}`);
    else if (i.op === 'load') lines.push(`${indent}${i.dest} = load ${i.slot}`);
    else if (i.op === 'call') lines.push(`${indent}${i.dest} = call ${i.name}(${i.args.join(', ')})`);
    else if (i.op === 'return') lines.push(`${indent}return ${i.value}`);
    else if (i.op === 'if') {
      lines.push(`${indent}if ${i.cond} {`);
      if (i.thenBody.length) lines.push(fmtList(i.thenBody, indent + '  '));
      if (i.elseBody.length) {
        lines.push(`${indent}} else {`);
        lines.push(fmtList(i.elseBody, indent + '  '));
      }
      lines.push(`${indent}}`);
    } else {
      lines.push(`${indent}while {`);
      if (i.condBody.length) lines.push(fmtList(i.condBody, indent + '  '));
      lines.push(`${indent}} cond ${i.cond} do {`);
      if (i.body.length) lines.push(fmtList(i.body, indent + '  '));
      lines.push(`${indent}}`);
    }
  }
  return lines.join('\n');
}

export function formatIR(ir: IR): string {
  const parts: string[] = [];
  for (const fn of ir.functions ?? []) {
    parts.push(`fn ${fn.name}(${fn.params.join(', ')}) {`);
    if (fn.instructions.length) parts.push(fmtList(fn.instructions, '  '));
    parts.push('}');
  }
  if (parts.length) parts.push('fn run() {');
  if (ir.instructions.length) parts.push(fmtList(ir.instructions, parts.length ? '  ' : ''));
  if (parts.length) parts.push('}');
  return parts.join('\n');
}
