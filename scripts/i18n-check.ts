/** Reject unlocalized student copy and incomplete catalogues in every supported language. */
import ts from 'typescript';
import { messages, normalizeMessage } from '../src/i18n/translate';
import { validateCatalogs } from '../src/i18n/validate';
import { SUPPORTED_LOCALES } from '../src/i18n/locale';

const untranslated = new Set<string>(validateCatalogs());
const invariant = new Set(['XP', 'VS', 'TT:', 'ms', 's', 'vs', 'WASM', 'H0', 'H1', 'H2', 'H3', 'Atari', 'Snapback', 'Nex']);
const check = (text: string, file: string) => {
  const key = normalizeMessage(text);
  if (/\p{L}/u.test(key) && !invariant.has(key) && !/^https?:|^wss?:|^projetosdre\./.test(key) && !Object.hasOwn(messages, key)) untranslated.add(`${file}: ${key}`);
};

for (const locale of SUPPORTED_LOCALES) {
  const file = `src/i18n/${locale}.json`, seen = new Set<string>();
  const walk = (n: ts.Node) => {
    if (ts.isPropertyAssignment(n) && ts.isStringLiteral(n.name)) {
      if (seen.has(n.name.text)) untranslated.add(`${file}: duplicate key: ${n.name.text}`);
      seen.add(n.name.text);
    }
    ts.forEachChild(n, walk);
  };
  walk(ts.parseJsonText(file, await Bun.file(file).text()));
}

const isNullishOr = (n: ts.Node): n is ts.BinaryExpression => ts.isBinaryExpression(n) && [ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(n.operatorToken.kind);
for (const file of new Bun.Glob('src/**/*.tsx').scanSync('.')) {
  if (/\.test\.|Admin|admin\/|vignettes|frontend/.test(file)) continue;
  const source = ts.createSourceFile(file, await Bun.file(file).text(), ts.ScriptTarget.Latest, true);
  const displayValue = (n: ts.Node) => {
    if (ts.isStringLiteralLike(n)) check(n.text, file);
    else if (ts.isTemplateExpression(n)) check(n.head.text + n.templateSpans.map((s, i) => `{${i}}${s.literal.text}`).join(''), file);
    else if (ts.isConditionalExpression(n)) { displayValue(n.whenTrue); displayValue(n.whenFalse); }
    else if (isNullishOr(n)) { displayValue(n.left); displayValue(n.right); }
  };
  const unwrapped = (n: ts.Node, ctx: string) => {
    if (ts.isStringLiteralLike(n) && /\p{L}/u.test(n.text)) untranslated.add(`${file}: unwrapped ${ctx}: ${n.text}`);
    else if (ts.isTemplateExpression(n) && /\p{L}/u.test(n.head.text + n.templateSpans.map(s => s.literal.text).join(''))) untranslated.add(`${file}: unwrapped ${ctx}: ${n.getText(source)}`);
    else if (ts.isConditionalExpression(n)) { unwrapped(n.whenTrue, ctx); unwrapped(n.whenFalse, ctx); }
    else if (isNullishOr(n)) { unwrapped(n.left, ctx); unwrapped(n.right, ctx); }
  };
  const visit = (n: ts.Node) => {
    if (ts.isCallExpression(n) && ['t', 'msg'].includes(n.expression.getText(source)) && n.arguments[0]) displayValue(n.arguments[0]);
    if (ts.isVariableDeclaration(n) && n.name.getText(source) === 'REGRAS' && n.initializer && ts.isArrayLiteralExpression(n.initializer)) n.initializer.elements.forEach(displayValue);
    if (ts.isJsxText(n) && /\p{L}/u.test(n.text)) untranslated.add(`${file}: unwrapped JSX: ${normalizeMessage(n.text)}`);
    if (ts.isJsxAttribute(n) && ['aria-label', 'title', 'placeholder', 'alt'].includes(n.name.getText(source)) && n.initializer) {
      if (ts.isStringLiteral(n.initializer)) unwrapped(n.initializer, n.name.getText(source));
      if (ts.isJsxExpression(n.initializer) && n.initializer.expression) unwrapped(n.initializer.expression, n.name.getText(source));
    }
    if (ts.isJsxExpression(n) && n.expression && (ts.isJsxElement(n.parent) || ts.isJsxFragment(n.parent))) unwrapped(n.expression, 'JSX expression');
    ts.forEachChild(n, visit);
  };
  visit(source);
}

if (untranslated.size) { console.error([...untranslated].join('\n')); process.exitCode = 1; }
else console.log(`${SUPPORTED_LOCALES.join(', ')}: ${Object.keys(messages).length} messages each; catalogue parity, placeholders, JSX, accessible labels and game rules covered.`);
