"""Puts a rehearsal's pictures on one sheet: python3 sheet.py out.jpg columns width picture ..."""
import sys
from PIL import Image, ImageDraw

out, columns, width, *files = sys.argv[1:]
columns, width = int(columns), int(width)
pictures = [Image.open(f).convert('RGB') for f in files]
pictures = [p.resize((width, round(p.height * width / p.width)), Image.LANCZOS) for p in pictures]
rows = [pictures[i:i + columns] for i in range(0, len(pictures), columns)]
heights = [max(p.height for p in r) + 18 for r in rows]
sheet = Image.new('RGB', (columns * (width + 6), sum(heights)), '#222')
draw = ImageDraw.Draw(sheet)
y = 0
for r, row in enumerate(rows):
    for c, p in enumerate(row):
        sheet.paste(p, (c * (width + 6), y + 16))
        draw.text((c * (width + 6) + 2, y + 2), files[r * columns + c].rsplit('/', 1)[-1][:-4], fill='white')
    y += heights[r]
sheet.save(out, quality=85)
