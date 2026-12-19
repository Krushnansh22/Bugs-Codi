import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi import HTTPException

from truthengine.demo_access import DemoSession
from truthengine.api import DraftRequest, Investigation, create_draft, history_detail, review_demo, update_demo_evidence
from truthengine.demo_review import HOTEL_REQUEST, TRAIN_REQUEST


REVIEWER = DemoSession("test-reviewer", "reviewer")

class EditableDemoTest(unittest.TestCase):
    def setUp(self):
        temp = self.enterContext(tempfile.TemporaryDirectory())
        self.enterContext(patch.dict("os.environ", {"TRUTHENGINE_DB": str(Path(temp) / "case.db")}))
        self.recommendation = f"{TRAIN_REQUEST}\n{HOTEL_REQUEST}"

    def review(self, recommendation=None):
        return review_demo(Investigation(answer=recommendation or self.recommendation), REVIEWER)

    def draft(self, result, *, authorized=True, recommendation=None):
        return create_draft(DraftRequest(investigation_id=result["id"], authorized=authorized,
                                         recommendation=recommendation or self.recommendation), REVIEWER)

    def test_review_corrects_claims_and_releases_only_train(self):
        initial = self.review()
        self.assertEqual(initial["submitted"], self.recommendation)
        self.assertEqual(initial["verdicts"][0]["status"], "contradicted")
        self.assertEqual(initial["verdicts"][1]["status"], "conflicting")
        self.assertEqual(len({p["document_version"] for p in initial["verdicts"][1]["citations"]}), 2)
        self.assertIn("receipt", initial["verdicts"][1]["reason"])
        self.assertTrue(initial["corrections"][0]["citations"])
        with self.assertRaises(HTTPException):
            self.draft(initial)
        update_demo_evidence("unsigned")
        self.assertFalse(any(item["allowed"] for item in self.review()["items"]))
        update_demo_evidence("approval")
        reviewed = self.review()
        with self.assertRaises(HTTPException):
            self.draft(reviewed, authorized=False)
        draft = self.draft(reviewed)
        self.assertEqual([item["item"] for item in draft["items"]], ["train"])
        self.assertEqual([item["item"] for item in draft["held_items"]], ["hotel"])
        self.assertEqual(self.draft(reviewed)["id"], draft["id"])
        audit = history_detail(draft["id"])
        self.assertEqual(audit["payload"]["submitted"], self.recommendation)
        self.assertTrue(audit["payload"]["evidence"])

    def test_changed_input_or_review_status_invalidates_draft(self):
        update_demo_evidence("approval")
        initial = self.review()
        with self.assertRaises(HTTPException):
            self.draft(initial, recommendation=TRAIN_REQUEST)
        edited = self.review(TRAIN_REQUEST)
        with self.assertRaises(HTTPException):
            self.draft(initial)
        self.assertTrue(edited["items"][0]["allowed"])
        update_demo_evidence("revoke")
        with self.assertRaises(HTTPException):
            self.draft(edited, recommendation=TRAIN_REQUEST)
        self.assertTrue(history_detail(edited["id"])["stale"])
        self.assertFalse(self.review(TRAIN_REQUEST)["items"][0]["allowed"])

    def test_custom_claims_are_checked_without_authorizing_unknown_expenses(self):
        update_demo_evidence("approval")
        custom = TRAIN_REQUEST + "\nReimburse a ₹900 bus ticket."
        with patch("truthengine.demo_review.verify", return_value=([
            {"claim": "Reimburse a ₹900 bus ticket.", "status": "supported", "citations": [], "reason": "test"},
        ], [])) as verify:
            result = self.review(custom)
        verify.assert_called_once()
        self.assertFalse(result["items"][0]["allowed"])
        with self.assertRaises(HTTPException):
            self.draft(result, recommendation=custom)
