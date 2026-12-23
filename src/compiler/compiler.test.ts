import { describe, it, expect } from 'vitest';
import { lex } from './lexer';
import { parse } from './parser';
import { typecheck } from './typechecker';
import { lower, optimize } from './ir';
import { compile, execute } from './wasmEmit';
describe('lexer', () => {
  it('recognizes keywords/operators and EOF', () => {
    expect(lex('let x=1; x<=2').map((t) => t.value)).toEqual([
      'let',
      'x',
      '=',
      '1',
      ';',
      'x',
      '<=',
      '2',
      '',
    ]);
  });
  it('rejects invalid characters', () => expect(() => lex('@')).toThrow());
});
describe('parser and type checker', () => {
  it('parses blocks and conditions', () =>
    expect(parse('if (1 < 2) { return 4; } else { return 5; }').statements[0]?.kind).toBe('if'));
  it('rejects malformed input', () => expect(() => parse('let =')).toThrow());
  it('catches unknown names', () => expect(() => typecheck(parse('return missing;'))).toThrow());
});
describe('IR optimizer', () => {
  it('folds constants', () => {
    const x = optimize(lower(parse('return 3 * 4 + 1;')));
    expect(x.instructions.some((i) => i.op === 'const' && i.value === 13)).toBe(true);
  });
  it('removes dead expressions', () =>
    expect(optimize(lower(parse('let x=1; return 2;'))).instructions.length).toBe(2));
});
describe('real WebAssembly execution', () => {
  it('emits valid wasm magic', () =>
    expect([...compile('return 1;')].slice(0, 4)).toEqual([0, 97, 115, 109]));
  const cases: Array<[string, number]> = [
    ['return 0;', 0],
    ['return 1;', 1],
    ['return -1;', -1],
    ['return 20 + 22;', 42],
    ['return 6 * 7;', 42],
    ['return 84 / 2;', 42],
    ['return 43 - 1;', 42],
    ['return 85 % 43;', 42],
    ['return 42 == 42;', 1],
    ['return 42 != 7;', 1],
    ['return 2 < 3;', 1],
    ['return 3 > 2;', 1],
    ['return 3 <= 3;', 1],
    ['return 3 >= 3;', 1],
    ['let x=41; x=x+1; return x;', 42],
    ['let x=6; let y=7; return x*y;', 42],
    ['if (1) { return 42; } else { return 0; }', 42],
    ['if (0) { return 0; } else { return 42; }', 42],
    ['let x=0; while (x < 42) { x=x+1; } return x;', 42],
    ['let a=84; let b=30; while(b!=0){let t=a%b;a=b;b=t;} return a;', 6],
    ['return (2+3)*4;', 20],
    ['return !0;', 1],
    ['return !1;', 0],
    ['return 1 && 1;', 1],
    ['return 0 || 1;', 1],
    ['let x=4; return x*x;', 16],
    ['let i=0; let s=0; while(i<5){s=s+i;i=i+1;} return s;', 10],
    ['let x=7; if(x>5){x=42;} return x;', 42],
    ['let x=7; if(x<5){x=0;}else{x=42;} return x;', 42],
    ['return 100 / 5;', 20],
    ['return 100 % 7;', 2],
    ['return 9 * 9;', 81],
    ['return 11 + 31;', 42],
    ['return 50 - 8;', 42],
    ['return 3 * 14;', 42],
    ['return 126 / 3;', 42],
    ['return 80 % 19;', 4],
    [
      'let n=2;let c=0;while(n<20){let d=2;let p=1;while(d*d<=n){if(n%d==0){p=0;}d=d+1;}if(p==1){c=c+1;}n=n+1;}return c;',
      8,
    ],
  ];
  for (const [source, result] of cases)
    it(`${source} => ${result}`, async () => expect(await execute(source)).toBe(result));
  for (let n = 1; n <= 50; n++)
    it(`seeded arithmetic ${n}`, async () =>
      expect(await execute(`return ${n} * 3 + ${n};`)).toBe(n * 4));
});

