from pathlib import Path

from PIL import Image, ImageDraw

im = Image.new("RGB", (1024, 1024), "#fbe1c4")
d = ImageDraw.Draw(im)
brown = "#633c2a"
for x, fur, rabbit in [(324, "#e8a968", False), (696, "#fffdf0", True)]:
    for i in [-1, 1]:
        cx = x + 125 * i
        top = 138 if rabbit else 325
        d.rounded_rectangle((cx - 73, top, cx + 73, 510), 73, fur, brown, 16)
        d.rounded_rectangle(
            (cx - 36, top + 38, cx + 36, 460), 36, "#f7b4ae" if rabbit else "#ba7549"
        )
    d.ellipse((x - 222, 370, x + 222, 782), fur, brown, 16)
    for i in [-1, 1]:
        d.ellipse((x + i * 80 - 17, 540, x + i * 80 + 17, 587), brown)
        d.ellipse((x + i * 132 - 36, 594, x + i * 132 + 36, 637), "#f5998a")
    d.ellipse((x - 18, 580, x + 18, 606), brown)
    d.arc((x - 35, 572, x + 35, 640), 25, 155, brown, 10)
for x in [456, 568]:
    d.ellipse((x - 75, 692, x + 75, 842), "#de6857")
d.polygon([(394, 810), (630, 810), (512, 918)], "#de6857")
for n in [192, 512]:
    im.resize((n, n), Image.Resampling.LANCZOS).save(
        Path(__file__).resolve().parents[1] / "frontend" / "public" / f"{n}.png"
    )
