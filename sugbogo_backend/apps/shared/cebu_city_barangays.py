"""Local PSA reference for Cebu City; no runtime external API dependency."""

import json
from pathlib import Path

from rest_framework.exceptions import ValidationError


REFERENCE = json.loads(
    (Path(__file__).parent / "data" / "cebu_city_barangays.json").read_text(
        encoding="utf-8",
    ),
)
BARANGAY_NAMES = frozenset(row["name"] for row in REFERENCE["barangays"])


def validate_barangay(value):
    """Require an exact official name without changing map coordinates."""
    if value not in BARANGAY_NAMES:
        raise ValidationError("Select a valid Cebu City barangay.")
    return value