describe('unified typecheck -> IR -> optimize -> WASM pipeline', () => {
  it('shrinks emitted WASM bytes when constant folding and DCE run', async () => {
    const src = 'let unused = 123 + 456; let x = (2 + 3) * (4 + 5) - 3; return x;';
    const unopt = compile(src, { optimize: false });
    const opt = compile(src, { optimize: true });
    expect(opt.length).toBeLessThan(unopt.length);
    expect(await execute(src, { optimize: false })).toBe(42);
    expect(await execute(src, { optimize: true })).toBe(42);
  });

  it('prunes constant if branches in IR and produces smaller WASM', async () => {
    const src = 'if (10 > 2) { return 42; } else { let d = 1 + 2; return d * 99; }';
    const unopt = compile(src, { optimize: false });
    const opt = compile(src, { optimize: true });
    expect(opt.length).toBeLessThan(unopt.length);
    expect(await execute(src)).toBe(42);
  });

  it('compiles and executes abs, min, max, and clamp intrinsics via IR', async () => {
    expect(await execute('return abs(-42);')).toBe(42);
    expect(await execute('let x = -7; return abs(x) + 3;')).toBe(10);
    expect(await execute('let a = 12; let b = 5; return min(a, b);')).toBe(5);
    expect(await execute('let a = 12; let b = 5; return max(a, b);')).toBe(12);
    expect(await execute('let x = 25; return clamp(x, 0, 10);')).toBe(10);
    expect(await execute('let x = -4; return clamp(x, 0, 10);')).toBe(0);
    expect(await execute('let x = 6; return clamp(x, 0, 10);')).toBe(6);
  });

  it('rejects unknown variables inside compile() via typechecker', () => {
    expect(() => compile('return ghost + 1;')).toThrow(/Unknown variable/);
  });

  it('lowers and optimizes control flow without throwing', () => {
    const ast = parse('let a = 0; let b = 1; let i = 0; while (i < 10) { let t = a + b; a = b; b = t; i = i + 1; } return a;');
    const ir = lower(ast);
    expect(ir.instructions.some((inst) => inst.op === 'while')).toBe(true);
    const opt = optimize(ir);
    expect(opt.instructions.length).toBeGreaterThan(0);
  });
});

describe('user-defined functions, recursion, and IR->WAT', () => {
  it('compiles and executes recursive Fibonacci and factorial', async () => {
    const fib =
      'fn fib(n: i32) -> i32 { if (n <= 1) { return n; } return fib(n - 1) + fib(n - 2); } return fib(10);';
    expect(await execute(fib)).toBe(55);
    const fact =
      'fn fact(n) { if (n <= 1) { return 1; } return n * fact(n - 1); } return fact(6);';
    expect(await execute(fact)).toBe(720);
  });

  it('compiles multiple collaborating functions', async () => {
    const src =
      'fn sq(x) { return x * x; } fn sumSq(a, b) { return sq(a) + sq(b); } return sumSq(3, 4);';
    expect(await execute(src)).toBe(25);
  });

  it('rejects wrong arity or unknown user function calls in compile()', () => {
    expect(() => compile('fn f(a, b) { return a + b; } return f(1);')).toThrow(/expects 2/);
    expect(() => compile('return nope(1);')).toThrow(/Unknown function/);
  });

  it('emits readable WAT from optimized IR including functions and control flow', async () => {
    const { disassembleWat } = await import('./watEmit');
    const wat = disassembleWat(
      'fn fib(n) { if (n <= 1) { return n; } return fib(n - 1) + fib(n - 2); } return fib(10);',
    );
    expect(wat).toContain('(func $fib');
    expect(wat).toContain('call $fib');
    expect(wat).toContain('(export "run")');
  });
});

describe('linear memory (poke/peek) and real WASM sqrt opcode', () => {
  it('computes sqrt via f64.sqrt opcode (both folded and runtime)', async () => {
    expect(await execute('return sqrt(144);')).toBe(12);
    expect(await execute('let x = 81; return sqrt(x) + 1;')).toBe(10);
    expect(await execute('let x = 200; return sqrt(x);')).toBe(14);
  });

  it('writes and reads linear memory across loops without DCE stripping poke()', async () => {
    expect(await execute('poke(0, 10); poke(4, 32); return peek(0) + peek(4);')).toBe(42);
    const arrSum =
      'let i = 0; while (i < 5) { poke(i * 4, (i + 1) * (i + 1)); i = i + 1; } let s = 0; i = 0; while (i < 5) { s = s + peek(i * 4); i = i + 1; } return s;';
    expect(await execute(arrSum)).toBe(55);
  });

  it('exports linear memory alongside run() and includes memory in WAT', async () => {
    const inst = await WebAssembly.instantiate(compile('poke(8, 777); return peek(8);'));
    expect(inst.instance.exports.memory).toBeInstanceOf(WebAssembly.Memory);
    expect((inst.instance.exports.run as () => number)()).toBe(777);
    const { disassembleWat } = await import('./watEmit');
    expect(disassembleWat('return 1;')).toContain('(memory (export "memory") 1)');
  });
});

  it('executes in-place Bubble Sort in WASM linear memory', async () => {
    const src =
      'poke(0, 50); poke(4, 10); poke(8, 40); poke(12, 20); poke(16, 30); let i = 0; while (i < 5) { let j = 0; while (j < 4 - i) { let a = peek(j * 4); let b = peek((j + 1) * 4); if (a > b) { poke(j * 4, b); poke((j + 1) * 4, a); } j = j + 1; } i = i + 1; } return peek(0) * 100 + peek(16);';
    const inst = await WebAssembly.instantiate(compile(src));
    const ret = (inst.instance.exports.run as () => number)();
    expect(ret).toBe(1050);
    const view = new Int32Array((inst.instance.exports.memory as WebAssembly.Memory).buffer);
    expect([...view.slice(0, 5)]).toEqual([10, 20, 30, 40, 50]);
  });
