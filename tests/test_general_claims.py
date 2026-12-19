import hashlib
import io
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from uuid import uuid4

from fastapi import HTTPException, UploadFile

from truthengine.api import (
    CloseStudentClaim, approve_claim_manually, claim_next_step, DemoInvestigation, DraftRequest, claim_attachment, close_student_claim, create_draft, documents,
    edit_claim_with_files, own_student_claims, request_claim_information, review_claim_detail,
    submit_claim_with_files, preview_claim, review_demo, StudentClaim,
)
from truthengine.demo_access import DemoSession, require_reviewer
from truthengine.evidence import add, database

CLAIM = "I claim ₹400 for a train ticket for a hackathon."
POLICY = "Students attending a college hackathon may claim actual train fare with a ticket."


def sample_pdf(text):
    stream = f"BT /F1 8 Tf 25 700 Td ({text}) Tj ET".encode()
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources "
        b"<< /Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> >> >>",
        b"<< /Length %d >>\nstream\n%s\nendstream" % (len(stream), stream),
    ]
    data = b"%PDF-1.4\n"
    offsets = []
    for index, entry in enumerate(objects, 1):
        offsets.append(len(data))
        data += b"%d 0 obj\n%s\nendobj\n" % (index, entry)
    xref = len(data)
    data += b"xref\n0 5\n0000000000 65535 f \n"
    data += b"".join(b"%010d 00000 n \n" % offset for offset in offsets)
    data += b"trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % xref
    return data


def ticket(amount, context=""):
    return UploadFile(io.BytesIO(sample_pdf(f"Railway ticket - Total fare INR {amount}{context}")),
                      filename="railway-ticket.pdf")


