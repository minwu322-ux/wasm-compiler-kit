import { lex, type Token } from './lexer';
export type Intrinsic = 'sqrt' | 'abs' | 'min' | 'max' | 'clamp';
export type Expr =
  | { kind: 'call'; name: Intrinsic; args: Expr[] }
  | { kind: 'number'; value: number }
  | { kind: 'variable'; name: string }
  | { kind: 'binary'; op: string; left: Expr; right: Expr }
  | { kind: 'unary'; op: string; value: Expr };
export type Stmt =
  | { kind: 'let'; name: string; value: Expr }
  | { kind: 'assign'; name: string; value: Expr }
  | { kind: 'return'; value: Expr }
  | { kind: 'expr'; value: Expr }
  | { kind: 'if'; test: Expr; yes: Stmt[]; no: Stmt[] }
  | { kind: 'while'; test: Expr; body: Stmt[] };
export interface Program {
  readonly statements: Stmt[];
}
export class Parser {
  private at = 0;
  private readonly tokens: Token[];
  constructor(source: string) {
    this.tokens = lex(source);
  }
  private peek(): Token {
    return this.tokens[this.at]!;
  }
  private take(): Token {
    return this.tokens[this.at++]!;
  }
  private accept(value: string): boolean {
    if (this.peek().value === value) {
      this.at++;
      return true;
    }
    return false;
  }
  private expect(value: string): void {
    if (!this.accept(value)) throw new SyntaxError(`Expected '${value}' at ${this.peek().offset}`);
  }
  parse(): Program {
    const statements = this.block(false);
    if (this.peek().kind !== 'eof') throw new SyntaxError('Unexpected trailing token');
    return { statements };
  }
  private block(braced: boolean): Stmt[] {
    if (braced) this.expect('{');
    const result: Stmt[] = [];
    while (this.peek().kind !== 'eof' && (!braced || this.peek().value !== '}'))
      result.push(this.statement());
    if (braced) this.expect('}');
    return result;
  }
  private statement(): Stmt {
    if (this.accept('let')) {
      const name = this.take();
      if (name.kind !== 'identifier') throw new SyntaxError('Expected variable name');
      this.expect('=');
      const value = this.expression();
      this.accept(';');
      return { kind: 'let', name: name.value, value };
    }
    if (this.accept('return')) {
      const value = this.expression();
      this.accept(';');
      return { kind: 'return', value };
    }
    if (this.accept('if')) {
      const test = this.condition();
      const yes = this.block(true);
      const no = this.accept('else')
        ? this.peek().value === 'if'
          ? [this.statement()]
          : this.block(true)
        : [];
      return { kind: 'if', test, yes, no };
    }
    if (this.accept('while'))
      return { kind: 'while', test: this.condition(), body: this.block(true) };
    if (this.peek().kind === 'identifier' && this.tokens[this.at + 1]?.value === '=') {
      const name = this.take().value;
      this.take();
      const value = this.expression();
      this.accept(';');
      return { kind: 'assign', name, value };
    }
    const value = this.expression();
    this.accept(';');
    return { kind: 'expr', value };
  }
  private condition(): Expr {
    if (this.accept('(')) {
      const value = this.expression();
      this.expect(')');
      return value;
    }
    return this.expression();
  }
  private expression(min = 0): Expr {
    let left: Expr;
    if (this.accept('-')) left = { kind: 'unary', op: '-', value: this.expression(8) };
    else if (this.accept('!')) left = { kind: 'unary', op: '!', value: this.expression(8) };
    else if (this.accept('(')) {
      left = this.expression();
      this.expect(')');
    } else {
      const token = this.take();
      if (token.kind === 'number') left = { kind: 'number', value: Number(token.value) };
      else if (token.value === 'true' || token.value === 'false')
        left = { kind: 'number', value: token.value === 'true' ? 1 : 0 };
      else if (token.kind === 'identifier') {
        if (this.accept('(')) {
          if (!['sqrt', 'abs', 'min', 'max', 'clamp'].includes(token.value))
            throw new SyntaxError(`Unknown intrinsic ${token.value}`);
          const args = [this.expression()];
          while (this.accept(',')) args.push(this.expression());
          this.expect(')');
          const expectedArity =
            token.value === 'clamp' ? 3 : ['min', 'max'].includes(token.value) ? 2 : 1;
          if (args.length !== expectedArity)
            throw new SyntaxError('Invalid intrinsic arity');
          left = { kind: 'call', name: token.value as Intrinsic, args };
        } else left = { kind: 'variable', name: token.value };
      } else throw new SyntaxError(`Expected expression at ${token.offset}`);
    }
    const precedence: Record<string, number> = {
      '||': 1,
      '&&': 2,
      '==': 3,
      '!=': 3,
      '<': 4,
      '>': 4,
      '<=': 4,
      '>=': 4,
      '+': 5,
      '-': 5,
      '*': 6,
      '/': 6,
      '%': 6,
    };
    while ((precedence[this.peek().value] ?? 0) > min) {
      const op = this.take().value;
      left = { kind: 'binary', op, left, right: this.expression(precedence[op]!) };
    }
    return left;
  }
}
export function parse(source: string): Program {
  return new Parser(source).parse();
}
