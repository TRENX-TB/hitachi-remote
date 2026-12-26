import asyncio, base64, json, io, os, sys
from playwright.async_api import async_playwright
from PIL import Image

ANGLES = [-11 + 3 * i for i in range(32)]   # closed (-11°) → open (52°, frame 21) → fully down for swing (82°)
VIEW = sys.argv[1] if len(sys.argv) > 1 else 'side'
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'])
        pg = await b.new_page(viewport={'width': 1800, 'height': 820})
        pg.on('console', lambda m: print('console:', m.text))
        pg.on('pageerror', lambda e: print('pageerror:', e))
        await pg.goto(f'http://localhost:4100/render.html?view={VIEW}')
        await pg.wait_for_function('window.ready === true', timeout=60000)
        frames = []
        for a in ANGLES:
            r = await pg.evaluate(f'renderFrame({a})')
            img = Image.open(io.BytesIO(base64.b64decode(r['png'].split(',')[1]))).convert('RGBA')
            frames.append((img, r))
            print('frame', a)
        await b.close()
    # common crop box over all frames (alpha > 2)
    box = None
    for img, _ in frames:
        bb = img.getchannel('A').point(lambda v: 255 if v > 2 else 0).getbbox()
        box = bb if box is None else (min(box[0], bb[0]), min(box[1], bb[1]), max(box[2], bb[2]), max(box[3], bb[3]))
    pad = 6
    box = (max(0, box[0] - pad), max(0, box[1] - pad), box[2] + pad, box[3] + pad)
    cw, ch = box[2] - box[0], box[3] - box[1]
    OUTW = int(os.environ.get('OUTW', 640))   # sprite width in px; 1280 gives crisp @3x on iPhone
    sc = OUTW / cw
    outh = round(ch * sc)
    sheet = Image.new('RGBA', (OUTW, outh * len(frames)))
    meta = {'w': OUTW, 'h': outh, 'frames': len(frames), 'angles': ANGLES, 'tip': [], 'hinge': None}
    norm = lambda pt: [round((pt[0] - box[0]) / cw, 4), round((pt[1] - box[1]) / ch, 4)]
    for i, (img, r) in enumerate(frames):
        sheet.paste(img.crop(box).resize((OUTW, outh), Image.LANCZOS), (0, i * outh))
        meta['tip'].append([norm(r['tip'][0]), norm(r['tip'][1])])
        a = img.crop(box).resize((OUTW, outh), Image.LANCZOS).getchannel('A').load()
        sil = []
        for k in range(49):
            x = min(OUTW - 1, round(k * (OUTW - 1) / 48)); bottom = 0
            for y in range(outh - 1, -1, -1):
                if a[x, y] > 170: bottom = y + 1; break
            sil.append([round(x / OUTW, 4), round(bottom / outh, 4)])
        meta.setdefault('silhouette', []).append(sil)
        if i == 0:
            meta['hinge'] = [norm(r['hinge'][0]), norm(r['hinge'][1])]
            meta['display'] = [norm(q) for q in r['display']]
            meta['led'] = norm(r['led'])
    sfx = '' if VIEW == 'side' else f'-{VIEW}'
    sheet.save(f'unit-sprite{sfx}.webp', 'WEBP', quality=74, method=6)
    frames[0][0].crop(box).save(f'closed{sfx}.png'); frames[-1][0].crop(box).save(f'open{sfx}.png')
    json.dump(meta, open(f'unit-meta{sfx}.json', 'w'))
    print(json.dumps(meta)[:400])
asyncio.run(main())
