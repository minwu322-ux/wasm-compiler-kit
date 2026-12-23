import type { Expr, Program, Stmt } from './parser';

type ValueType = 'i32' | 'f64';
export function typecheck(program: Program): void {
  const scopes: Array<Map<string, ValueType>> = [new Map()];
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
      if ((value.name === 'sqrt' || value.name === 'abs') && types.length !== 1)
        throw new TypeError('Invalid intrinsic arity');
      if (
        (value.name === 'min' || value.name === 'max') &&
        (types.length !== 2 || types[0] !== types[1])
      )
        throw new TypeError('Invalid intrinsic arguments');
      if (
        value.name === 'clamp' &&
        (types.length !== 3 || types[0] !== types[1] || types[1] !== types[2])
      )
        throw new TypeError('Invalid clamp intrinsic arguments');
      return value.name === 'sqrt' ? 'f64' : (types[0] ?? 'i32');
    }
    if (value.kind === 'unary') return expr(value.value);
    const left = expr(value.left),
      right = expr(value.right);
    return ['==', '!=', '<', '>', '<=', '>=', '&&', '||'].includes(value.op)
      ? 'i32'
      : left === 'f64' || right === 'f64'
        ? 'f64'
        : 'i32';
  };
  const block = (statements: readonly Stmt[]): void => {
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
          block(statement.yes);
          if (statement.no.length) block(statement.no);
        } else block(statement.body);
      }
    }
    scopes.pop();
  };
  block(program.statements);
}
