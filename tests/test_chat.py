import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from truthengine.chat import ChatQuestion, chat, retrieve_public, try_refresh
from truthengine.evidence import add, database
from truthengine.public_sources import PUBLIC_SCOPE, save_snapshot

RULES = "https://stvincentngp.edu.in/academic-rules"
PORTAL = "https://mahadbt.maharashtra.gov.in/home/index"


class ChatTest(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        env = patch.dict("os.environ", {"TRUTHENGINE_DB": str(Path(temporary.name) / "test.db")})
        env.start()
        self.addCleanup(env.stop)

    def snapshot(self, text, *, area="rules", year="2026–27", url=RULES):
        return save_snapshot(area, "Example public policy", url, text.encode(), year, method="test")

    def test_local_gap_triggers_one_targeted_lookup_and_cited_retry(self):
        self.snapshot("The grievance office receives requests.", area="services", year=None)
        quote = "The grievance office accepts a written complaint."
        url = "https://stvincentngp.edu.in/grievance"
        def refresh(*args, **kwargs):
            return self.snapshot(quote, area="services", year=None, url=url)
        def answer(provider, prompt, context, **kwargs):
            passage = context["passages"][0]
            if passage["quote"] != quote:
                return {"status": "gap", "answer": "Missing procedure.", "citations": []}
            return {"status": "answer", "answer": quote,
                    "citations": [{"id": passage["id"], "quote": quote}]}
        with patch("truthengine.chat.search_official", return_value=[{"url": url, "title": "Grievance"}]) as search, \
             patch("truthengine.chat.refresh_source", side_effect=refresh), \
             patch("truthengine.chat.generate", side_effect=answer) as model:
            result = chat(ChatQuestion(question="How can Asha contact the grievance office?"))
        search.assert_called_once()
        self.assertEqual(search.call_args.args[0], "SVPCET grievance official policy")
        self.assertEqual(model.call_count, 2)
        self.assertEqual(result["freshness"], "refreshed")
        self.assertEqual(result["citations"][0]["url"], url)

    def test_refresh_skips_irrelevant_first_result_and_uses_second(self):
        irrelevant = self.snapshot("General office opening hours.", area="services", year=None,
                                   url=RULES + "-office")
        relevant = self.snapshot("The grievance committee accepts written complaints.", area="services",
                                 year=None, url=RULES + "-grievance")
        links = [{"url": RULES + suffix, "title": suffix} for suffix in ("-office", "-grievance")]
        with patch("truthengine.chat.search_official", return_value=links), \
             patch("truthengine.chat.refresh_source", side_effect=[irrelevant, relevant]) as refresh:
            result = try_refresh("services", None, None, {"grievance"})
        self.assertEqual(result, relevant)
        self.assertEqual(refresh.call_count, 2)

    def test_provider_failure_still_offers_fresh_official_passage(self):
        self.snapshot("The grievance office exists.", area="services", year=None)
        quote = "Students may file a written grievance with the committee."
        url = RULES + "-grievance"
        with patch("truthengine.chat.generate", side_effect=OSError("model unavailable")), \
             patch("truthengine.chat.try_refresh", side_effect=lambda *args: self.snapshot(
                 quote, area="services", year=None, url=url)):
            result = chat(ChatQuestion(question="How do I file a grievance?"))
        self.assertEqual(result["status"], "gap")
        self.assertEqual(result["freshness"], "refreshed")
        self.assertEqual(result["citations"][0]["quote"], quote)
        self.assertEqual(result["citations"][0]["url"], url)

    def test_year_clarification_and_scholarship_application_type(self):
        self.assertEqual(chat(ChatQuestion(question="What are the attendance rules?"))["status"], "clarification")
        result = chat(ChatQuestion(question="MahaDBT scholarship deadline for 2026–27?"))
        self.assertEqual(result["status"], "clarification")
        self.assertIn("fresh application or a renewal", result["answer"])

    def test_grounded_answer_uses_only_the_requested_year_and_public_sources(self):
        quote = "Attendance requires 75 percent under the current assessment rules."
        public_id = self.snapshot(quote)
        self.snapshot("Attendance requires 65 percent under older regulations.", year="2025–26",
                      url=RULES + "-previous")
        with database() as db:
            add(db, "college", "Private upload", b"Attendance rules are entirely waived.")
            passage_id = db.execute("SELECT id FROM passages WHERE document_id=?", (public_id,)).fetchone()[0]
            db.execute("UPDATE passages SET locator='Page 20' WHERE id=?", (passage_id,))
        with patch("truthengine.chat.generate", return_value={
            "status": "answer", "answer": "The listed attendance requirement is 75 percent.",
            "citations": [{"id": passage_id, "quote": quote}],
        }) as model:
            result = chat(ChatQuestion(question="What are the attendance rules for 2026–27?"))
        passages = model.call_args.args[2]["passages"]
        self.assertEqual([source["id"] for source in passages], [passage_id])
        self.assertEqual(result["status"], "answer")
        self.assertEqual(result["citations"][0]["url"], RULES + "#page=20")

    def test_fabricated_citation_falls_back_to_official_passage(self):
        self.snapshot("The attendance policy applies to registered students.")
        with patch("truthengine.chat.generate", return_value={
            "status": "answer", "answer": "An unsupported statement.",
            "citations": [{"id": 1, "quote": "All attendance requirements have been removed."}],
        }):
            result = chat(ChatQuestion(question="Attendance rules for 2026–27?"))
        self.assertEqual(result["status"], "gap")
        self.assertIn("attendance policy", result["citations"][0]["quote"])
        self.assertNotIn("unsupported statement", result["answer"])

    def test_common_questions_quote_official_evidence_when_provider_fails(self):
        self.snapshot("A student must have an overall minimum 75% attendance of all classes.")
        self.snapshot("Fresh and renewal applications for academic year 2026-27 are accepted through the MahaDBT 2.0 Portal.",
                      area="scholarships", year=None, url=PORTAL)
        with patch("truthengine.chat.generate", side_effect=OSError("provider unavailable")):
            attendance = chat(ChatQuestion(question="Attendance requirements for 2026–27?"))
            scholarship = chat(ChatQuestion(question="Where do I apply for a fresh MahaDBT scholarship in 2026–27?"))
        self.assertEqual(attendance["status"], "answer")
        self.assertIn("75% attendance", attendance["citations"][0]["quote"])
        self.assertEqual(scholarship["status"], "answer")
        self.assertIn("MahaDBT 2.0 Portal", scholarship["answer"])

    def test_source_versions_are_reused_and_original_passages_preserved(self):
        first = self.snapshot("Attendance guidance version one.")
        second = self.snapshot("Attendance guidance version two.")
        self.assertNotEqual(first, second)
        self.assertEqual(self.snapshot("Attendance guidance version one."), first)
        matches, _ = retrieve_public("rules", "2026–27", ["attendance"])
        self.assertEqual([p["body"] for p in matches], ["Attendance guidance version one."])
        with database() as db:
            self.assertEqual(db.execute("SELECT count(*) FROM documents WHERE scope=?", (PUBLIC_SCOPE,)).fetchone()[0], 2)

    def test_failed_fresh_lookup_never_turns_stale_deadline_into_answer(self):
        self.snapshot("MahaDBT fresh applications for 2026-27 have a scholarship notice.",
                      area="scholarships", year=None, url=PORTAL)
        with patch("truthengine.chat.try_refresh", side_effect=ValueError("unavailable")), \
             patch("truthengine.chat.generate") as model:
            result = chat(ChatQuestion(question="Current scholarship deadline for 2026–27 fresh application"))
        self.assertEqual(result["freshness"], "unconfirmed")
        self.assertEqual(result["status"], "gap")
        self.assertEqual(result["citations"][0]["url"], PORTAL)
        model.assert_not_called()

    def test_olostep_receives_only_public_topic_year_and_application_kind(self):
        with patch("truthengine.chat.search_official", return_value=[{"url": PORTAL, "title": "MahaDBT"}]) as search, \
             patch("truthengine.chat.refresh_source", return_value=1) as refresh:
            result = try_refresh("scholarships", "2026–27", "fresh")
        self.assertEqual(result, 1)
        query = search.call_args.args[0]
        self.assertEqual(query, "MahaDBT post matric scholarship portal notice application deadline eligibility 2026–27 fresh")
        refresh.assert_called_once()


    # This publishes only to a temporary test database.
    def test_website_changes_only_after_staff_approval(self):
        from truthengine.staff_sources import approve_source, approved_notice, list_sources

        self.snapshot("Fresh and renewal applications for 2026–27 are accepted through the MahaDBT 2.0 Portal.",
                      area="scholarships", year=None, url=PORTAL)
        question = ChatQuestion(question="what is the scholrship website??")
        with patch("truthengine.chat.current_academic_year", return_value="2026–27"):
            before = chat(question)
            self.assertEqual(before["portal"]["url"], "https://mahadbt2.maharashtra.gov.in/")
            notice = ("Test notice: The scholarship application website for 26-27 has changed. "
                      "Use the new website: https://stvincentngp.edu.in/test-scholarship-portal")
            with database() as db:
                source = add(db, "staff_review", "Test scholarship notice.txt", notice.encode())
            row = next(snapshot for snapshot in list_sources()["snapshots"] if snapshot["id"] == source)
            self.assertEqual(row["status"], "awaiting_review")
            self.assertTrue(row["review_supported"])
            self.assertEqual(chat(question)["portal"]["url"], before["portal"]["url"])
            approve_source(source)
            after = chat(question)
            self.assertEqual(after["portal"]["url"], "https://stvincentngp.edu.in/test-scholarship-portal")
            self.assertEqual(after["citations"][0]["quote"], notice)
            self.assertEqual(approved_notice(source), notice)
            other_year = ChatQuestion(question="Scholarship portal for 25-26, fresh application")
            with patch("truthengine.chat.try_refresh", return_value=None):
                self.assertNotIn("portal", chat(other_year))

    def test_unapproved_host_and_case_upload_cannot_publish(self):
        from fastapi import HTTPException
        from truthengine.staff_sources import approve_source

        with database() as db:
            staff = add(db, "staff_review", "Unapproved URL.txt",
                        b"New scholarship site 2026-27: https://example.org/apply")
            case = add(db, "college", "Case attachment.txt",
                       b"Use the new scholarship website 2026-27: https://stvincentngp.edu.in/apply")
        for item, status in ((staff, 400), (case, 404)):
            with self.assertRaises(HTTPException) as error:
                approve_source(item)
            self.assertEqual(error.exception.status_code, status)
