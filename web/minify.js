// Build-time minifier for the single page: node minify.js < parts.json > parts.min.json
// parts: [{ kind: 'js' | 'css' | 'html', code }]. JS: esbuild minify (whitespace, syntax, local names; top-level names
// stay, inline handlers call them). CSS: esbuild whitespace only (values and colours left exactly as written).
// HTML: indentation after a line break and comments go; a line break still separates the tags, so the page renders the same.
const esbuild = require('esbuild');
const parts = JSON.parse(require('fs').readFileSync(0, 'utf8'));
/* everything from <!-- to --> goes, except <!--[ */
function withoutComments(html) {
  let out = '', at = 0;
  for (;;) {
    const from = html.indexOf('<!--', at), to = from < 0 ? -1 : html.indexOf('-->', from + 4);
    if (to < 0) return out + html.slice(at);
    out += html[from + 4] === '[' ? html.slice(at, to + 3) : html.slice(at, from);
    at = to + 3;
  }
}
const out = parts.map(({ kind, code }) => {
  if (kind === 'js') return esbuild.transformSync(code, { loader: 'js', minify: true, target: 'esnext', legalComments: 'none' }).code.replace(/\n$/, '');
  if (kind === 'css') return esbuild.transformSync(code, { loader: 'css', minifyWhitespace: true, target: 'esnext', legalComments: 'none' }).code.replace(/\n$/, '');
  if (kind === 'html') return withoutComments(code).replace(/\n[ \t]+/g, '\n').replace(/\n{2,}/g, '\n');
  return code;
});
process.stdout.write(JSON.stringify(out));
