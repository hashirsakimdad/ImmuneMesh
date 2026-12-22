"""Real-browser integration tests; require Playwright Chromium installed locally."""
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from functools import partial
from threading import Thread
import unittest
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[1]

class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, *_):
        pass

class BrowserTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), partial(QuietHandler, directory=str(ROOT)))
        cls.thread = Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()
        cls.addClassCleanup(cls.server.server_close)
        cls.addClassCleanup(cls.server.shutdown)
        cls.origin = f"http://127.0.0.1:{cls.server.server_port}"
        cls.playwright = sync_playwright().start()
        cls.addClassCleanup(cls.playwright.stop)
        cls.browser = cls.playwright.chromium.launch(headless=True)
        cls.addClassCleanup(cls.browser.close)

    def setUp(self):
        self.context = self.browser.new_context()
        self.addCleanup(self.context.close)
        self.external_requests = []
        def route(request_route):
            if request_route.request.url.startswith(self.origin + "/"):
                request_route.continue_()
            else:
                self.external_requests.append(request_route.request.url)
                request_route.abort()
        self.context.route("**/*", route)
        self.page = self.context.new_page()
        self.page.goto(self.origin + "/demo/")

    def tearDown(self):
        self.assertEqual(self.external_requests, [], "Synthetic fixtures must never trigger external requests")

    def inspect(self, fixture):
        self.page.locator("#fixture").select_option(fixture)
        self.page.locator("#run").click()
        expect(self.page.locator("#status")).to_have_text("Inspection complete.")
        expect(self.page.locator("#steps li.done")).to_have_count(4)

    def test_risky_fixture(self):
        self.inspect("risky")
        expect(self.page.locator(".finding")).to_have_count(6)
        expect(self.page.locator(".metric.high strong")).to_have_text("2")
        expect(self.page.get_by_text("Password form can use GET")).to_be_visible()

    def test_healthy_fixture_and_report_reset(self):
        self.inspect("risky")
        self.inspect("healthy")
        expect(self.page.locator(".finding")).to_have_count(0)
        expect(self.page.locator(".empty")).to_be_visible()

    def test_http_fixture(self):
        self.inspect("http")
        expect(self.page.locator(".finding")).to_have_count(2)

    def test_signed_focused_profiles(self):
        self.page.locator("#rule-pack").select_option("authentication")
        self.inspect("risky")
        expect(self.page.locator(".finding")).to_have_count(3)
        expect(self.page.locator(".pack-provenance")).to_contain_text("authentication v1")
        expect(self.page.locator(".pack-provenance")).to_contain_text("7/10")
        self.page.locator("#rule-pack").select_option("resources")
        expect(self.page.locator(".finding")).to_have_count(0)
        self.inspect("risky")
        expect(self.page.locator(".finding")).to_have_count(3)
        expect(self.page.locator(".metric.high strong")).to_have_text("0")
        expect(self.page.locator(".pack-provenance")).to_contain_text("resources v1")

    def test_optional_evidence_and_export(self):
        self.page.locator("#include-evidence").check()
        self.inspect("risky")
        expect(self.page.locator(".finding")).to_have_count(18)
        expect(self.page.locator(".coverage")).to_contain_text("TLS: supplied")
        expect(self.page.locator(".triage")).to_contain_text("100/100")
        expect(self.page.locator(".reasoning-plan")).to_contain_text("18 indicator references checked")
        expect(self.page.locator(".remediation-list li")).to_have_count(18)
        with self.page.expect_download() as d:
            self.page.get_by_role("button", name="Export JSON").click()
        import json
        report = json.loads(d.value.path().read_text())
        self.assertEqual(report["schemaVersion"], 2)
        self.assertEqual(report["reasoning"]["validatedFindings"], 18)
        self.assertEqual(report["coverage"]["supplementalProvenance"], "synthetic-lab")
        self.assertNotIn("unsafe-eval", report.keys())
        self.assertNotIn("max-age=0", json.dumps(report))

    def test_human_review_filters_and_export(self):
        self.inspect("risky")
        original_score = self.page.locator(".triage strong").inner_text()
        self.page.locator("#review-IM-002").select_option("keep")
        self.page.locator("#review-IM-003").select_option("dismiss")
        expect(self.page.locator(".review-counts")).to_contain_text("4 pending · 1 kept · 0 deferred · 1 dismissed")
        self.page.locator("#filter-review").select_option("dismiss")
        expect(self.page.locator(".finding:visible")).to_have_count(1)
        expect(self.page.locator(".result-count")).to_have_text("Showing 1 of 6 findings")
        expect(self.page.locator(".triage strong")).to_have_text(original_score)
        with self.page.expect_download() as d:
            self.page.get_by_role("button", name="Export JSON").click()
        import json
        report = json.loads(d.value.path().read_text())
        self.assertEqual(len(report["findings"]), 6)
        self.assertEqual(report["review"]["counts"]["dismiss"], 1)
        self.assertEqual(report["review"]["auditDigest"], report["integrity"]["digest"])
        self.assertEqual(len(report["integrity"]["digest"]), 64)
        self.inspect("healthy")
        expect(self.page.locator(".finding")).to_have_count(0)

    def test_specialist_review_panel(self):
        self.page.locator("#include-evidence").check()
        self.inspect("risky")
        self.page.locator(".specialist-team summary").click()
        expect(self.page.locator(".specialist-row")).to_have_count(4)
        expect(self.page.locator(".specialist-team")).to_contain_text("Transport configuration review")
        expect(self.page.locator(".specialist-team")).to_contain_text("No independent confirmation")
        self.page.locator("#include-evidence").uncheck()
        self.inspect("healthy")
        self.page.locator(".specialist-team summary").click()
        expect(self.page.locator(".specialist-team")).to_contain_text("Not assessed")

    def test_knowledge_and_session_feedback_preview(self):
        self.inspect("risky")
        self.page.locator(".knowledge-panel:not(.feedback-panel) summary").click()
        expect(self.page.locator(".knowledge-panel:not(.feedback-panel)")).to_contain_text("KB-01")
        self.page.locator(".feedback-panel summary").click()
        self.page.get_by_role("button", name="Load synthetic history").click()
        expect(self.page.locator(".feedback-panel [role=status]")).to_contain_text("4 cases")
        expect(self.page.locator(".feedback-queue li")).to_have_count(6)
        self.page.get_by_role("button", name="Clear history").click()
        expect(self.page.locator(".feedback-panel [role=status]")).to_have_text("History cleared.")
        expect(self.page.locator(".feedback-queue li")).to_have_count(0)
        self.inspect("healthy")
        self.page.locator(".feedback-panel summary").click()
        expect(self.page.locator(".feedback-panel [role=status]")).to_have_text("No history loaded.")

    def test_native_dom_scope_and_privacy(self):
        snapshot = self.page.evaluate("""async () => {
          const {observeDocument} = await import('/extension/observe.js');
          const template = document.createElement('template');
          template.innerHTML = '<form id="login" method="post" action="/login"><input name="elements" type="text" value="PRIVATE"><input type="password" value="FAKE_SECRET"><button formmethod="get">Go</button></form><script src="http://example.test/x.js"></script>';
          return observeDocument(template.content, 'https://example.test/login?token=FAKE_SECRET');
        }""")
        self.assertEqual(snapshot["counts"]["passwordGetForms"], 1)
        self.assertEqual(snapshot["counts"]["mixedActiveResources"], 1)
        self.assertNotIn("FAKE_SECRET", str(snapshot))
        self.assertNotIn("example.test", str(snapshot))

if __name__ == "__main__":
    unittest.main()
