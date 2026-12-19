import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi import HTTPException

from truthengine.demo_access import DemoSession
from truthengine.api import DraftRequest, create_draft, demo
from truthengine.evidence import add, database
from truthengine.providers import official_url, scrape_policy
from truthengine.workflow import verify


REVIEWER = DemoSession("test-reviewer", "reviewer")

class WorkflowTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        env = patch.dict("os.environ", {"TRUTHENGINE_DB": str(Path(folder.name) / "test.db")})
        env.start()
        self.addCleanup(env.stop)

    def test_draft_progression_and_stale_decision(self):
        initial = demo("start")
        self.assertFalse(any(item["allowed"] for item in initial["items"]))
        approved = demo("approval")
        with self.assertRaises(HTTPException):
            create_draft(DraftRequest(investigation_id=approved["id"], authorized=False), REVIEWER)
        draft = create_draft(DraftRequest(investigation_id=approved["id"], authorized=True), REVIEWER)
        self.assertEqual([item["item"] for item in draft["items"]], ["train"])
        untrusted = demo("untrusted")
        self.assertFalse(untrusted["items"][1]["allowed"])
        with self.assertRaises(HTTPException) as raised:
            create_draft(DraftRequest(investigation_id=approved["id"], authorized=True), REVIEWER)
        self.assertEqual(raised.exception.status_code, 409)
        hotel = demo("hotel")
        self.assertTrue(all(item["allowed"] for item in hotel["items"]))

    def test_follow_up_and_invalid_citation(self):
        with database() as db:
            add(db, "college", "Policy", b"Second-class railway fare is eligible.")
            partial = {"status": "insufficient evidence", "reason": "Need fare policy",
                       "citations": [], "follow_up": "railway fare policy"}
            invalid = {"status": "supported", "reason": "Claim supported",
                       "citations": [{"id": 1, "quote": "Hotel expenses qualify."}]}
            with patch("truthengine.workflow.generate", side_effect=[
                {"claims": ["Hotel expenses qualify"]}, partial, invalid, invalid,
            ]):
                verdicts, steps = verify(db, "Hotel expenses qualify", "ollama")
        self.assertEqual(verdicts[0]["status"], "insufficient evidence")
        self.assertEqual(verdicts[0]["citations"], [])
        self.assertEqual(steps[1]["passages"], [1])

    def test_olostep_snapshot(self):
        url = "https://stvincentngp.edu.in/pages/faq"
        with patch("truthengine.providers.olostep", return_value={
            "id": "test_scrape", "url_to_scrape": url,
            "result": {"markdown_content": "# FAQ"},
        }):
            self.assertEqual(scrape_policy(url), (url, "# FAQ", "test_scrape"))
        with self.assertRaises(ValueError):
            official_url("https://example.org/policy")
