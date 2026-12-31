import unittest

from app.domain.safety_window import calculate_safe_window


class SafetyWindowTests(unittest.TestCase):
    def test_subtracts_elapsed_time_since_event_start(self):
        result = calculate_safe_window(
            food_cooked_at="2026-12-28T10:00:00+00:00",
            rescue_started_at="2026-12-28T10:20:00+00:00",
            weather={"available": True, "temperature_c": 20},
        )

        self.assertEqual(result["remaining_minutes"], 40)
        self.assertEqual(result["elapsed_since_reference_minutes"], 20)
        self.assertTrue(result["assumed"])

    def test_warm_and_hot_weather_reduce_but_never_extend_window(self):
        common = {
            "food_cooked_at": None,
            "rescue_started_at": "2026-12-28T10:00:00+00:00",
        }
        warm = calculate_safe_window(**common, weather={"available": True, "temperature_c": 28})
        hot = calculate_safe_window(**common, weather={"available": True, "temperature_c": 36})
        cool = calculate_safe_window(**common, weather={"available": True, "temperature_c": 18})

        self.assertEqual((warm["remaining_minutes"], hot["remaining_minutes"], cool["remaining_minutes"]), (45, 30, 60))

    def test_unavailable_weather_does_not_increase_the_base_window(self):
        result = calculate_safe_window(
            food_cooked_at=None,
            rescue_started_at="2026-12-28T10:00:00+00:00",
            weather={"available": False},
        )

        self.assertEqual(result["remaining_minutes"], 60)
        self.assertIsNone(result["ambient_temperature_c"])

    def test_future_event_start_does_not_create_extra_time(self):
        result = calculate_safe_window(
            food_cooked_at="2026-12-28T11:00:00+00:00",
            rescue_started_at="2026-12-28T10:00:00+00:00",
            weather={"available": True, "temperature_c": 18},
        )

        self.assertEqual(result["remaining_minutes"], 60)

    def test_uses_second_precision_at_the_expiry_boundary(self):
        result = calculate_safe_window(
            food_cooked_at="2026-12-28T10:00:00+00:00",
            rescue_started_at="2026-12-28T10:59:59+00:00",
            weather={"available": True, "temperature_c": 20},
        )

        self.assertEqual(result["remaining_seconds"], 1)
        self.assertEqual(result["remaining_minutes"], 0)


if __name__ == "__main__":
    unittest.main()
