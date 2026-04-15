"""Server-rendered share card PNG service (spec §F5).

Renders a 1200x628 PNG (optimal OG image dimensions) for a link so that
social crawlers can embed it as the ``og:image`` on the interstitial.

Layout:
- Coral -> orange -> purple diagonal gradient background
- Emoji code top-left at 92px (NotoColorEmoji when available)
- "Emojink" brand top-right
- Destination title bottom-left 40px, wrapped to 2 lines with ellipsis
- Stats line "{clicks} clicks · {reactions} reactions · @{username}" 20px
- QR code bottom-right (180x180) encoding
  ``https://<PUBLIC_HOST>/{emoji}``

Scenario A10 / harness iron law 19: the emoji render step is wrapped in
``try/except``. If Pillow can't rasterize the color emoji (missing font,
unsupported glyph, bitmap-strike mismatch), we fall back to a text-only
layout with a 🎉 placeholder rendered in the default bitmap font. The
endpoint must never 500 on a font problem.
"""

from __future__ import annotations

import io
from pathlib import Path
from typing import Any

import qrcode
from PIL import Image, ImageDraw, ImageFont

CARD_WIDTH = 1200
CARD_HEIGHT = 628

STATIC_FONTS_DIR = Path(__file__).resolve().parent.parent / "static" / "fonts"
NOTO_COLOR_EMOJI_PATH = STATIC_FONTS_DIR / "NotoColorEmoji.ttf"

from app.config import settings

PUBLIC_BASE_URL = f"https://{settings.PUBLIC_HOST}"

GRADIENT_STOPS = (
    (0xE8, 0x5D, 0x75),  # coral  #e85d75
    (0xF4, 0xA2, 0x59),  # orange #f4a259
    (0x7C, 0x6E, 0xB0),  # purple #7c6eb0
)

_BRAND_COLOR = (255, 255, 255)
_TITLE_COLOR = (255, 255, 255)
_STATS_COLOR = (255, 255, 255)


def _gradient_background(width: int, height: int) -> Image.Image:
    """Diagonal 3-stop gradient: coral → orange → purple."""
    img = Image.new("RGB", (width, height))
    draw = ImageDraw.Draw(img)
    c1, c2, c3 = GRADIENT_STOPS
    # Diagonal gradient — step across x+y, shorter axis for speed.
    max_i = width - 1
    for i in range(width):
        t = i / max_i if max_i else 0.0
        if t < 0.5:
            lt = t * 2
            r = int(c1[0] + (c2[0] - c1[0]) * lt)
            g = int(c1[1] + (c2[1] - c1[1]) * lt)
            b = int(c1[2] + (c2[2] - c1[2]) * lt)
        else:
            lt = (t - 0.5) * 2
            r = int(c2[0] + (c3[0] - c2[0]) * lt)
            g = int(c2[1] + (c3[1] - c2[1]) * lt)
            b = int(c2[2] + (c3[2] - c2[2]) * lt)
        draw.line([(i, 0), (i, height - 1)], fill=(r, g, b))
    return img


def _load_font(size: int) -> ImageFont.ImageFont:
    """Load a TrueType font at ``size`` for text, falling back to default."""
    for candidate in (
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        "/System/Library/Fonts/Helvetica.ttc",
        "/Library/Fonts/Arial.ttf",
    ):
        try:
            return ImageFont.truetype(candidate, size=size)
        except OSError:
            continue
    return ImageFont.load_default()


def _render_color_emoji(
    canvas: Image.Image, emoji: str, xy: tuple[int, int], target_px: int
) -> None:
    """Rasterize an emoji through NotoColorEmoji, downscale, and paste.

    Wrapped in try/except by the caller. This function itself must raise on
    any error so the fallback path is taken.
    """
    if not NOTO_COLOR_EMOJI_PATH.exists():
        raise FileNotFoundError(
            f"NotoColorEmoji.ttf not found at {NOTO_COLOR_EMOJI_PATH}"
        )

    font = ImageFont.truetype(str(NOTO_COLOR_EMOJI_PATH), size=109)
    glyph = Image.new("RGBA", (256 * max(len(emoji), 1), 256), (0, 0, 0, 0))
    gdraw = ImageDraw.Draw(glyph)
    gdraw.text((0, 0), emoji, font=font, embedded_color=True)
    bbox = glyph.getbbox()
    if bbox is None:
        raise ValueError("emoji rendered to empty bbox")
    cropped = glyph.crop(bbox)
    scale = target_px / cropped.height
    new_w = max(1, int(cropped.width * scale))
    new_h = max(1, int(cropped.height * scale))
    resized = cropped.resize((new_w, new_h), Image.LANCZOS)
    canvas.paste(resized, xy, resized)


