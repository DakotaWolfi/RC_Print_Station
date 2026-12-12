"""Tester identity is shared by both report renderers."""
import unittest
from benning_output import selected_fields
from station_config import DEFAULTS, validated

class TesterIdentityTests(unittest.TestCase):
    def test_defaults(self):
        self.assertEqual(DEFAULTS["tester_model"], "BENNING ST 725")
        self.assertEqual(DEFAULTS["tester_serial"], "48S-0903")

    def test_snapshot_fields(self):
        fields = dict(selected_fields({"tester_model": "BENNING ST 725", "tester_serial": "48S-0903"}))
        self.assertEqual(fields["Prüfgerät"], "BENNING ST 725")
        self.assertEqual(fields["Seriennummer"], "48S-0903")
        self.assertNotIn("Seriennummer", dict(selected_fields({})))

    def test_validation(self):
        with self.assertRaises(ValueError):
            validated("tester_serial", "bad\nserial")
