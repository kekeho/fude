"""もとの絵（icon.webp）から、macOS と iOS のアイコンを作る。`python3 make.py`"""
import pathlib, subprocess, tempfile
from PIL import Image, ImageChops, ImageDraw, ImageFilter

HERE = pathlib.Path(__file__).parent
OUT = HERE.parent
art = Image.open(HERE / 'icon.webp').convert('RGB')
W = art.width

def paper(im):
    """角の外の白を、内側の紙の肌で埋める。角の丸みの内側を、対角の向きに折り返して写す。"""
    corner = Image.new('L', im.size, 0)
    ImageDraw.Draw(corner).rounded_rectangle([14, 14, W - 15, W - 15], radius=int(W * 0.235), fill=255)
    corner = corner.filter(ImageFilter.GaussianBlur(5)).point(lambda v: max(0, min(255, (v - 128) * 2)))
    q = int(W * 0.12)
    fill = Image.new('RGB', im.size)
    # 絵のない所（上の中央）を、紙として敷き詰める
    tile = im.crop((int(W * 0.33), int(W * 0.015), int(W * 0.33) + q * 3, int(W * 0.015) + q))
    for y in range(0, W, q):
        for x in range(0, W, q * 3):
            t = tile
            if (y // q) % 2: t = t.transpose(Image.FLIP_TOP_BOTTOM)
            if (x // (q * 3)) % 2: t = t.transpose(Image.FLIP_LEFT_RIGHT)
            fill.paste(t, (x, y))
    return Image.composite(im, fill, corner)

full = paper(art)

def squircle(size, n=5.2):
    """Apple のアイコンの形に近い、なめらかな角。"""
    big = size * 4
    m = Image.new('L', (big, big), 0)
    c, pts = big / 2, []
    import math
    for i in range(720):
        a = math.pi * i / 360
        x, y = math.cos(a), math.sin(a)
        pts.append((c + c * math.copysign(abs(x) ** (2 / n), x), c + c * math.copysign(abs(y) ** (2 / n), y)))
    ImageDraw.Draw(m).polygon(pts, fill=255)
    return m.resize((size, size), Image.LANCZOS)

def closer(k):
    """絵の中心（本とペン）に寄って切り出す。"""
    r = W * k / 2
    cx, cy = W * 0.497, max(W * 0.482, r)
    return full.crop((int(cx - r), int(cy - r), int(cx + r), int(cy + r)))

def mac(size):
    # 小さいほど寄り、線を濃くする
    k = 0.96 if size >= 256 else 0.9 if size >= 128 else 0.82 if size >= 64 else 0.77
    body = round(size * (824 / 1024 if size >= 64 else 0.9))
    im = closer(k).resize((body, body), Image.LANCZOS)
    if size <= 64:
        # 紙の色はそのままに、線だけを濃くする
        bg = full.getpixel((W // 2, int(W * 0.05)))
        k = 1.5 if size == 64 else 1.9
        im = Image.merge('RGB', [c.point(lambda v, b=b: max(0, min(b + 4, int(b - (b - v) * k)))) for c, b in zip(im.split(), bg)])
    icon = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    at = ((size - body) // 2, (size - body) // 2 - (round(size * 0.004) if size >= 256 else 0))
    mask = squircle(body)
    if size >= 64:
        shade = Image.new('RGBA', icon.size, (0, 0, 0, 0))
        shade.paste((0, 0, 0, 76), (at[0], at[1] + round(size * 0.012)), mask)
        icon = Image.alpha_composite(icon, shade.filter(ImageFilter.GaussianBlur(size * 0.012)))
    top = Image.new('RGBA', icon.size, (0, 0, 0, 0))
    top.paste(im, at, mask)
    return Image.alpha_composite(icon, top)

with tempfile.TemporaryDirectory() as d:
    s = pathlib.Path(d) / 'icon.iconset'
    s.mkdir()
    for n in (16, 32, 128, 256, 512):
        mac(n).save(s / f'icon_{n}x{n}.png')
        mac(n * 2).save(s / f'icon_{n}x{n}@2x.png')
    subprocess.run(['iconutil', '-c', 'icns', '-o', str(OUT / 'icon.icns'), str(s)], check=True)
mac(32).save(OUT / '32x32.png')
mac(128).save(OUT / '128x128.png')
mac(256).save(OUT / '128x128@2x.png')
mac(1024).save(OUT / 'icon.png')
mac(256).save(OUT / 'icon.ico', sizes=[(16, 16), (32, 32), (48, 48), (256, 256)])
# iOS は角を自分で丸めるので、四角いまま、透けない絵を渡す
closer(0.96).resize((1024, 1024), Image.LANCZOS).save(HERE / 'ios-1024.png')

sheet = Image.new('RGB', (1500, 560), (120, 140, 160))
x = 20
for n in (512, 256, 128, 64, 32, 16):
    i = mac(n); sheet.paste(i, (x, 24), i); x += n + 20
dark = Image.new('RGB', (420, 200), (30, 32, 36)); y = 10
for n in (128, 64, 32, 16):
    i = mac(n); dark.paste(i, (y, 20), i); y += n + 14
sheet.paste(dark, (1040, 330))
sheet.paste(Image.open(HERE / 'ios-1024.png').resize((250, 250), Image.LANCZOS), (560, 300))
sheet.save('/private/tmp/claude-501/s/240874666301/scratchpad/icons.png')
