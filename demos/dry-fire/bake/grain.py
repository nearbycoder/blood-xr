# Makes the grain of every other board in the place: python3 grain.py <folder to write>
# It holds only how much darker a board is there than at its palest, so that it can lie over light baked per corner.
import bench
from bench import *

# Four strips. A little of each strip's end shows as the gap where two boards meet.
WIDE, HIGH = 1024, 512

if __name__ == '__main__':
    rows = []
    for i, seed in enumerate((5, 12, 27, 41)):
        box = (8, 8 + 256 * i, 2032, 240)
        plank(box, seed, [])
        x0, y0, w, h = box
        colour = (bench.sheet.colour[y0:y0 + h, x0:x0 + w] / 255) ** 2.2 @ [0.2126, 0.7152, 0.0722]
        # The big stains of the bench would be known again on every wall.
        level = np.maximum(soft(colour, 60, wrap=False), 1e-4)
        colour = colour * (np.median(colour) / level) ** 0.8
        lean = bench.sheet.shape[y0:y0 + h, x0:x0 + w, :2] - 128
        # Light from above and one side picks out the pores and the splits.
        dark = 1 - colour / np.percentile(colour, 93) * (1 - np.clip(0.004 * (lean[:, :, 1] + 0.4 * lean[:, :, 0]), -0.2, 0.3))
        y = np.abs((np.arange(h) + 0.5) / h * 2 - 1)[:, None]
        x = (np.arange(w) + 0.5) / w
        x = np.minimum(x, 1 - x)[None] * STRIP
        rag = 0.0007 * cloud(h, w, (3, 90, 1.0), round_=False)
        gap = np.maximum(smooth(1 - 0.0034 / 0.072, 1 - 0.0012 / 0.072, y + rag / 0.072), smooth(0.0030, 0.0008, x + rag))
        soft_ = np.maximum(smooth(0.88, 1.0, y), smooth(0.012, 0.0, x)) * 0.25
        dark = np.clip(dark, 0, 1) * 0.85
        dark = 1 - (1 - dark) * (1 - 0.93 * gap) * (1 - soft_)
        rows.append(np.asarray(Image.fromarray(np.uint8(np.clip(dark, 0, 1) * 255)).resize((WIDE, HIGH // 4), Image.LANCZOS)))
    alpha = Image.fromarray(np.concatenate(rows))
    picture = Image.merge('RGBA', [Image.new('L', alpha.size, 255)] * 3 + [alpha])
    picture.save(f'{sys.argv[1]}/grain.webp', quality=20, alpha_quality=40, method=6)
    print(os.path.getsize(f'{sys.argv[1]}/grain.webp') // 1024, 'KB', [round(float(r.mean()) / 255, 3) for r in rows])