class GeneralClaimsTest(unittest.TestCase):
    def setUp(self):
        directory = self.enterContext(tempfile.TemporaryDirectory())
        self.enterContext(patch.dict(os.environ, {"TRUTHENGINE_DB": str(Path(directory, "claims.db"))}))
        self.sync = self.enterContext(patch("truthengine.api.sync_hosted_catalog"))
        self.enterContext(patch("truthengine.api.discover_policy"))
        self.viewer = DemoSession("student-session", "viewer", "student-browser")
        self.reviewer = DemoSession("reviewer-session", "reviewer")
        self.other = DemoSession("other-session", "viewer", "other-browser")
        with database() as db:
            source = "https://example.edu/student-policy"
            doc = add(db, "public", "Student expenses", POLICY.encode(), source)
            db.execute("INSERT INTO public_source_heads VALUES (?,?,CURRENT_TIMESTAMP)", (source, doc))

        def policy_result(provider, prompt, data, **options):
            self.assertNotIn("railway-ticket.pdf", str(data))
            self.assertNotIn(CLAIM, str(data))
            if data["expense"] != "Train fare":
                return dict(status="insufficient evidence", reason="No rule for this expense.", citations=[])
            return dict(status="supported", reason="The policy covers hackathon train fares.",
                        citations=[dict(id=data["excerpts"][0]["id"], quote=POLICY)])

        self.model = self.enterContext(patch("truthengine.claim_review.generate", side_effect=policy_result))

    def report(self, claim_id):
        return review_claim_detail(claim_id, self.reviewer)["report"]

    def draft(self, report, authorized=True):
        return create_draft(DraftRequest(
            investigation_id=report["id"], authorized=authorized, recommendation=report["submitted"],
        ), self.reviewer)

    def test_matching_pdf_is_private_and_can_be_approved_by_a_reviewer(self):
        created = submit_claim_with_files(self.viewer, CLAIM, files=[ticket(400)])
        claim_id = created["id"]
        self.assertEqual(submit_claim_with_files(self.viewer, CLAIM, files=[ticket(400)]), created)
        claim = own_student_claims(self.viewer)[0]
        self.assertEqual(claim["status"], "pending approval")
        file_id = claim["attachments"][0]["id"]
        self.assertEqual(claim_attachment(file_id, self.viewer).media_type, "application/pdf")
        self.assertTrue(claim_attachment(file_id, self.reviewer).body.startswith(b"%PDF"))
        with self.assertRaises(HTTPException) as inaccessible:
            claim_attachment(file_id, self.other)
        self.assertEqual(inaccessible.exception.status_code, 404)
        self.assertEqual(documents()[0]["title"], "Student expenses")
        self.assertEqual(len(documents()), 1)
        with self.assertRaises(HTTPException):
            require_reviewer(self.viewer)

        report = self.report(claim_id)
        self.assertEqual([line["status"] for line in report["verdicts"]], ["supported", "supported"])
        with self.assertRaises(HTTPException):
            self.draft(report, authorized=False)
        draft = self.draft(report)
        self.assertEqual(draft["items"][0]["amount"], 400)
        self.assertEqual(draft["actor_role"], "reviewer")
        self.assertEqual(own_student_claims(self.viewer)[0]["status"], "approved")
        with database() as db:
            db.execute("DELETE FROM public_source_heads")
        self.assertEqual(self.draft(report)["id"], draft["id"])

    def test_mismatch_waits_for_a_reviewer_and_replacement_rechecks(self):
        claim_id = submit_claim_with_files(self.viewer, CLAIM, files=[ticket(840)])["id"]
        report = self.report(claim_id)
        self.assertEqual(report["verdicts"][0]["status"], "contradicted")
        self.assertIn("840", report["verdicts"][0]["reason"])
        with self.assertRaises(HTTPException):
            self.draft(report)
        request_claim_information(claim_id, CloseStudentClaim(reason="Please attach the ₹400 ticket."), self.reviewer)
        self.assertEqual(own_student_claims(self.viewer)[0]["status"], "needs information")
        updated = edit_claim_with_files(
            claim_id, self.viewer, claim_id, CLAIM, files=[ticket(400)], replace_files=True,
        )
        self.assertEqual(len(updated["attachments"]), 1)
        with self.assertRaises(HTTPException):
            self.draft(report)
        self.assertEqual(self.draft(self.report(claim_id))["items"][0]["amount"], 400)

    def test_missing_receipt_stays_pending_and_can_be_rejected(self):
        claim_id = submit_claim_with_files(self.viewer, CLAIM)["id"]
        self.assertEqual(self.report(claim_id)["verdicts"][0]["status"], "insufficient evidence")
        self.assertEqual(own_student_claims(self.viewer)[0]["status"], "pending approval")
        with self.assertRaises(HTTPException):
            self.draft(self.report(claim_id))
        close_student_claim(claim_id, CloseStudentClaim(reason="Missing ticket"), self.reviewer)
        claim = own_student_claims(self.viewer)[0]
        self.assertEqual((claim["status"], claim["note"]), ("rejected", "Missing ticket"))
        self.assertIsNone(claim.get("draft_id"))

    def test_named_event_and_date_conflicts_hold_an_equal_amount(self):
        event = 'Train fare ₹400 for hackathon "CodeFest".'
        date = 'Train fare ₹400 for a hackathon, journey date 2026-12-20.'
        for text, receipt, reason in [
            (event, ticket(400, " - Event OtherFest"), "named event"),
            (date, ticket(400, " - Journey date 2026-12-18"), "2026-12-18"),
        ]:
            with self.subTest(text=text):
                claim_id = submit_claim_with_files(self.viewer, text, files=[receipt])["id"]
                report = self.report(claim_id)
                self.assertFalse(report["items"][0]["allowed"])
                self.assertIn(reason, report["verdicts"][0]["reason"])
                with self.assertRaises(HTTPException):
                    self.draft(report)

    def test_unreadable_pdf_still_creates_a_pending_claim(self):
        file = UploadFile(io.BytesIO(b"%PDF-1.4 invalid"), filename="scan.pdf")
        claim_id = submit_claim_with_files(self.viewer, CLAIM, files=[file])["id"]
        self.assertEqual(own_student_claims(self.viewer)[0]["status"], "pending approval")
        self.assertIn("no readable text", self.report(claim_id)["verdicts"][0]["reason"])

    def test_screenshot_claim_preview_with_no_evidence(self):
        claim = StudentClaim(text=(
            "I want to claim ₹650 for the bus ticket I used to attend "
            "the intercollegiate robotics competition on 12 December 2026."
        ))
        preview = preview_claim(claim, self.viewer)
        self.assertEqual(preview["expenses"], [{"name": "Bus fare", "amount": 650.0}])
        self.assertEqual(preview["date"], "2026-12-12")
        claim_id = submit_claim_with_files(self.viewer, claim.text, "None reported")["id"]
        self.assertEqual(self.report(claim_id)["verdicts"][0]["status"], "insufficient evidence")

    def test_submission_retry_is_scoped_and_an_identical_new_claim_can_be_filed(self):
        submission_id = uuid4()
        first = submit_claim_with_files(self.viewer, CLAIM, submission_id=submission_id)
        self.assertEqual(first, submit_claim_with_files(self.viewer, CLAIM, submission_id=submission_id))
        with self.assertRaises(HTTPException) as changed:
            submit_claim_with_files(self.viewer, CLAIM.replace("400", "500"), submission_id=submission_id)
        self.assertEqual(changed.exception.status_code, 409)
        second = submit_claim_with_files(self.viewer, CLAIM, submission_id=uuid4())
        self.assertNotEqual(first, second)
        self.assertNotEqual(first, submit_claim_with_files(self.other, CLAIM, submission_id=submission_id))

    def test_signed_zero_and_malformed_amounts_are_never_eligible(self):
        for amount in ("-₹400", "₹-400", "₹0", "₹4,00", "₹400.001"):
            with self.subTest(amount=amount):
                text = CLAIM.replace("₹400", amount)
                self.assertEqual(preview_claim(StudentClaim(text=text), self.viewer)["expenses"], [])
                claim_id = submit_claim_with_files(self.viewer, text, files=[ticket(400)])["id"]
                with self.assertRaises(HTTPException):
                    self.draft(self.report(claim_id))

    def test_same_receipt_total_cannot_support_two_expenses(self):
        with patch("truthengine.claim_review.check_policy", return_value=("supported", "Allowed", [])):
            claim_id = submit_claim_with_files(
                self.viewer, "Train ₹400 and meals ₹400 for a hackathon.",
                files=[ticket(400, " - Meals included")],
            )["id"]
        report = self.report(claim_id)
        self.assertFalse(any(item["allowed"] for item in report["items"]))
        self.assertTrue(any(line["status"] == "conflicting" for line in report["verdicts"]))

    def test_reviewer_cannot_decide_from_a_version_before_a_student_edit(self):
        claim_id = submit_claim_with_files(self.viewer, CLAIM)["id"]
        edit_claim_with_files(claim_id, self.viewer, claim_id, CLAIM, "I have a new receipt.")
        old = CloseStudentClaim(reason="Previous receipt is missing", version=claim_id)
        for decide in (request_claim_information, close_student_claim):
            with self.subTest(action=decide.__name__), self.assertRaises(HTTPException) as error:
                decide(claim_id, old, self.reviewer)
            self.assertEqual(error.exception.status_code, 409)
        self.assertEqual(own_student_claims(self.viewer)[0]["status"], "pending approval")

    def test_a_review_finishing_after_an_edit_cannot_replace_the_current_report(self):
        claim_id = submit_claim_with_files(self.viewer, CLAIM)["id"]
        normal_policy = self.model.side_effect

        def edit_mid_review(provider, prompt, data, **options):
            self.model.side_effect = normal_policy
            self.updated = edit_claim_with_files(claim_id, self.viewer, claim_id, CLAIM, "New ticket details.")
            return normal_policy(provider, prompt, data, **options)

        self.model.side_effect = edit_mid_review
        old_report = review_demo(DemoInvestigation(answer=CLAIM, claim_id=claim_id, claim_version=claim_id), self.reviewer)
        self.assertTrue(old_report["stale"])
        self.assertEqual(self.report(claim_id)["claim_version"], self.updated["version"])
        self.assertEqual(own_student_claims(self.viewer)[0]["status"], "pending approval")

    def test_attachment_limit_and_non_pdf_do_not_create_claims(self):
        for files in ([ticket(400) for _ in range(4)], [UploadFile(io.BytesIO(b"plain text"), filename="ticket.pdf")]):
            with self.subTest(count=len(files)), self.assertRaises(HTTPException) as error:
                submit_claim_with_files(self.viewer, CLAIM, files=files)
            self.assertEqual(error.exception.status_code, 400)
        self.assertEqual(own_student_claims(self.viewer), [])

    def test_owner_gets_a_targeted_question_and_can_reply_on_the_same_claim(self):
        claim_id = submit_claim_with_files(self.viewer, CLAIM)["id"]
        self.assertIn("attach a readable train fare ticket", claim_next_step(claim_id, self.viewer)["question"])
        with self.assertRaises(HTTPException):
            claim_next_step(claim_id, self.other)
        request_claim_information(claim_id, CloseStudentClaim(reason="Upload the ₹400 ticket."), self.reviewer)
        self.assertEqual(claim_next_step(claim_id, self.viewer)["question"], "Upload the ₹400 ticket.")
        updated = edit_claim_with_files(claim_id, self.viewer, claim_id, CLAIM, files=[ticket(400)])
        self.assertEqual(updated["id"], claim_id)
        self.assertEqual(updated["status"], "pending approval")
        self.assertIsNone(claim_next_step(claim_id, self.viewer)["question"])
        self.assertTrue(self.report(claim_id)["items"][0]["allowed"])

    def test_reviewer_can_record_approval_while_waiting_without_unlocking_a_draft(self):
        claim_id = submit_claim_with_files(self.viewer, CLAIM)["id"]
        report = self.report(claim_id)
        request_claim_information(claim_id, CloseStudentClaim(reason="Missing ticket"), self.reviewer)
        decision = approve_claim_manually(claim_id, CloseStudentClaim(
            reason="Reviewer accepted alternate evidence", version=claim_id,
        ), self.reviewer)
        row = own_student_claims(self.viewer)[0]
        self.assertEqual(decision["status"], "approved")
        self.assertTrue(row["manual_approval"])
        self.assertNotIn("draft_id", row)
        self.assertIn("without a draft", review_claim_detail(claim_id, self.reviewer)["timeline"][0]["label"])
        with self.assertRaises(HTTPException):
            self.draft(report)
        with self.assertRaises(HTTPException):
            approve_claim_manually(claim_id, CloseStudentClaim(reason="Retry", version=claim_id), self.reviewer)

    def test_waiting_claim_manual_approval_checks_student_version(self):
        claim_id = submit_claim_with_files(self.viewer, CLAIM)["id"]
        edit_claim_with_files(claim_id, self.viewer, claim_id, CLAIM, "I have a new ticket.")
        with self.assertRaises(HTTPException) as conflict:
            approve_claim_manually(claim_id, CloseStudentClaim(reason="Old version", version=claim_id), self.reviewer)
        self.assertEqual(conflict.exception.status_code, 409)

    def test_hosted_verification_adds_policy_to_the_same_claim_then_revocation_blocks_draft(self):
        from truthengine.curriculum import sync_hosted_catalog
        from truthengine.source_activity import source_activity

        content = sample_pdf(POLICY)
        origin = "https://documents.example.org"
        manifest = [dict(
            id=1, course="Student hackathon travel", title="Reimbursement circular.pdf",
            academic_year="2026–27", status="unverified", digest=hashlib.sha256(content).hexdigest(),
        )]
        self.sync.side_effect = sync_hosted_catalog
        with database() as db:
            db.execute("DELETE FROM public_source_heads")

        def download(url, limit):
            return json.dumps(manifest).encode() if url.endswith("route=versions") else content

        def catalog(site):
            source_activity("catalog", "succeeded", url=f"{site}/curriculum/catalog")
            return {1: f"{site}/curriculum/files/1.pdf"}

        with patch.dict(os.environ, {"CURRICULUM_SITE_ORIGIN": origin, "OLOSTEP_API_KEY": "test"}), \
             patch("truthengine.curriculum.download_hosted", side_effect=download), \
             patch("truthengine.curriculum.catalog_entries", side_effect=catalog):
            claim_id = submit_claim_with_files(self.viewer, CLAIM, files=[ticket(400)])["id"]
            first = self.report(claim_id)
            self.assertFalse(first["items"][0]["allowed"])
            manifest[0]["status"] = "verified"
            second = review_demo(DemoInvestigation(answer=CLAIM, claim_id=claim_id), self.reviewer)
            self.assertTrue(second["items"][0]["allowed"])
            self.assertEqual(second["verdicts"][1]["citations"][0]["source"], origin + "/curriculum/files/1.pdf")
            self.assertTrue(any(event["method"] == "olostep" for event in second["activity"]))
            manifest[0]["status"] = "rejected"
            with self.assertRaises(HTTPException):
                self.draft(second)

    def test_policy_change_blocks_previously_eligible_expense(self):
        claim_id = submit_claim_with_files(self.viewer, CLAIM, files=[ticket(400)])["id"]
        report = self.report(claim_id)
        self.assertTrue(report["items"][0]["allowed"])
        with database() as db:
            db.execute("DELETE FROM public_source_heads")
        self.assertTrue(self.report(claim_id)["stale"])
        with self.assertRaises(HTTPException):
            self.draft(report)

    def test_partial_approval_excludes_unsupported_expenses(self):
        claim_id = submit_claim_with_files(
            self.viewer, CLAIM.rstrip(".") + " and a ₹200 registration fee.", files=[ticket(400)],
        )["id"]
        draft = self.draft(self.report(claim_id))
        self.assertEqual([line["item"] for line in draft["items"]], ["train"])
        self.assertEqual([line["item"] for line in draft["held_items"]], ["registration"])
        self.assertEqual(own_student_claims(self.viewer)[0]["status"], "partially approved")