def _wrap_title(
    draw: ImageDraw.ImageDraw,
    text: str,
    font: ImageFont.ImageFont,
    max_width: int,
    max_lines: int = 2,
) -> list[str]:
    words = text.split()
    if not words:
        return [""]
    lines: list[str] = []
    current = ""
    for word in words:
        candidate = f"{current} {word}".strip()
        if draw.textlength(candidate, font=font) <= max_width:
            current = candidate
            continue
        if current:
            lines.append(current)
            current = word
        else:
            # Single word longer than max_width — hard-truncate.
            truncated = word
            while truncated and draw.textlength(truncated + "…", font=font) > max_width:
                truncated = truncated[:-1]
            lines.append((truncated + "…") if truncated else "…")
            current = ""
        if len(lines) == max_lines:
            break
    if current and len(lines) < max_lines:
        lines.append(current)

    if len(lines) == max_lines:
        # Ensure last line fits including ellipsis if truncated overall text.
        remaining_words = words[sum(len(line.split()) for line in lines) :]
        if remaining_words:
            last = lines[-1]
            while last and draw.textlength(last + "…", font=font) > max_width:
                last = last[:-1].rstrip()
            lines[-1] = (last + "…") if last else "…"
    return lines[:max_lines]


def _generate_qr_png(url: str, box_px: int) -> Image.Image:
    """Return a QR code rendered to exactly ``box_px`` x ``box_px``."""
    qr = qrcode.QRCode(
        version=None,
        error_correction=qrcode.constants.ERROR_CORRECT_M,
        box_size=8,
        border=2,
    )
    qr.add_data(url)
    qr.make(fit=True)
    img = qr.make_image(fill_color="#1a1a1a", back_color="white").convert("RGBA")
    return img.resize((box_px, box_px), Image.NEAREST)


def _stats_text(clicks: int, reactions: int, username: str | None) -> str:
    handle = f"@{username}" if username else "@anon"
    return f"{clicks} clicks · {reactions} reactions · {handle}"


def _username_of(user_profile: Any) -> str | None:
    if user_profile is None:
        return None
    return getattr(user_profile, "username", None) or getattr(
        user_profile, "display_name", None
    )


def _title_of(link: Any) -> str:
    title = getattr(link, "destination_title", None)
    if title:
        return title
    url = getattr(link, "original_url", "") or ""
    # Strip scheme + path to just hostname for a human-readable fallback.
    from urllib.parse import urlparse

    try:
        host = urlparse(url).hostname
    except ValueError:
        host = None
    return host or url or "Untitled link"


def render_png(link: Any, user_profile: Any, reactions_count: int = 0) -> bytes:
    """Render a 1200x628 PNG share card for ``link``.

    Parameters
    ----------
    link:
        Any object exposing ``emoji_code``, ``original_url``,
        ``destination_title``, and ``click_count``.
    user_profile:
        Any object exposing ``username`` / ``display_name``, or ``None``.
    reactions_count:
        Pre-computed reactions count for the stats line (the model itself
        doesn't carry it). Defaults to 0.

    Returns
    -------
    bytes
        PNG image bytes.
    """
    width, height = CARD_WIDTH, CARD_HEIGHT
    canvas = _gradient_background(width, height)
    draw = ImageDraw.Draw(canvas)

    emoji_code: str = getattr(link, "emoji_code", "") or "🎉"
    clicks: int = int(getattr(link, "click_count", 0) or 0)
    username = _username_of(user_profile)

    # --- Emoji (top-left) --------------------------------------------------
    emoji_xy = (64, 56)
    try:
        _render_color_emoji(canvas, emoji_code, emoji_xy, target_px=92)
    except Exception:
        # Scenario A10 fallback — draw placeholder + plain-text emoji_code.
        fallback_font = _load_font(92)
        draw.text(emoji_xy, "🎉", font=fallback_font, fill=_BRAND_COLOR)
        small_code_font = _load_font(36)
        draw.text(
            (emoji_xy[0], emoji_xy[1] + 110),
            emoji_code,
            font=small_code_font,
            fill=_BRAND_COLOR,
        )

    # --- Brand (top-right) -------------------------------------------------
    brand_font = _load_font(44)
    brand_text = "Emojink"
    brand_w = draw.textlength(brand_text, font=brand_font)
    draw.text(
        (width - 64 - brand_w, 72), brand_text, font=brand_font, fill=_BRAND_COLOR
    )

    # --- Destination title (bottom-left) -----------------------------------
    title_font = _load_font(40)
    title_max_w = width - 64 - 240  # leave room for QR
    title_lines = _wrap_title(
        draw, _title_of(link), title_font, title_max_w, max_lines=2
    )
    title_y = height - 64 - (len(title_lines) * 52) - 48  # 48 for stats below
    for idx, line in enumerate(title_lines):
        draw.text((64, title_y + idx * 52), line, font=title_font, fill=_TITLE_COLOR)

    # --- Stats line (bottom-left, below title) -----------------------------
    stats_font = _load_font(20)
    stats_y = height - 64 - 32
    draw.text(
        (64, stats_y),
        _stats_text(clicks, reactions_count, username),
        font=stats_font,
        fill=_STATS_COLOR,
    )

    # --- QR (bottom-right) -------------------------------------------------
    qr_size = 180
    qr_url = f"{PUBLIC_BASE_URL}/{emoji_code}"
    try:
        qr_img = _generate_qr_png(qr_url, qr_size)
        qr_xy = (width - qr_size - 48, height - qr_size - 48)
        canvas.paste(qr_img, qr_xy, qr_img)
    except Exception:
        # QR failure must not blow up the card.
        pass

    buf = io.BytesIO()
    canvas.save(buf, format="PNG", optimize=True)
    return buf.getvalue()
