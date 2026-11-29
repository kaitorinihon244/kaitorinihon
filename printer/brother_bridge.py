#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
買取日本 receipt printer bridge for the Brother QL-820NWB(c) (62 mm tape).

Runs on a PC at the main office. Every few seconds it asks the order relay for the next receipt
(the same print queue the Epson setup uses), draws it as a 62 mm image and prints it.

  python brother_bridge.py              run (polls forever)
  python brother_bridge.py --preview    draw a sample receipt to preview.png, no printer needed
  python brother_bridge.py --test       print a sample receipt on the printer
  python brother_bridge.py --once       fetch and print at most one waiting receipt, then stop

Settings are in config.json next to this file (copy config.example.json). The key is a secret: never commit it.
"""
import json
import os
import sys
import time
import traceback
import urllib.parse
import urllib.request
from datetime import datetime

from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
WIDTH = 696  # printable dots of 62 mm tape at 300 dpi
MARGIN = 14
FONTS_REG = [r"C:\Windows\Fonts\YuGothM.ttc", r"C:\Windows\Fonts\meiryo.ttc", r"C:\Windows\Fonts\msgothic.ttc",
             "/System/Library/Fonts/ヒラギノ角ゴシック W4.ttc", "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc"]
FONTS_BOLD = [r"C:\Windows\Fonts\YuGothB.ttc", r"C:\Windows\Fonts\meiryob.ttc", r"C:\Windows\Fonts\msgothic.ttc",
              "/System/Library/Fonts/ヒラギノ角ゴシック W6.ttc", "/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc"]
LOG = os.path.join(HERE, "bridge.log")


def log(msg):
    line = "%s %s" % (datetime.now().strftime("%Y-%m-%d %H:%M:%S"), msg)
    print(line, flush=True)
    try:
        with open(LOG, "a", encoding="utf-8") as f:
            f.write(line + "\n")
        if os.path.getsize(LOG) > 1_000_000:  # keep the log small
            os.replace(LOG, LOG + ".old")
    except OSError:
        pass


def load_config():
    path = os.path.join(HERE, "config.json")
    if not os.path.exists(path):
        sys.exit("config.json not found. Copy config.example.json to config.json and fill it in.")
    with open(path, encoding="utf-8") as f:
        cfg = json.load(f)
    cfg.setdefault("site", "https://kaitorinihon.jp")
    cfg.setdefault("interval", 10)
    cfg.setdefault("model", "QL-820NWB")
    cfg.setdefault("label", "62")
    cfg.setdefault("backend", "network")
    cfg.setdefault("copies", 1)
    return cfg


# ---------------------------------------------------------------- drawing
def find_font(paths, override=None):
    for p in ([override] if override else []) + paths:
        if p and os.path.exists(p):
            return p
    sys.exit("No Japanese font found. Set \"font\" in config.json to a .ttc/.ttf file.")


class Fonts:
    def __init__(self, override=None):
        self.reg = find_font(FONTS_REG, override)
        self.bold = find_font(FONTS_BOLD, override)
        self.cache = {}

    def get(self, size, bold=False):
        k = (size, bold)
        if k not in self.cache:
            self.cache[k] = ImageFont.truetype(self.bold if bold else self.reg, size)
        return self.cache[k]


def yen(n):
    return "¥{:,}".format(int(n or 0))


def wrap(draw, text, font, max_w):
    """Break text into lines that fit max_w (character by character, works for Japanese)."""
    lines, cur = [], ""
    for ch in str(text):
        if ch == "\n":
            lines.append(cur)
            cur = ""
            continue
        if draw.textlength(cur + ch, font=font) <= max_w:
            cur += ch
        else:
            lines.append(cur)
            cur = ch
    lines.append(cur)
    return lines


# Code 39: n = narrow, w = wide (3 wide elements in each pattern)
CODE39 = {
    "0": "nnnwwnwnn", "1": "wnnwnnnnw", "2": "nnwwnnnnw", "3": "wnwwnnnnn", "4": "nnnwwnnnw", "5": "wnnwwnnnn",
    "6": "nnwwwnnnn", "7": "nnnwnnwnw", "8": "wnnwnnwnn", "9": "nnwwnnwnn", "A": "wnnnnwnnw", "B": "nnwnnwnnw",
    "C": "wnwnnwnnn", "D": "nnnnwwnnw", "E": "wnnnwwnnn", "F": "nnwnwwnnn", "G": "nnnnnwwnw", "H": "wnnnnwwnn",
    "I": "nnwnnwwnn", "J": "nnnnwwwnn", "K": "wnnnnnnww", "L": "nnwnnnnww", "M": "wnwnnnnwn", "N": "nnnnwnnww",
    "O": "wnnnwnnwn", "P": "nnwnwnnwn", "Q": "nnnnnnwww", "R": "wnnnnnwwn", "S": "nnwnnnwwn", "T": "nnnnwnwwn",
    "U": "wwnnnnnnw", "V": "nwwnnnnnw", "W": "wwwnnnnnn", "X": "nwnnwnnnw", "Y": "wwnnwnnnn", "Z": "nwwnwnnnn",
    "-": "nwnnnnwnw", ".": "wwnnnnwnn", " ": "nwwnnnwnn", "*": "nwnnwnwnn", "$": "nwnwnwnnn", "/": "nwnwnnnwn",
    "+": "nwnnnwnwn", "%": "nnnwnwnwn",
}


def code39_bars(text, narrow, wide):
    """Returns the list of (is_bar, width) for *text* in Code 39."""
    out = []
    for i, ch in enumerate("*" + text + "*"):
        if i:
            out.append((False, narrow))  # gap between characters
        for j, e in enumerate(CODE39[ch]):
            out.append((j % 2 == 0, wide if e == "w" else narrow))
    return out


def draw_code39(img_draw, x_center, y, text, height):
    text = "".join(c for c in str(text).upper() if c in CODE39 and c != "*") or "X"
    for narrow, wide in ((3, 8), (2, 5), (1, 3)):
        bars = code39_bars(text, narrow, wide)
        total = sum(w for _, w in bars)
        if total <= WIDTH - 2 * MARGIN:
            break
    x = x_center - total // 2
    for is_bar, w in bars:
        if is_bar:
            img_draw.rectangle([x, y, x + w - 1, y + height - 1], fill=0)
        x += w
    return text


def render(receipt, fonts):
    """Draws a receipt dict (see relay/Bot.gs queuePrint_) as a 1-bit image 696 px wide."""
    probe = ImageDraw.Draw(Image.new("L", (WIDTH, 10), 255))
    inner = WIDTH - 2 * MARGIN
    ops = []  # (kind, ...) collected first so the height is known

    def text(t, size, bold=False, align="left", gap=6):
        f = fonts.get(size, bold)
        for ln in wrap(probe, t, f, inner):
            ops.append(("text", ln, f, align, size + gap))

    def rule():
        ops.append(("rule", 14))

    def space(h):
        ops.append(("space", h))

    text("買取日本", 54, True, "center", 4)
    text("Kaitori Nihon / Royal Japan", 22, False, "center", 8)
    space(6)
    text(receipt.get("title", ""), 32, True, "center", 8)
    rule()
    text("受付番号: %s" % receipt.get("id", ""), 28, True)
    text("受付日時: %s" % receipt.get("at", ""), 24)
    for lab, val in receipt.get("info", []):
        text("%s: %s" % (lab, val), 24)
    items = receipt.get("items") or []
    if items:
        rule()
        text("【商品】", 24, True)
        for it in items:
            text(it.get("n", ""), 24)
            amount = yen(it["a"]) if it.get("a") else "—"
            text("x%s    %s" % (it.get("q", 1), amount), 26, True, "right", 10)
    rule()
    text("%s  %s" % (receipt.get("totalLabel", "合計"), yen(receipt.get("total", 0))), 34, True, "right", 10)
    for n in receipt.get("notes", []):
        text(n, 22)
    space(14)
    ops.append(("barcode", str(receipt.get("id", "X"))))
    space(10)
    text("株式会社ROYAL JAPAN", 22, False, "center", 8)
    space(30)

    height = MARGIN
    for op in ops:
        height += op[4] if op[0] == "text" else (120 if op[0] == "barcode" else op[1])
    img = Image.new("L", (WIDTH, height + MARGIN), 255)
    d = ImageDraw.Draw(img)
    y = MARGIN
    for op in ops:
        if op[0] == "text":
            _, t, f, align, adv = op
            w = d.textlength(t, font=f)
            x = MARGIN if align == "left" else (WIDTH - MARGIN - w if align == "right" else (WIDTH - w) / 2)
            d.text((x, y), t, font=f, fill=0)
            y += adv
        elif op[0] == "rule":
            d.line([(MARGIN, y + 6), (WIDTH - MARGIN, y + 6)], fill=0, width=2)
            y += op[1]
        elif op[0] == "space":
            y += op[1]
        elif op[0] == "barcode":
            shown = draw_code39(d, WIDTH // 2, y, op[1], 80)
            hf = fonts.get(22)
            d.text(((WIDTH - d.textlength(shown, font=hf)) / 2, y + 86), shown, font=hf, fill=0)
            y += 120
    return img.convert("1")


SAMPLE = {
    "kind": "buyback", "id": "KT-261129-1234", "at": "2026/11/29 21:00", "title": "買取申込（郵送）",
    "info": [["お名前", "山田 太郎"], ["電話", "08012345678"], ["発送予定", "2026-12-01"], ["ご住所", "〒171-0021 東京都豊島区西池袋1-1-1"]],
    "items": [{"n": "iPhone 16 Pro 256GB（新品）", "q": 2, "a": 240000}, {"n": "Nintendo Switch 2 日本語・国内専用", "q": 1, "a": 0}],
    "total": 240000, "totalLabel": "買取予定合計（上限）", "notes": ["※金額は上限です。検品後に確定します。", "備考: 午前中に発送予定"],
}


# ---------------------------------------------------------------- printing
def send_to_printer(img, cfg):
    # brother_ql (inventree fork) is imported here so --preview works without it
    if not hasattr(Image, "ANTIALIAS"):
        Image.ANTIALIAS = Image.LANCZOS  # older brother_ql versions still use the old name
    from brother_ql.backends.helpers import send
    from brother_ql.conversion import convert
    from brother_ql.raster import BrotherQLRaster

    qlr = BrotherQLRaster(cfg["model"])
    qlr.exception_on_warning = True
    convert(qlr=qlr, images=[img] * int(cfg["copies"]), label=cfg["label"], rotate="0", threshold=70.0,
            dither=False, compress=False, red=False, dpi_600=False, hq=True, cut=True)
    send(instructions=qlr.data, printer_identifier=cfg["printer"], backend_identifier=cfg["backend"], blocking=True)


# ---------------------------------------------------------------- relay
def http_json(url, timeout=30):
    req = urllib.request.Request(url, headers={"User-Agent": "kaitori-print-bridge"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8"))


class Relay:
    def __init__(self, cfg):
        self.cfg = cfg
        self.url = cfg.get("relay") or ""

    def base(self):
        if not self.url:
            self.url = http_json(self.cfg["site"].rstrip("/") + "/data/catalog.json")["relay"]
        return self.url

    def call(self, **params):
        params["key"] = self.cfg["key"]
        sep = "&" if "?" in self.base() else "?"
        return http_json(self.base() + sep + urllib.parse.urlencode(params))


def handle_next(relay, fonts, cfg):
    """Returns True when a receipt was handled (so the caller asks again at once)."""
    o = relay.call(print="next")
    if not o.get("ok"):
        raise RuntimeError("relay refused the request (wrong key?): %s" % o.get("error"))
    job = o.get("job")
    if not job:
        return False
    rid = (job.get("receipt") or {}).get("id")
    log("printing %s (job %s)" % (rid, job["id"]))
    ok = "1"
    try:
        send_to_printer(render(job["receipt"], fonts), cfg)
    except Exception:
        ok = "0"
        log("PRINT FAILED:\n" + traceback.format_exc())
    try:
        relay.call(print="done", job=job["id"], ok=ok)
    except Exception as e:
        log("could not report the result: %s" % e)
    return True


def main():
    args = set(sys.argv[1:])
    if "--preview" in args:
        out = os.path.join(HERE, "preview.png")
        render(SAMPLE, Fonts(None)).save(out)
        print("saved", out)
        return
    cfg = load_config()
    fonts = Fonts(cfg.get("font"))
    if "--test" in args:
        send_to_printer(render(dict(SAMPLE, title="印字テスト", id="TEST"), fonts), cfg)
        print("sent a test receipt")
        return
    relay = Relay(cfg)
    log("bridge started: printer %s, every %ss" % (cfg["printer"], cfg["interval"]))
    if "--once" in args:
        handle_next(relay, fonts, cfg)
        return
    fails = 0
    while True:
        try:
            while handle_next(relay, fonts, cfg):
                pass
            fails = 0
            time.sleep(float(cfg["interval"]))
        except KeyboardInterrupt:
            break
        except Exception as e:
            fails += 1
            log("error (%d): %s" % (fails, e))
            time.sleep(min(60, 5 * fails))


if __name__ == "__main__":
    main()
