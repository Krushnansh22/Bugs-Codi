import json
import unittest
from unittest.mock import patch

from truthengine.chat import ChatQuestion, chat_events
from truthengine.providers import HOSTS, scrape_policy

URL = "https://stvincentngp.edu.in/test"


class SourceActivityTest(unittest.TestCase):
    def events(self, *, failure=False):
        def answer(_):
            try:
                scrape_policy(URL, HOSTS)
            except ValueError:
                pass
            return {"answer": "Evidence reviewed."}

        options = {"side_effect": OSError()} if failure else {
            "return_value": {"result": {"url": URL, "markdown_content": "Evidence"}},
        }
        with patch.dict("os.environ", {"OLOSTEP_API_KEY": "test"}), \
             patch("truthengine.chat.chat", side_effect=answer), \
             patch("truthengine.providers.request", **options):
            return [json.loads(event) for event in chat_events(ChatQuestion(question="Test"))]

    def test_live_status_arrives_before_answer(self):
        events = self.events()
        self.assertEqual([item["type"] for item in events], ["activity", "activity", "reply"])
        self.assertEqual([item["event"]["state"] for item in events[:2]], ["started", "succeeded"])
        self.assertEqual(events[1]["event"]["url"], URL)

    def test_failure_is_reported_without_success(self):
        events = self.events(failure=True)
        self.assertEqual([item["event"]["state"] for item in events[:2]], ["started", "unavailable"])
        self.assertEqual(events[2]["type"], "reply")
