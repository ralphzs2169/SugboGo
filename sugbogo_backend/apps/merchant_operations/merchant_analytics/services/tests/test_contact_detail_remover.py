import time

from django.test import SimpleTestCase

from ..contact_detail_remover import remove_contact_details


class ContactDetailRemoverTests(SimpleTestCase):
    """Check contact details are removed while ordinary review numbers stay."""

    def test_removes_emails(self):
        for email in (
            "ana@example.com",
            "Ana.Cruz+food@mail.example.com.ph",
            "ana_cruz-1@example.ph",
            "ANA@EXAMPLE.COM",
            "ana @ example.com",
            "ana (at) example (dot) com",
            "ana[at]example[dot]com",
            "ana\uff20example.com",
            "ana\u200b@example.com",
        ):
            with self.subTest(email=email):
                self.assertEqual(remove_contact_details(f"Email {email} please"), "Email [email] please")

    def test_removes_philippine_phone_formats(self):
        for phone in (
            "09171234567",
            "0917 123 4567",
            "0917-123-4567",
            "0917.123.4567",
            "0917 1234567",
            "(0917) 123 4567",
            "0917\u2011123\u20114567",
            "0917 - 123 - 4567",
            "0 9 1 7 1 2 3 4 5 6 7",
            "9171234567",
            "917 123 4567",
            "+639171234567",
            "+63 917 123 4567",
            "+63-917-123-4567",
            "(+63) 917 123 4567",
            "+63 (0) 917 123 4567",
            "+63 (917) 123-4567",
            "639171234567",
            "00639171234567",
            "\uff10\uff19\uff11\uff17\uff11\uff12\uff13\uff14\uff15\uff16\uff17",
            "(032) 234 5678",
            "032-234-5678",
            "0322345678",
            "+63 32 234 5678",
            "+63 (32) 234-5678",
            "(02) 8123 4567",
            "02-8123-4567",
            "0281234567",
            "+63 2 8123 4567",
            "1-800-10-123-4567",
            "1800-10-1234567",
            "234-5678",
            "8123-4567",
            "+1 415 555 0100",
        ):
            with self.subTest(phone=phone):
                self.assertEqual(remove_contact_details(f"Ask {phone}, thanks"), "Ask [phone], thanks")

    def test_removes_a_local_number_after_a_contact_word(self):
        for text in ("call 234 5678", "Tel. No. 2345678", "tawag sa 234 5678", "call us at 8123 4567"):
            with self.subTest(text=text):
                self.assertEqual(remove_contact_details(text), "[phone]")

    def test_removes_every_contact_detail_in_mixed_text(self):
        cleaned = remove_contact_details(
            "Dugay ang order. Tawag 0917 123 4567 or 0918-765-4321 or email ana@example.com. Lami ang food!",
        )
        self.assertEqual(
            cleaned, "Dugay ang order. Tawag [phone] or [phone] or email [email]. Lami ang food!",
        )

    def test_keeps_ordinary_numbers(self):
        for text in (
            "Paid 1,500 pesos for 2 meals",
            "\u20b1150-2000 per person",
            "P150-2000 per person",
            "300-1000 pesos each",
            "Waited 45 minutes, 10:30-11:15",
            "Visited 2026-12-30 and 12/30/2026 at 10 am",
            "Visited 09/15/2026 150 pesos",
            "Visited 03-25-2026 10:30",
            "Open 2025-2026",
            "Order 1234567 was late",
            "3 of 5 stars, 20 tables, 100%",
            "Dugay kaayo ang order, 2 hours!",
        ):
            with self.subTest(text=text):
                self.assertEqual(remove_contact_details(text), text)

    def test_longest_reviews_are_cleaned_quickly(self):
        started = time.monotonic()
        for text in ("a." * 500, "0 " * 500, "9" * 1000, "(" * 1000, "+6" * 500, "a@" * 500):
            remove_contact_details(text)
        self.assertLess(time.monotonic() - started, 2)
