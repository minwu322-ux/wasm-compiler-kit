# Architecture

`lexer.ts` converts source to offset-bearing tokens. `parser.ts` builds an expression/statement AST using precedence climbing. `typechecker.ts` validates lexical variable scopes and inferred i32/f64 compatibility (backend subset remains i32). `ir.ts` creates three-address instructions and runs deterministic constant folding and dead-code removal. `wasmEmit.ts` encodes standard WebAssembly type, function, export and code sections using unsigned LEB128 and emits executable i32 instructions. Its stable ABI is `() -> i32`, exported as `run`.

The compiler modules have no DOM dependency. `src/web` hosts the React/Vite UI and invokes the same compiler/runtime APIs. Unsupported syntax fails explicitly rather than silently generating a fake result. Memory, arrays, f64 and user-defined functions are intentionally not implemented by this initial backend.

Invariant: emitted modules begin with the WebAssembly magic/version and are validated/executed by the host engine in tests; source values are currently i32.
