import paper from "./art/paper.png";
import cuddle from "./art/hug.png";
export async function poster(
  date: string,
  title: string,
  parts: { label: string; text: string; photo?: string | null }[],
) {
  const [texture, pair] = await Promise.all(
    [paper, cuddle].map(async (src) => {
      const image = new Image();
      image.src = src;
      await image.decode();
      return image;
    }),
  );
  const c = document.createElement("canvas"),
    ctx = c.getContext("2d")!;
  c.width = 1440;
  const font = "44px system-ui,sans-serif";
  ctx.font = font;
  const blocks = await Promise.all(
    parts.map(async (p) => {
      const img = new Image();
      if (p.photo) {
        img.src = "/api/photos/" + p.photo;
        await img.decode();
      }
      const lines: string[] = [];
      for (const paragraph of p.text.split("\n")) {
        let line = "";
        for (const char of paragraph) {
          if (ctx.measureText(line + char).width > 1190) {
            lines.push(line);
            line = "";
          }
          line += char;
        }
        lines.push(line);
      }
      const h = p.photo
        ? Math.round(Math.min(1050, (1200 * img.height) / img.width))
        : 0;
      return { ...p, img, lines, h };
    }),
  );
  const height =
    400 + blocks.reduce((n, b) => n + b.h + b.lines.length * 68 + 170, 0);
  const scale = Math.min(1, 7800 / height);
  c.width = Math.round(1440 * scale);
  c.height = Math.round(height * scale);
  ctx.scale(scale, scale);
  ctx.fillStyle = ctx.createPattern(texture, "repeat") ?? "#fff5e4";
  ctx.fillRect(0, 0, 1440, height);
  ctx.fillStyle = "#fffdf8af";
  ctx.fillRect(48, 48, 1344, height - 96);
  ctx.fillStyle = "#bd604f";
  ctx.font = "bold 66px system-ui";
  ctx.fillText("同一天  ♥  " + title, 120, 165, 910);
  ctx.drawImage(pair, 1060, 55, 270, (270 * pair.height) / pair.width);
  ctx.font = font;
  ctx.fillStyle = "#987761";
  ctx.fillText(date, 120, 245);
  let y = 355;
  for (const b of blocks) {
    ctx.fillStyle = "#bd604f";
    ctx.fillText(b.label, 120, y, 1190);
    y += 42;
    if (b.h) {
      const w = (b.h * b.img.width) / b.img.height;
      ctx.drawImage(b.img, (1440 - w) / 2, y, w, b.h);
      y += b.h;
    }
    ctx.fillStyle = "#503429";
    for (const line of b.lines) {
      y += 68;
      ctx.fillText(line, 120, y);
    }
    y += 128;
  }
  return c.toDataURL("image/png");
}
