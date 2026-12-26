Re-render the air conditioner picture (needs Node, Python 3 with Playwright + Pillow, and Chrome).

    npm i three@0.170
    python3 -m http.server 4100 &
    python3 render.py side     # writes unit-sprite.webp + unit-meta.json
    python3 render.py front    # writes unit-sprite-front.webp + unit-meta-front.json

Each sprite is a vertical strip of 32 frames (640 px wide), one per flap angle, closed (frame 0) to fully
down (frame 31). The meta file gives, per frame, the flap tip line, the hinge line, the blue LED position and
the unit's lower outline (all as fractions of the frame), which the air animation uses.

Copy the `.webp` files to `public/`. In the page source (`web/`), put each view's `tip`, `hinge`, `led` and
`silhouette` from the `.json` files into `UNIT_VIEWS` in `web/src/js/02-ac-geometry.js`, set its `aspect` (`w` ÷ `h`) and
change the `?v=` at the end of its `sprite` address (pictures are cached for good, so a new one needs a new address),
then rebuild `public/index.html` (`npm run build`). The "left" view is the side view mirrored.
