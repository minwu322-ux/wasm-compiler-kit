import { useState } from 'react';
import { compile, execute } from '../compiler/wasmEmit';
import { parse } from '../compiler/parser';
import { lower, optimize, formatIR } from '../compiler/ir';
import { disassembleWat } from '../compiler/watEmit';
import { Play, Code2, Cpu, Zap } from 'lucide-react';
const samples: Record<string, string> = {
  fib: 'let a = 0; let b = 1; let i = 0; while (i < 10) { let t = a + b; a = b; b = t; i = i + 1; } return a;',
  rec_fib:
    'fn fib(n: i32) -> i32 { if (n <= 1) { return n; } return fib(n - 1) + fib(n - 2); } return fib(10);',
  mem_sum:
    'let i = 0; while (i < 5) { poke(i * 4, (i + 1) * (i + 1)); i = i + 1; } let sum = 0; i = 0; while (i < 5) { sum = sum + peek(i * 4); i = i + 1; } return sum + sqrt(144);',
  mem_sort:
    'poke(0, 50); poke(4, 10); poke(8, 40); poke(12, 20); poke(16, 30); let i = 0; while (i < 5) { let j = 0; while (j < 4 - i) { let a = peek(j * 4); let b = peek((j + 1) * 4); if (a > b) { poke(j * 4, b); poke((j + 1) * 4, a); } j = j + 1; } i = i + 1; } return peek(0) * 100 + peek(16);',
  gcd: 'let a = 84; let b = 30; while (b != 0) { let t = a % b; a = b; b = t; } return a;',
  primes:
    'let count = 0; let n = 2; while (n < 20) { let d = 2; let prime = 1; while (d * d <= n) { if (n % d == 0) { prime = 0; } d = d + 1; } if (prime == 1) { count = count + 1; } n = n + 1; } return count;',
  matmul: 'let a = 3; let b = 7; return a * b;',
};
export function App() {
  const [source, setSource] = useState(samples.fib!);
  const [tab, setTab] = useState('AST');
  const [output, setOutput] = useState('Ready');
  const [hex, setHex] = useState('');
  const run = async () => {
    try {
      const start = performance.now();
      const value = await execute(source);
      setOutput(`${value}  ·  ${(performance.now() - start).toFixed(2)} ms`);
      setHex([...compile(source)].map((x) => x.toString(16).padStart(2, '0')).join(' '));
    } catch (e) {
      setOutput(e instanceof Error ? e.message : 'Compilation failed');
    }
  };
  let display = '';
  try {
    display =
      tab === 'AST'
        ? JSON.stringify(parse(source), null, 2)
        : tab === 'IR'
          ? formatIR(lower(parse(source)))
          : tab === 'Opt-IR'
            ? formatIR(optimize(lower(parse(source))))
            : tab === 'WAT'
              ? disassembleWat(source)
              : hex;
  } catch (e) {
    display = e instanceof Error ? e.message : '';
  }
  return (
    <main className="min-h-screen p-5 md:p-9">
      <header className="mx-auto flex max-w-6xl items-center justify-between border-b border-[var(--border)] pb-5">
        <div className="flex items-center gap-3">
          <div className="rounded-lg bg-emerald-400/15 p-2 text-emerald-300">
            <Cpu size={22} />
          </div>
          <div>
            <h1 className="text-lg font-semibold tracking-tight">WasmCompilerKit</h1>
            <p className="text-xs text-[var(--muted)]">Pure TypeScript → executable WebAssembly</p>
          </div>
        </div>
        <span className="rounded-full border border-emerald-400/30 px-3 py-1 text-xs text-emerald-300">
          ● WASM ready
        </span>
      </header>
      <section className="mx-auto mt-8 grid max-w-6xl gap-5 lg:grid-cols-2">
        <div className="overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)]">
          <div className="flex items-center justify-between border-b border-[var(--border)] px-4 py-3">
            <span className="text-sm font-medium">
              <Code2 size={15} className="mr-2 inline" />
              Source
            </span>
            <select
              aria-label="Sample program"
              className="rounded border border-[var(--border)] bg-[var(--surface-2)] px-2 py-1 text-xs"
              onChange={(e) => setSource(samples[e.target.value]!)}
            >
              {Object.keys(samples).map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </div>
          <textarea
            aria-label="Source code"
            spellCheck={false}
            value={source}
            onChange={(e) => setSource(e.target.value)}
            className="h-96 w-full bg-transparent p-5 font-mono text-sm leading-7 text-cyan-100 outline-none"
          />
          <div className="flex items-center justify-between border-t border-[var(--border)] p-3">
            <span className="text-xs text-[var(--muted)]">WasmCompilerKit · language preview</span>
            <button
              onClick={() => void run()}
              className="flex items-center gap-2 rounded-lg bg-emerald-400 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-emerald-300"
            >
              <Play size={15} />
              Run
            </button>
          </div>
        </div>
        <div className="overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)]">
          <div className="flex gap-1 border-b border-[var(--border)] p-2">
            {['AST', 'IR', 'Opt-IR', 'WAT', 'Hex-WASM'].map((t) => (
              <button
                key={t}
                onClick={() => setTab(t)}
                className={`rounded px-3 py-2 text-xs ${tab === t ? 'bg-[var(--surface-2)] text-emerald-300' : 'text-[var(--muted)]'}`}
              >
                {t}
              </button>
            ))}
          </div>
          <pre className="h-96 overflow-auto whitespace-pre-wrap break-all p-5 font-mono text-xs leading-6 text-slate-300">
            {display || 'Run to emit executable WebAssembly bytes.'}
          </pre>
          <div className="flex items-center gap-2 border-t border-[var(--border)] p-4 text-sm">
            <Zap size={16} className="text-amber-300" />
            <span className="text-[var(--muted)]">Output</span>
            <strong className="ml-auto font-mono tabular-nums text-emerald-300">{output}</strong>
          </div>
        </div>
      </section>
      <p className="mx-auto mt-6 max-w-6xl text-xs text-[var(--muted)]">
        Compiles to a real WebAssembly binary and executes via WebAssembly.instantiate.
      </p>
    </main>
  );
}
