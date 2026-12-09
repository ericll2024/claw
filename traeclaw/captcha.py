from __future__ import annotations

import random
import secrets
import string
import time
from threading import Lock
from typing import Dict, Tuple

# In-memory CAPTCHA store: { captcha_id: (code, expires_at_timestamp) }
_CAPTCHA_STORE: Dict[str, Tuple[str, float]] = {}
_STORE_LOCK = Lock()
_CAPTCHA_TTL = 300  # 5 minutes validity


def _cleanup_expired() -> None:
    now = time.time()
    expired = [cid for cid, (_, exp) in _CAPTCHA_STORE.items() if exp < now]
    for cid in expired:
        _CAPTCHA_STORE.pop(cid, None)


def generate_captcha() -> Tuple[str, str]:
    """Generates a random CAPTCHA token and returns (captcha_id, svg_xml)."""
    with _STORE_LOCK:
        _cleanup_expired()

    # Generate 4-character code avoiding ambiguous letters (O, 0, I, 1, L)
    chars = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"
    code = "".join(random.choice(chars) for _ in range(4))

    captcha_id = secrets.token_hex(16)
    expires_at = time.time() + _CAPTCHA_TTL

    with _STORE_LOCK:
        _CAPTCHA_STORE[captcha_id] = (code, expires_at)

    svg = _build_svg(code)
    return captcha_id, svg


def verify_captcha(captcha_id: str, code_input: str) -> bool:
    """Verifies a CAPTCHA code. One-time use: invalidates token immediately."""
    if not captcha_id or not code_input:
        return False

    with _STORE_LOCK:
        _cleanup_expired()
        item = _CAPTCHA_STORE.pop(captcha_id, None)

    if not item:
        return False

    expected_code, expires_at = item
    if time.time() > expires_at:
        return False

    return code_input.strip().upper() == expected_code.upper()


def _build_svg(code: str) -> str:
    width = 130
    height = 42

    # Noise elements: lines and dots
    noise_elements = []

    # Random lines
    colors = ["#256f6c", "#15514f", "#315f9f", "#8b6b16", "#b43c32", "#687385"]
    for _ in range(5):
        x1 = random.randint(0, width)
        y1 = random.randint(0, height)
        x2 = random.randint(0, width)
        y2 = random.randint(0, height)
        stroke = random.choice(colors)
        stroke_w = random.uniform(1.0, 2.2)
        noise_elements.append(
            f'<line x1="{x1}" y1="{y1}" x2="{x2}" y2="{y2}" stroke="{stroke}" stroke-width="{stroke_w:.1f}" opacity="0.4" />'
        )

    # Random dots
    for _ in range(25):
        cx = random.randint(0, width)
        cy = random.randint(0, height)
        r = random.uniform(1.0, 2.5)
        fill = random.choice(colors)
        noise_elements.append(f'<circle cx="{cx}" cy="{cy}" r="{r:.1f}" fill="{fill}" opacity="0.35" />')

    # Character text nodes
    text_nodes = []
    char_w = width / len(code)
    for i, ch in enumerate(code):
        x = int(char_w * i + char_w / 2)
        y = random.randint(26, 32)
        rot = random.randint(-22, 22)
        color = random.choice(["#1d2733", "#15514f", "#256f6c", "#315f9f", "#8b6b16"])
        font_size = random.randint(22, 26)
        text_nodes.append(
            f'<text x="{x}" y="{y}" font-family="monospace, Arial, sans-serif" font-size="{font_size}" font-weight="bold" fill="{color}" transform="rotate({rot}, {x}, {y})" text-anchor="middle">{ch}</text>'
        )

    noise_svg = "\n  ".join(noise_elements)
    text_svg = "\n  ".join(text_nodes)

    svg_content = f"""<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{height}" viewBox="0 0 {width} {height}">
  <rect width="100%" height="100%" fill="#f5f7f9" rx="6" />
  {noise_svg}
  {text_svg}
</svg>"""
    return svg_content
