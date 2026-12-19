import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi import HTTPException

from truthengine.demo_access import DemoSession
from truthengine.api import DraftRequest, DemoInvestigation, create_draft, history_detail, review_demo, update_demo_evidence
from truthengine.demo_review import HOTEL_REQUEST, TRAIN_REQUEST


REVIEWER = DemoSession("test-reviewer", "reviewer")

class EditableDemoTest(unittest.TestCase):
    def setUp(self):
        temp = self.enterContext(tempfile.TemporaryDirectory())
        self.enterContext(patch.dict("os.environ", {"TRUTHENGINE_DB": str(Path(temp) / "case.db")}))
        self.recommendation = f"{TRAIN_REQUEST}\n{HOTEL_REQUEST}"

    def review(self, recommendation=None):
        return review_demo(DemoInvestigation(answer=recommendation or self.recommendation), REVIEWER)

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

    def test_student_submission_can_be_reopened_and_drafted_by_reviewer(self):
        from truthengine.api import StudentClaim, student_claims, submit_student_claim

        viewer = DemoSession("test-student", "viewer")
        text = f"{TRAIN_REQUEST} {HOTEL_REQUEST}"
        claim = submit_student_claim(StudentClaim(text=text), viewer)
        self.assertEqual(submit_student_claim(StudentClaim(text=text), viewer), claim)
        self.assertEqual(student_claims()[0]["text"], text)
        with self.assertRaises(HTTPException) as blocked:
            review_demo(DemoInvestigation(answer=text, claim_id=claim["id"]), viewer)
        self.assertEqual(blocked.exception.status_code, 403)
        update_demo_evidence("approval")
        reviewed = review_demo(DemoInvestigation(answer=text, claim_id=claim["id"]), REVIEWER)
        draft = self.draft(reviewed, recommendation=text)
        self.assertEqual(draft["claim_id"], claim["id"])
        self.assertEqual([item["item"] for item in draft["items"]], ["train"])
        self.assertEqual([item["item"] for item in draft["held_items"]], ["hotel"])

    def test_student_can_track_only_their_claim_through_draft_and_closure(self):
        from truthengine.api import CloseStudentClaim, StudentClaim, close_student_claim, own_student_claims, submit_student_claim

        viewer = DemoSession("student-first-session", "viewer", "same-browser")
        returning_viewer = DemoSession("student-new-session", "viewer", "same-browser")
        outsider = DemoSession("other-student", "viewer", "different-browser")
        text = "I paid ₹840 for the train and ₹2,200 for the hotel."
        claim = submit_student_claim(StudentClaim(text=text, evidence_note="Train ticket on hand."), viewer)
        self.assertEqual(own_student_claims(outsider, claim["id"]), [])
        self.assertEqual(own_student_claims(returning_viewer, claim["id"])[0]["status"], "submitted")
        update_demo_evidence("approval")
        reviewed = review_demo(DemoInvestigation(answer=text, claim_id=claim["id"]), REVIEWER)
        self.assertEqual(own_student_claims(returning_viewer, claim["id"])[0]["status"], "ready to decide")
        self.draft(reviewed, recommendation=text)
        tracked = own_student_claims(returning_viewer, claim["id"])[0]
        self.assertEqual(tracked["status"], "partially approved")
        self.assertEqual(tracked["approved_items"][0]["item"], "train")
        with self.assertRaises(HTTPException):
            close_student_claim(claim["id"], CloseStudentClaim(reason="Final partial decision."), REVIEWER)
        self.assertEqual(tracked["held_items"][0]["item"], "hotel")
        self.assertIsInstance(tracked["draft_id"], int)

    def test_editing_own_open_claim_invalidates_pending_reviewer_draft(self):
        from truthengine.api import EditStudentClaim, StudentClaim, edit_student_claim, own_student_claims, submit_student_claim

        viewer = DemoSession("student", "viewer", "browser")
        outsider = DemoSession("outsider", "viewer", "different-browser")
        created = submit_student_claim(StudentClaim(text=TRAIN_REQUEST), viewer)
        claim_id = created["id"]
        update_demo_evidence("approval")
        reviewed = review_demo(DemoInvestigation(answer=TRAIN_REQUEST, claim_id=claim_id), REVIEWER)
        update = EditStudentClaim(version=claim_id, text=TRAIN_REQUEST, evidence_note="I located the train ticket.")
        with self.assertRaises(HTTPException) as blocked:
            edit_student_claim(claim_id, update, outsider)
        self.assertEqual(blocked.exception.status_code, 404)
        changed = edit_student_claim(claim_id, update, viewer)
        self.assertEqual(changed["status"], "needs recheck")
        self.assertNotEqual(changed["version"], claim_id)
        self.assertEqual(own_student_claims(viewer, claim_id)[0]["evidence_note"], "I located the train ticket.")
        with self.assertRaises(HTTPException):
            edit_student_claim(claim_id, update, viewer)
        with self.assertRaises(HTTPException):
            self.draft(reviewed, recommendation=TRAIN_REQUEST)
        fresh = review_demo(DemoInvestigation(answer=TRAIN_REQUEST, claim_id=claim_id,
                                              claim_version=changed["version"]), REVIEWER)
        self.draft(fresh, recommendation=TRAIN_REQUEST)
        with self.assertRaises(HTTPException):
            edit_student_claim(claim_id, EditStudentClaim(version=changed["version"], text=HOTEL_REQUEST), viewer)

    def test_information_request_report_restore_and_final_partial_decision(self):
        from truthengine.api import (CloseStudentClaim, EditStudentClaim, StudentClaim, edit_student_claim,
                                     own_student_claims, request_claim_information, review_claim_detail,
                                     submit_student_claim)

        viewer = DemoSession("student", "viewer", "same-browser")
        claim_id = submit_student_claim(StudentClaim(text=self.recommendation), viewer)["id"]
        original = review_demo(DemoInvestigation(answer=self.recommendation, claim_id=claim_id), REVIEWER)
        self.assertEqual(review_claim_detail(claim_id, REVIEWER)["report"]["id"], original["id"])
        other = DemoSession("other-reviewer", "reviewer")
        self.assertFalse(review_claim_detail(claim_id, other)["report"]["same_session"])
        request_claim_information(claim_id, CloseStudentClaim(reason="Provide the hotel receipt."), REVIEWER)
        waiting = own_student_claims(viewer, claim_id)[0]
        self.assertEqual(waiting["status"], "needs information")
        self.assertEqual(waiting["note"], "Provide the hotel receipt.")
        with self.assertRaises(HTTPException):
            review_demo(DemoInvestigation(answer=self.recommendation, claim_id=claim_id), REVIEWER)
        updated = edit_student_claim(claim_id, EditStudentClaim(
            version=claim_id, text=self.recommendation, evidence_note="Hotel receipt unavailable.",
        ), viewer)
        self.assertEqual(updated["status"], "submitted")
        self.assertTrue(review_claim_detail(claim_id, REVIEWER)["report"]["stale"])
        update_demo_evidence("approval")
        current = review_demo(DemoInvestigation(answer=self.recommendation, claim_id=claim_id,
                                                claim_version=updated["version"]), REVIEWER)
        update_demo_evidence("unsigned")
        self.assertEqual(own_student_claims(viewer, claim_id)[0]["status"], "needs recheck")
        with self.assertRaises(HTTPException):
            self.draft(current)
        current = review_demo(DemoInvestigation(answer=self.recommendation, claim_id=claim_id), REVIEWER)
        draft = self.draft(current)
        self.assertEqual(self.draft(current)["id"], draft["id"])
        final = own_student_claims(viewer, claim_id)[0]
        self.assertEqual((final["status"], final["draft_id"]), ("partially approved", draft["id"]))
        self.assertEqual(final["held_items"][0]["amount"], 2200)
        self.assertEqual(final["approved_items"][0]["amount"], 840)
        labels = [event["label"] for event in review_claim_detail(claim_id, REVIEWER)["timeline"]]
        self.assertIn("Information requested", labels)
        self.assertIn("Student updated claim", labels)
        self.assertEqual(labels[0], "Final decision recorded")
