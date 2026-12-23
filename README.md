# WasmCompilerKit

A TypeScript compiler playground that emits WebAssembly binaries and runs them with the platform runtime.

## Quickstart

- `npm install`
- `npm run dev` to open Compiler Explorer
- `npm run typecheck`, `npm test`, `npm run build`

## Features

The language supports integer expressions, `let`, assignment, `if`/`else`, `while`, and `return`. The compiler includes a three address IR, constant folding and algebraic simplification, WebAssembly binary encoding, a readable WAT renderer, and browser execution through `WebAssembly.instantiate`. `sqrt`, `abs`, `min`, and `max` are recognized by the parser and type checker; the current binary and WAT backends support i32 expressions, so f64 intrinsic execution is not available yet. Arrays and user-defined recursive functions are not part of the current language grammar.

## Compiler pipeline

```mermaid
flowchart LR
  A[Source text] --> B[Lexer]
  B --> C[Pratt parser]
  C --> D[AST and type checker]
  D --> E[Three address IR]
  E --> F[Optimization]
  C --> G[WAT renderer]
  D --> H[WebAssembly binary emitter]
  H --> I[WebAssembly.instantiate]
  F --> J[Compiler Explorer IR view]
  G --> K[Compiler Explorer WAT tab]
```

## Architecture

`src/compiler` contains compiler logic and binary generation. `src/web` provides the React explorer. The backend exports `run: () -> i32`; `compile` and `execute` are available as imports. See [ARCHITECTURE.md](ARCHITECTURE.md).
