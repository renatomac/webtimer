import json
from datetime import timedelta
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.test import TestCase, override_settings
from django.urls import reverse
from django.utils import timezone

from .models import Timer


@override_settings(ABLY_API_KEY="")
class SyncTests(TestCase):
    def setUp(self):
        self.user = get_user_model().objects.create_user(username="clock-test")
        self.client.force_login(self.user)
        self.timer = Timer.objects.create(user=self.user, name="Test", duration=10, interval=0, rounds=2)
        self.start = timezone.now().replace(microsecond=0)

    def command(self, action, ms, timer=None, **extra):
        with patch("django.utils.timezone.now", return_value=self.start + timedelta(milliseconds=ms)):
            return self.client.post(
                reverse("timers:action", args=[(timer or self.timer).pk]),
                json.dumps({"action": action, **extra}), content_type="application/json",
            )

    def test_clock_is_public_without_user_data_or_cache(self):
        self.client.logout()
        url = reverse("timers:clock")
        response = self.client.get(url)
        self.assertEqual(set(response.json()), {"server_received_at", "server_time"})
        self.assertIn("no-store", response["Cache-Control"])
        self.assertEqual(self.client.post(url).status_code, 405)

    def test_multiple_pauses_preserve_active_milliseconds(self):
        self.command("start", 0)
        self.command("pause", 850)
        self.command("start", 2000)
        self.command("pause", 2400)
        self.timer.refresh_from_db()
        self.assertEqual((self.timer.time_remaining, self.timer.paused_fraction_ms), (9, 250))
        self.command("start", 4000)
        self.timer.refresh_from_db()
        self.assertEqual(self.timer.last_started_at, self.start + timedelta(milliseconds=3750))
        self.assertEqual(self.timer.get_current_timer_state(self.start + timedelta(milliseconds=12749)),
                         ("RUNNING", "WORK", 1, 1))
        self.assertEqual(self.timer.get_current_timer_state(self.start + timedelta(milliseconds=12750)),
                         ("RUNNING", "WORK", 2, 10))

    def test_read_projects_phases_without_writing_or_hiding_next_timer(self):
        self.command("start", 0)
        with patch("django.utils.timezone.now", return_value=self.start + timedelta(seconds=10)):
            snapshot = self.client.get(reverse("timers:state", args=[self.timer.pk])).json()
        self.assertEqual((snapshot["current_state"], snapshot["current_round"]), ("WORK", 2))
        self.timer.refresh_from_db()
        self.assertEqual(self.timer.current_round, 1)
        other = Timer.objects.create(user=self.user, name="Other")
        self.assertEqual(self.command("start", 20000, timer=other).status_code, 200)
        with patch("django.utils.timezone.now", return_value=self.start + timedelta(seconds=21)):
            self.assertEqual(self.client.get(reverse("timers:active_state")).json()["id"], other.pk)

    def test_stale_commands_and_switch_confirmations_are_rejected(self):
        self.command("start", 0, revision=0)
        other = Timer.objects.create(user=self.user, name="Other")
        confirmation = self.command("start", 100, timer=other).json()["confirmation"]
        self.command("pause", 200, revision=1)
        self.assertEqual(self.command("reset", 300, revision=1, confirmed_reset=True).status_code, 409)
        self.assertEqual(self.command("start", 400, timer=other, **confirmation).status_code, 409)
        self.timer.refresh_from_db()
        self.assertEqual((self.timer.status, self.timer.revision), ("PAUSED", 2))

    @patch("timerapp.realtime.publish_timer_update")
    def test_switch_publishes_both_snapshots(self, publish):
        self.command("start", 0)
        other = Timer.objects.create(user=self.user, name="Other")
        confirmation = self.command("start", 100, timer=other).json()["confirmation"]
        with self.captureOnCommitCallbacks(execute=True):
            self.command("start", 200, timer=other, **confirmation)
        self.assertEqual([(c.args[1]["id"], c.args[1]["status"]) for c in publish.call_args_list],
                         [(self.timer.pk, "READY"), (other.pk, "RUNNING")])
