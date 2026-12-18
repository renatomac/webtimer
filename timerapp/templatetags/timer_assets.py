import base64
from functools import lru_cache
from pathlib import Path

from django import template

register = template.Library()


@register.simple_tag
@lru_cache(maxsize=1)
def checkmat_logo():
    """Keep the TV logo in the page even when static image requests fail."""
    asset = Path(__file__).resolve().parents[1] / "static" / "timerapp" / "checkmat200x200.png"
    return "data:image/png;base64," + base64.b64encode(asset.read_bytes()).decode("ascii")
