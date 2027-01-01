import unittest

from app.domain.safety_window import calculate_safe_window


class SafetyWindowTests(unittest.TestCase):
    def test_indoor_perishable_estimate_uses_23_degree_assumption(self):
        result = calculate_safe_window(
            food_cooked_at="2026-12-28T08:00:00+00:00",
            venue_setting="indoor",
            food_category="cooked_perishable",
            calculated_at="2026-12-28T10:00:00+00:00",
            weather={"available": True, "temperature_c": 40},
        )

        self.assertEqual(result["remaining_seconds"], 2 * 60 * 60)
        self.assertEqual(result["max_window_minutes"], 240)
        self.assertEqual(result["ambient_temperature_c"], 23.0)
        self.assertEqual(result["temperature_source"], "prototype indoor assumption")
        self.assertTrue(result["eligible_for_donation"])
        self.assertTrue(result["assumed"])

    def test_outdoor_temperature_sets_perishable_time_limit(self):
        common = {
            "food_cooked_at": "2026-12-28T09:00:00+00:00",
            "venue_setting": "outdoor",
            "food_category": "cooked_perishable",
            "calculated_at": "2026-12-28T10:00:00+00:00",
        }
        hot = calculate_safe_window(**common, weather={"available": True, "temperature_c": 35})
        warm = calculate_safe_window(**common, weather={"available": True, "temperature_c": 28})
        mild = calculate_safe_window(**common, weather={"available": True, "temperature_c": 24})

        self.assertEqual(hot["max_window_minutes"], 60)
        self.assertEqual(hot["remaining_seconds"], 0)
        self.assertEqual(warm["max_window_minutes"], 120)
        self.assertEqual(warm["remaining_seconds"], 60 * 60)
        self.assertEqual(mild["max_window_minutes"], 240)
        self.assertEqual(mild["remaining_seconds"], 3 * 60 * 60)

    def test_low_risk_food_uses_prototype_six_hour_limit(self):
        result = calculate_safe_window(
            food_cooked_at="2026-12-28T08:00:00+00:00",
            venue_setting="outdoor",
            food_category="low_risk",
            calculated_at="2026-12-28T10:00:00+00:00",
            weather={"available": True, "temperature_c": 42},
        )

        self.assertEqual(result["max_window_minutes"], 360)
        self.assertEqual(result["remaining_seconds"], 4 * 60 * 60)
        self.assertTrue(result["eligible_for_donation"])
        self.assertIn("not an official UAE", result["disclaimer"])

    def test_outdoor_weather_unavailable_does_not_assume_temperature(self):
        with self.assertRaisesRegex(ValueError, "Live outdoor temperature is unavailable"):
            calculate_safe_window(
                food_cooked_at="2026-12-28T08:00:00+00:00",
                venue_setting="outdoor",
                food_category="cooked_perishable",
                calculated_at="2026-12-28T09:00:00+00:00",
                weather={"available": False},
            )

    def test_rejects_missing_invalid_or_future_cooked_time(self):
        for cooked_at in ("", "not-a-time", "2026-12-28T11:00:00+00:00"):
            with self.subTest(cooked_at=cooked_at), self.assertRaises(ValueError):
                calculate_safe_window(
                    food_cooked_at=cooked_at,
                    venue_setting="indoor",
                    food_category="cooked_perishable",
                    calculated_at="2026-12-28T10:00:00+00:00",
                )


if __name__ == "__main__":
    unittest.main()
