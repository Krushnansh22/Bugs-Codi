import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from truthengine.chat import ChatQuestion, chat
from truthengine.public_sources import save_snapshot
from truthengine.scholarships import matches
from truthengine.evidence import database


class ScholarshipsTest(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        env = patch.dict("os.environ", {"TRUTHENGINE_DB": str(Path(temporary.name) / "test.db")})
        env.start()
        self.addCleanup(env.stop)

    def scheme(self, title, content, suffix):
        return save_snapshot("scholarships", title,
            f"https://mahadbt.maharashtra.gov.in/SchemeData/SchemeData?str={suffix}",
            content.encode(), method="test")

    def test_lists_category_without_requesting_application_type_or_year(self):
        self.scheme("Post-matric OBC scholarship", "Applicant category must be OBC.", "one")
        self.scheme("OBC tuition support", "The student belongs to Other Backward Classes.", "two")
        self.scheme("SC scholarship", "The student must belong to Scheduled Castes.", "three")
        with patch("truthengine.scholarships.search_official") as search:
            result = chat(ChatQuestion(question="List scholarships for OBC students"))
        self.assertEqual(result["status"], "answer")
        self.assertEqual(len(result["schemes"]), 2)
        self.assertTrue(all(s["category"] == "OBC" for s in result["schemes"]))
        self.assertTrue(all(s["deadline"] == "Not verified" for s in result["schemes"]))
        search.assert_not_called()

    def test_category_clarification(self):
        result = chat(ChatQuestion(question="List scholarship schemes"))
        self.assertEqual(result["clarify"], ["category"])

    def test_discovery_uses_category_only_without_name_or_income(self):
        quote = "The applicant should belong to OBC category."
        url = "https://mahadbt.maharashtra.gov.in/SchemeData/SchemeData?str=obc"
        def refresh(*args, **kwargs):
            return self.scheme("OBC scholarship", quote, "obc")
        with patch("truthengine.scholarships.search_official", return_value=[{"url": url, "title": "OBC scholarship"}]) as search, \
             patch("truthengine.scholarships.refresh_source", side_effect=refresh):
            result = chat(ChatQuestion(question="I am Asha, income 150000, list scholarship schemes for OBC"))
        self.assertEqual(result["schemes"][0]["quote"], quote)
        self.assertEqual(search.call_args.args[0], "MahaDBT OBC post matric scholarship schemes eligibility")

    def test_navigation_links_do_not_prove_scheme_eligibility(self):
        self.scheme("Other scheme", "Post Matric Scholarship to OBC Students\n\nPost Matric Scholarship to Girls Belonging to Other Backward Classes\n\nEligibility: SC students.", "menu")
        with database() as db:
            self.assertFalse(matches(db, "OBC", None))

    def test_search_failure_retains_stored_scheme(self):
        self.scheme("OBC scholarship", "Applicant category must be OBC.", "one")
        with patch("truthengine.scholarships.search_official", side_effect=ValueError("unavailable")):
            result = chat(ChatQuestion(question="Latest schemes for OBC students"))
        self.assertEqual(result["freshness"], "unconfirmed")
        self.assertEqual(len(result["schemes"]), 1)
