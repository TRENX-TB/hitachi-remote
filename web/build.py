#!/usr/bin/env python3
"""Build the AC Remote's single page (public/index.html) from the iOS 27 kit's page and the app's own parts.

    python3 build.py kit/ios27-template.html src <out/index.html>        (MINIFY=0 for a readable page)

- The kit's file is never edited. Its <head>, styles and engine go into the page as they are; only the app's name, icons and
  storage prefix are filled in here. The kit's own example screens are left out.
- src/app.css, src/body.html and src/js/*.js are the app itself; the scripts are joined in the order they are numbered.
"""
import sys, os, re, json, pathlib, subprocess
kit = pathlib.Path(sys.argv[1]).read_text()
src = pathlib.Path(sys.argv[2]); out = pathlib.Path(sys.argv[3])

def fill(text, old, new):
    """Replace something the kit must have exactly once, so a changed kit stops the build instead of being half used."""
    assert text.count(old) == 1, f'expected once in the kit, found {text.count(old)} times: {old!r}'
    return text.replace(old, new)

head, rest = kit.split('\n</style>\n', 1)                       # the kit's <head>: its script and its styles
engine = rest[rest.rindex('\n<script>\n') + 10:]                # the kit's script ...
engine = engine[:re.search(r'^/\* .*YOUR APP', engine, re.M).start()]   # ... up to where an app's own code begins
head = fill(head, '<meta name="apple-mobile-web-app-title" content="My App">', '<meta name="apple-mobile-web-app-title" content="AC Remote">')
head = fill(head, '<title>My App</title>', '<title>Hitachi Remote</title>\n<link rel="manifest" href="/manifest.webmanifest">\n<link rel="apple-touch-icon" href="/apple-touch-icon.png">\n<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png">\n<link rel="icon" type="image/png" sizes="192x192" href="/icon-192.png">')
head = fill(head, "var LG_KEY = 'lg_';", "var LG_KEY = 'hr_';")    # each app built from the kit needs its own storage prefix

# no haptics in this app: the kit's own calls stay, and do nothing
a = engine.index("const hapticInput = $('#haptic input')"); z = "hapticInput.addEventListener('click', e => e.stopPropagation());"
engine = fill(engine, engine[a:engine.index(z, a) + len(z)], 'function haptic() {}')

html = '\n'.join([
    head, (src / 'app.css').read_text() + (src / 'setup.css').read_text() + '</style>', '</head>', '<body>',
    (src / 'body.html').read_text(),
    '<script>\n' + engine,
    '\n'.join(f.read_text() for f in sorted((src / 'js').glob('*.js'))),
    '</script>\n</body>\n</html>\n',
])
# Minify for shipping (MINIFY=0 to skip): scripts and styles through esbuild, markup without indentation or comments.
if os.environ.get('MINIFY', '1') != '0':
    seg = re.split(r'(</?(?:script|style)\b[^>]*>)', html, flags=re.I)
    kinds, mode = [], 'html'
    for i, x in enumerate(seg):                                 # every second piece is a tag
        kinds.append('tag' if i % 2 else mode)
        if i % 2: mode = 'html' if x[1] == '/' else 'js' if x[1:7].lower() == 'script' else 'css'
    parts = [{'kind': k, 'code': x} for k, x in zip(kinds, seg)]
    mini = json.loads(subprocess.run(['node', str(pathlib.Path(__file__).parent / 'minify.js')], input=json.dumps(parts), capture_output=True, text=True, check=True).stdout)
    html = ''.join(mini)
out.write_text(html); print('wrote', out, len(html), 'bytes')
