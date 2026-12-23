# WasmCompilerKit

![CI](https://github.com/minwu322-ux/wasm-compiler-kit/actions/workflows/ci.yml/badge.svg)
![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)

![Preview](docs/preview.png)

Pure TypeScript compiler and interactive playground that compiles a compact typed imperative language straight into executable WebAssembly binaries 鈥?with **no external compiler toolchain or WABT dependency**.

## Pipeline

Every compilation runs through one unified pipeline:

```text
Source 鈫?Lexer 鈫?Parser (AST) 鈫?Typechecker 鈫?IR Lowering 鈫?Optimizer 鈫?WASM Binary Emitter 鈫?WebAssembly.instantiate
                                                                     鈫?WAT Disassembler
```

## Features

- **Control flow & lexical scoping**: `let`, assignments, `if / else if / else`, `while` loops, and nested blocks.
- **User-defined functions & recursion**: `fn fib(n: i32) -> i32 { ... }` emitting multi-function WASM binaries (`type`, `func`, `memory`, `export`, `code` sections).
- **Linear memory (64 KiB page)**: Exported `memory` with `poke(addr, val)` (`i32.store`) and `peek(addr)` (`i32.load`) marked side-effect safe so dead-code elimination never strips stores.
- **Built-in intrinsics**: `abs`, `min`, `max`, `clamp`, and hardware `sqrt` (`f64.convert_i32_s 鈫?f64.sqrt 鈫?i32.trunc_f64_s`).
- **Sound IR Optimizer**: Constant folding, algebraic simplification (`+0`, `-0`, `*1`, `*0`, `x-x`), copy propagation, constant branch pruning, loop-safe slot invalidation, and dead-code elimination (verified to shrink emitted WASM bytes).
- **Interactive Playground**: Inspect `AST`, `IR`, `Opt-IR`, `WAT`, and `Hex-WASM` tabs alongside live in-browser execution.

## Quickstart

```bash
npm install
npm run dev       # Launch playground UI
npm test          # Vitest suite (108 tests)
npm run build     # TypeScript check + production build
```

## Scope & Honest Boundaries

- Single-module `i32`-focused educational compiler (`sqrt` converts through `f64` internally and truncates back to `i32`).
- No strings, structs, heap allocator, or JS/WASI import table yet.
