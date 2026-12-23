import type { Expr, Program, Stmt } from './parser';

type ValueType = 'i32' | 'f64';

export function typecheck(program: Program): void {
  const fnArity = new Map<string, number>();
  for (const fn of program.functions ?? []) {
    if (fnArity.has(fn.name)) throw new TypeError(`Duplicate function '${fn.name}'`);
    fnArity.set(fn.name, fn.params.length);
  }

  const checkBlock = (statements: readonly Stmt[], scopes: Array<Map<string, ValueType>>): void => {
    const lookup = (name: string): ValueType => {
      for (let i = scopes.length - 1; i >= 0; i--) {
        const value = scopes[i]!.get(name);
        if (value) return value;
      }
      throw new TypeError(`Unknown variable '${name}'`);
    };
    const expr = (value: Expr): ValueType => {
      if (value.kind === 'number') return Number.isInteger(value.value) ? 'i32' : 'f64';
      if (value.kind === 'variable') return lookup(value.name);
      if (value.kind === 'call') {
        const types = value.args.map(expr);
        if (['sqrt', 'abs', 'min', 'max', 'clamp', 'peek', 'poke'].includes(value.name)) {
          if ((value.name === 'sqrt' || value.name === 'abs' || value.name === 'peek') && types.length !== 1)
            throw new TypeError('Invalid intrinsic arity');
          if (
            (value.name === 'min' || value.name === 'max' || value.name === 'poke') &&
            (types.length !== 2 || types[0] !== types[1])
          )
            throw new TypeError('Invalid intrinsic arguments');
          if (
            value.name === 'clamp' &&
            (types.length !== 3 || types[0] !== types[1] || types[1] !== types[2])
          )
            throw new TypeError('Invalid clamp intrinsic arguments');
          return 'i32';
        }
        const expected = fnArity.get(value.name);
        if (expected === undefined) throw new TypeError(`Unknown function '${value.name}'`);
        if (types.length !== expected)
          throw new TypeError(
            `Function '${value.name}' expects ${expected} arg(s), got ${types.length}`,
          );
        return 'i32';
      }
      if (value.kind === 'unary') return expr(value.value);
      const left = expr(value.left);
      const right = expr(value.right);
      return ['==', '!=', '<', '>', '<=', '>=', '&&', '||'].includes(value.op)
        ? 'i32'
        : left === 'f64' || right === 'f64'
          ? 'f64'
          : 'i32';
    };

    scopes.push(new Map());
    for (const statement of statements) {
      if (statement.kind === 'let') {
        const scope = scopes.at(-1)!;
        if (scope.has(statement.name))
          throw new TypeError(`Duplicate variable '${statement.name}'`);
        scope.set(statement.name, expr(statement.value));
      } else if (statement.kind === 'assign') {
        if (lookup(statement.name) !== expr(statement.value))
          throw new TypeError(`Type mismatch assigning '${statement.name}'`);
      } else if (statement.kind === 'return' || statement.kind === 'expr') expr(statement.value);
      else {
        expr(statement.test);
        if (statement.kind === 'if') {
          checkBlock(statement.yes, scopes);
          if (statement.no.length) checkBlock(statement.no, scopes);
        } else checkBlock(statement.body, scopes);
      }
    }
    scopes.pop();
  };

  for (const fn of program.functions ?? []) {
    const paramScope = new Map<string, ValueType>();
    for (const p of fn.params) {
      if (paramScope.has(p)) throw new TypeError(`Duplicate parameter '${p}'`);
      paramScope.set(p, 'i32');
    }
    checkBlock(fn.body, [paramScope]);
  }
  checkBlock(program.statements, [new Map()]);
}
