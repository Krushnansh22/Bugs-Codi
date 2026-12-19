import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi import HTTPException

from truthengine.demo_access import DemoSession
from truthengine.api import DraftRequest, ExpenseCheck, create_draft, demo, expense_check, history, knowledge


REVIEWER = DemoSession("test-reviewer", "reviewer")

class GuidedWorkflowsTest(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        env = patch.dict("os.environ", {"TRUTHENGINE_DB": str(Path(temporary.name) / "test.db")})
        env.start()
        self.addCleanup(env.stop)

    def test_restart_preserves_history_and_blocks_stale_draft(self):
        demo("restart")
        before = demo("approval")
        demo("hotel")
        after = demo("restart")
        self.assertEqual(after["next_step"], "approval")
        self.assertFalse(any(item["allowed"] for item in after["items"]))
        self.assertTrue(any(entry["id"] == before["id"] for entry in history()))
        with self.assertRaises(HTTPException) as error:
            create_draft(DraftRequest(investigation_id=before["id"], authorized=True), REVIEWER)
        self.assertEqual(error.exception.status_code, 409)
        self.assertTrue(demo("approval")["items"][0]["allowed"])

    def test_college_directory_works_without_ingested_documents(self):
        results = knowledge("Does the college have hostels?")
        self.assertEqual(results["topics"][0]["topic"], "Student hostels")
        self.assertFalse(knowledge("weather forecast")["topics"])

    def test_hotel_check_explains_missing_proof(self):
        result = expense_check(ExpenseCheck(
            event="Student workshop", event_date="2026-12-04", event_type="conference",
            category="hotel", amount="2200.50", has_approval=True,
        ))
        self.assertEqual(result["status"], "Needs review")
        self.assertTrue(any("receipt" in step for step in result["next_steps"]))
        self.assertFalse(result["topics"])
