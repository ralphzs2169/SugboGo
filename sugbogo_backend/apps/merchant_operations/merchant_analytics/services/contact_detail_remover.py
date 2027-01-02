"""Remove emails and phone numbers from review text before it leaves SugboGo."""

import re
import unicodedata

EMAIL_PLACEHOLDER = "[email]"
PHONE_PLACEHOLDER = "[phone]"

# Up to three separators may sit between parts of a phone number.
_GAP = r"[\s.\-\u2010-\u2015()/]{0,3}"
_COUNTRY = r"(?:\+|00)?63"
_PREFIX = rf"(?:\(?{_COUNTRY}{_GAP}0?|\(?0)"

_EMAIL = re.compile(
    r"[\w.+%'\-]{1,64}"
    r"(?:\s?@\s?|\s?[(\[]\s?at\s?[)\]]\s?)"
    r"[a-z0-9\-]+"
    r"(?:(?:\.|\s?[(\[]\s?dot\s?[)\]]\s?)[a-z0-9\-]+)+",
    re.IGNORECASE,
)

_PHONES = tuple(
    re.compile(pattern, re.IGNORECASE)
    for pattern in (
        # Mobile: 0917 123 4567, +63 917-123-4567, (0917) 123 4567.
        rf"(?<!\d){_PREFIX}{_GAP}9\d{{2}}(?:{_GAP}\d){{7}}(?!\d)",
        # Mobile typed one digit at a time: 0 9 1 7 1 2 3 4 5 6 7.
        r"(?<!\d)0[ .\-]9(?:[ .\-]\d){9}(?!\d)",
        # Mobile without its first zero: 9171234567, 917 123 4567.
        rf"(?<!\d)9\d{{2}}{_GAP}\d{{3}}{_GAP}\d{{4}}(?!\d)",
        # Landline with area code: (032) 234 5678, +63 2 8123 4567.
        rf"(?<!\d){_PREFIX}{_GAP}(?:2|[3-8]\d){_GAP}\d{{3,4}}{_GAP}\d{{4}}(?!\d)",
        # Toll-free: 1-800-10-123-4567.
        rf"(?<!\d)1(?:[ \-]800|800-)(?:{_GAP}\d){{7,10}}(?!\d)",
        # Any other number written with an international plus sign.
        rf"\+\d(?:{_GAP}\d){{7,13}}(?!\d)",
        # Local landline after a contact word: call 234 5678, tel. no. 2345678.
        r"(?<=\b)(?:tel|telephone|phone|landline|call|text|txt|contact|tawag|tawagan|viber)"
        r"\b[\s.:#]{0,3}(?:(?:us|me|no|number|sa|at)\b[\s.:#]{0,3}){0,2}"
        r"\d{3,4}[\s.\-]?\d{4}(?!\d)",
        # Local landline with a dash: 234-5678, 8123-4567. Prices and years stay.
        r"(?<![\d.,\-/\u20b1$])(?<!php)(?<!php )(?<!\u20b1 )(?<!\bp)"
        r"(?:[2-8]\d{2}|[3-8]\d{3})-\d{4}"
        r"(?![\d\-/])(?!\s?(?:php|pesos?|\u20b1))",
    )
)


def remove_contact_details(text):
    """Replace every recognised email and phone number with a neutral label.

    Names typed inside a review cannot be recognised reliably and are not removed.
    """
    # Standard characters first, so full-width or invisible characters cannot hide a number.
    cleaned = "".join(
        character
        for character in unicodedata.normalize("NFKC", text)
        if unicodedata.category(character) != "Cf"
    )
    cleaned = _EMAIL.sub(EMAIL_PLACEHOLDER, cleaned)
    for pattern in _PHONES:
        cleaned = pattern.sub(PHONE_PLACEHOLDER, cleaned)
    return cleaned
