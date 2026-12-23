# The engine's typeface

`B612-Regular.ttf` is B612, drawn by Intactile Design with Airbus and ENAC for reading cockpit
displays: open shapes, wide counters, and a 1, l and I that can't be confused. It is under the SIL
Open Font License 1.1 (`OFL.txt`). Downloaded from
<https://github.com/google/fonts/tree/main/ofl/b612>; the project lives at
<https://github.com/polarsys/b612>.

`atlas.png` is made from it by `node tools/gen-font.mjs`, along with `engine/ui/font.blood`. Don't
edit either by hand.

## Atlas format

- 2048 x 2048, 8-bit greyscale PNG. A browser decodes it to red = green = blue = value, alpha = 255.
- 16 x 16 cells of 128 texels. Cell 0 is at the top left; cells run left to right, then down.
- `value = 0.5 + distance / 24`, clamped, where `distance` is in texels and positive inside a glyph.
  The edge is 0.5 and the field reaches 12 texels to either side.
- Values are distances, not colours: upload without an sRGB format, premultiplying or colour
  conversion.
- Glyphs stay 8 texels clear of their cell's edge.
- Text is usually drawn smaller than the atlas, so it needs mipmaps and trilinear filtering.

## The face for names

`anybody-800.woff2` is Anybody by Etcetera Type Co, at weight 800 and any width from 80 to 150 %, with
Latin letters only, under the same licence (`anybody-OFL.txt`). It is the site's own, from `site/fonts`.
`host/title.js` has the browser write the name of the world that is on its way with it.
