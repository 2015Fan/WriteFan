# 生成应用图标的小尺寸版本与 icon.ico
# 依赖：pillow（pip install pillow）
# 用法：python make-icon.py
#
# 说明：
#   icon-source.png（1024，由 make-icon.ps1 从 icon-art.png 生成）是主图；
#   20~40px 的槽位用这里手绘的简化船形（去掉双帆和波浪，只留「笔杆 + 帆 + 船身」），
#   否则细线条在任务栏尺寸会糊成一团。

from PIL import Image, ImageDraw
import io
import os
import struct

ROOT = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(ROOT, "icon-source.png")

BG = (15, 39, 49)
LINE = (143, 169, 178)


def quad(p0, p1, p2, n=28):
    pts = []
    for i in range(n + 1):
        t = i / n
        x = (1 - t) ** 2 * p0[0] + 2 * (1 - t) * t * p1[0] + t ** 2 * p2[0]
        y = (1 - t) ** 2 * p0[1] + 2 * (1 - t) * t * p1[1] + t ** 2 * p2[1]
        pts.append((x, y))
    return pts


def draw_small(size=256):
    """简化版：与小尺寸无关的细节全部去掉，保证 16~40px 认得出来。"""
    img = Image.new("RGB", (size, size), BG)
    d = ImageDraw.Draw(img)
    s = size / 128.0
    lw = max(2, round(9 * s))

    def P(x, y):
        return (x * s, y * s)

    # 船身
    d.line(quad(P(16, 66), P(64, 104), P(112, 66)), fill=LINE, width=lw, joint="curve")
    # 桅杆（笔杆）
    d.line([P(62, 16), P(62, 92)], fill=LINE, width=lw)
    # 帆：鼓起的弧 + 底边
    d.line(quad(P(62, 18), P(82, 26), P(100, 76)), fill=LINE, width=lw, joint="curve")
    d.line([P(100, 76), P(62, 76)], fill=LINE, width=lw)
    return img


def write_ico(path, items):
    """items: [(size, RGB Image)]，写成 PNG 压缩的多尺寸 ICO。"""
    blobs = []
    for size, im in items:
        buf = io.BytesIO()
        im.save(buf, format="PNG")
        blobs.append((size, buf.getvalue()))

    header = struct.pack("<HHH", 0, 1, len(blobs))
    dir_bytes = b""
    offset = 6 + 16 * len(blobs)
    data = b""
    for size, png in blobs:
        w = 0 if size >= 256 else size
        h = 0 if size >= 256 else size
        dir_bytes += struct.pack("<BBBBHHII", w, h, 0, 0, 1, 32, len(png), offset)
        offset += len(png)
        data += png

    with open(path, "wb") as f:
        f.write(header + dir_bytes + data)


def main():
    if not os.path.exists(SRC):
        raise SystemExit("缺少 icon-source.png，先跑 make-icon.ps1")

    src = Image.open(SRC).convert("RGB")
    small = draw_small(256)

    items = []
    for s in (16, 24, 32, 40):
        items.append((s, small.resize((s, s), Image.LANCZOS)))
    for s in (48, 64, 128, 256):
        items.append((s, src.resize((s, s), Image.LANCZOS)))

    write_ico(os.path.join(ROOT, "icon.ico"), items)
    small.resize((32, 32), Image.LANCZOS).save(os.path.join(ROOT, "32x32.png"))
    print("updated: icon.ico, 32x32.png")


if __name__ == "__main__":
    main()
