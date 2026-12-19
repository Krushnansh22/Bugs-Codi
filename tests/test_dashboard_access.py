import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi import HTTPException, Request, Response

from truthengine.api import DraftRequest, DemoInvestigation, create_draft, review_demo, update_demo_evidence
from truthengine.demo_access import demo_session, enter_reviewer, leave_reviewer, require_reviewer
from truthengine.demo_review import TRAIN_REQUEST


def request(response=None):
    cookies = [] if response is None else [(b"cookie", "; ".join(value.split(";", 1)[0] for value in response.headers.getlist("set-cookie")).encode())]
    return Request({"type": "http", "headers": cookies, "scheme": "http", "path": "/"})


class DashboardAccessTest(unittest.TestCase):
    def setUp(self):
        directory = self.enterContext(tempfile.TemporaryDirectory())
        self.enterContext(patch.dict("os.environ", {"TRUTHENGINE_DB": str(Path(directory) / "test.db")}))

    def test_viewer_default_and_exit_revokes_the_reviewer_cookie(self):
        viewer = demo_session(request(), Response())
        self.assertEqual(viewer.role, "viewer")
        with self.assertRaises(HTTPException) as blocked:
            require_reviewer(viewer)
        self.assertEqual(blocked.exception.status_code, 403)
        response = Response()
        self.assertEqual(enter_reviewer(request(), response)["role"], "reviewer")
        reviewer_request = request(response)
        self.assertEqual(require_reviewer(demo_session(reviewer_request, Response())).role, "reviewer")
        leave_reviewer(reviewer_request, Response())
        self.assertEqual(demo_session(reviewer_request, Response()).role, "viewer")

    def test_viewer_review_cannot_supersede_reviewer_review(self):
        response = Response()
        enter_reviewer(request(), response)
        reviewer = demo_session(request(response), Response())
        viewer = demo_session(request(), Response())
        update_demo_evidence("approval")
        saved = review_demo(DemoInvestigation(answer=TRAIN_REQUEST), reviewer)
        review_demo(DemoInvestigation(answer=TRAIN_REQUEST), viewer)
        draft = create_draft(DraftRequest(investigation_id=saved["id"], authorized=True,
                                          recommendation=TRAIN_REQUEST), reviewer)
        self.assertEqual(draft["actor_role"], "reviewer")
        self.assertEqual([item["item"] for item in draft["items"]], ["train"])
