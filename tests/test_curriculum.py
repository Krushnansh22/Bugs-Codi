import io
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi import BackgroundTasks, UploadFile

from truthengine import curriculum
from truthengine.chat import ChatQuestion, chat
from truthengine.evidence import database, extract


class CurriculumTest(unittest.TestCase):
    def setUp(self):
        temporary = self.enterContext(tempfile.TemporaryDirectory())
        self.enterContext(patch.dict("os.environ", {
            "TRUTHENGINE_DB": str(Path(temporary) / "test.db"),
            "CURRICULUM_PUBLIC_ORIGIN": "",
        }))
        self.enterContext(patch("truthengine.evidence.extract", side_effect=lambda title, data: [
            ("Page 1", f"Credits: {data[-1:].decode()}")
        ] if data.startswith(b"%PDF-") else extract(title, data)))

    def upload(self, credits, course="Data Structures"):
        tasks = BackgroundTasks()
        file = UploadFile(io.BytesIO(f"%PDF- {credits}".encode()), filename=f"curriculum-{credits}.pdf")
        response = curriculum.upload(tasks, course, "2026–27", file)
        self.assertEqual(response.status_code, 303)
        self.assertEqual(len(tasks.tasks), 1)
        tasks.tasks[0].func(**tasks.tasks[0].kwargs)

    def ask(self, course="Data Structures"):
        return chat(ChatQuestion(question=f"How many credits is {course} in 2026–27?"))

    def test_review_rejection_and_duplicate_import(self):
        self.upload(3)
        self.assertEqual(curriculum.review(1, "verified").status_code, 303)
        self.upload(4)
        answer = self.ask()
        self.assertIn("Credits: 4", answer["answer"])
        self.assertEqual(answer["citations"][0]["verification"], "unverified")
        self.assertNotIn("curriculum-3.pdf", str(answer["citations"]))
        self.assertEqual(curriculum.review(2, "rejected").status_code, 303)
        self.upload(4)
        answer = self.ask()
        self.assertIn("Credits: 3", answer["answer"])
        self.assertEqual(answer["citations"][0]["verification"], "verified")
        self.assertIn("Rejected", curriculum.documents().body.decode())

    def test_verify_changes_only_that_version_and_reject_with_no_fallback(self):
        self.upload(4)
        self.assertEqual(curriculum.review(1, "verified").status_code, 303)
        self.assertEqual(self.ask()["citations"][0]["verification"], "verified")
        self.upload(2, course="Databases")
        self.assertEqual(curriculum.review(2, "rejected").status_code, 303)
        self.assertEqual(self.ask("Databases")["citations"], [])

    def test_public_sync_discovers_and_downloads_the_uploaded_version(self):
        origin = "https://curriculum.example.org"
        catalog_url = origin + "/curriculum/catalog"
        with patch.dict("os.environ", {"CURRICULUM_PUBLIC_ORIGIN": origin}), \
             patch("truthengine.curriculum.scrape_policy", return_value=(
                 catalog_url, "[New PDF](/curriculum/files/1.pdf) [Other](https://other.example.org/curriculum/files/1.pdf)", "scrape-id"
             )) as scrape, patch("truthengine.curriculum.build_opener") as opener:
            opener.return_value.open.return_value.__enter__.return_value.read.return_value = b"%PDF- 4"
            self.upload(4)
            scrape.assert_called_once_with(catalog_url, {"curriculum.example.org"}, timeout=8, refresh=True)
            opener.return_value.open.assert_called_once_with(origin + "/curriculum/files/1.pdf", timeout=8)
            self.assertIn("Credits: 4", self.ask()["answer"])

    def test_failed_import_preserves_the_current_version(self):
        self.upload(3)
        with patch("truthengine.curriculum.catalog_entries", side_effect=ValueError("Not reachable")):
            self.upload(4)
        self.assertIn("Credits: 3", self.ask()["answer"])
        with database() as db:
            row = db.execute("SELECT import_error, document_id FROM curriculum_versions WHERE id=2").fetchone()
        self.assertIn("could not read", row["import_error"])
        self.assertIsNone(row["document_id"])

    def test_government_question_triggers_an_official_lookup(self):
        from truthengine.public_sources import save_snapshot

        url = "https://www.myscheme.gov.in/schemes/pm-kisan"
        quote = "PM Kisan provides income support to eligible farmer families."

        def save(area, title, source, year, **kwargs):
            return save_snapshot(area, title, source, quote.encode(), year, method="test")

        with patch("truthengine.chat.search_official", return_value=[{"url": url, "title": "PM Kisan"}]) as search, \
             patch("truthengine.chat.refresh_source", side_effect=save), \
             patch("truthengine.chat.generate", side_effect=lambda provider, prompt, data, **kwargs: {
                 "status": "answer", "answer": quote, "citations": [{"id": data["passages"][0]["id"], "quote": quote}],
             }):
            reply = chat(ChatQuestion(question="What does the PM Kisan government scheme provide?"))
        search.assert_called_once()
        self.assertIn("kisan", search.call_args.args[0])
        self.assertIn("www.myscheme.gov.in", search.call_args.args[1])
        self.assertEqual(reply["status"], "answer", reply)
        self.assertEqual(reply["citations"][0]["url"], url)

    def test_local_chat_reads_hosted_versions_and_applies_hosted_review(self):
        import hashlib
        import json

        origin = "https://documents.example.org"
        manifest = []
        files = {}
        for version, credits in [(1, 3), (2, 4)]:
            path = f"/curriculum/files/{version}.pdf"
            content = f"%PDF- {credits}".encode()
            files[origin + path] = content
            manifest.append(dict(id=version, course="Data Structures", academic_year="2026–27",
                                 title=f"course-v{version}.pdf", digest=hashlib.sha256(content).hexdigest(),
                                 status="verified" if version == 1 else "unverified"))

        def download(url, limit):
            if url == origin + "/api/documents?route=versions":
                return json.dumps(manifest).encode()
            return files[url]

        with patch.dict("os.environ", {"CURRICULUM_SITE_ORIGIN": origin, "OLOSTEP_API_KEY": "mock"}), \
             patch("truthengine.curriculum.download_hosted", side_effect=download), \
             patch("truthengine.curriculum.catalog_entries", return_value={
                 1: origin + "/curriculum/files/1.pdf", 2: origin + "/curriculum/files/2.pdf",
             }) as discover:
            answer = self.ask()
            self.assertIn("Credits: 4", answer["answer"])
            self.assertEqual(answer["citations"][0]["verification"], "unverified")
            self.assertEqual(answer["citations"][0]["url"], origin + "/curriculum/files/2.pdf#page=1")
            discover.assert_called_once_with(origin)
            manifest[1]["status"] = "rejected"
            self.assertIn("Credits: 3", self.ask()["answer"])
            self.assertEqual(self.ask()["citations"][0]["verification"], "verified")
