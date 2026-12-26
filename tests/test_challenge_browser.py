"""Run against the release files, including a second loopback origin."""
import json
from pathlib import Path
import subprocess
import sys
import unittest
from playwright.sync_api import expect, sync_playwright


class ChallengeBrowserTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        def serve():
            child = subprocess.Popen([sys.executable, "scripts/serve-challenge.py", "--port", "0"],
                                     stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True)
            def stop():
                child.terminate()
                child.communicate(timeout=5)
            cls.addClassCleanup(stop)
            url = child.stdout.readline().strip()
            if not url.startswith("http://127.0.0.1:"):
                raise RuntimeError("Static preview did not start")
            return url
        cls.base, cls.peer = serve(), serve()
        pw = sync_playwright().start()
        cls.addClassCleanup(pw.stop)
        cls.browser = pw.chromium.launch(headless=True)
        cls.addClassCleanup(cls.browser.close)

    def setUp(self):
        context = self.browser.new_context()
        self.addCleanup(context.close)
        self.page = context.new_page()
        self.errors, self.requests = [], []
        self.page.on("pageerror", lambda e: self.errors.append(str(e)))
        def route(r):
            self.requests.append(r.request.url)
            if r.request.url.startswith((self.base, self.peer)):
                r.continue_()
            else:
                r.abort()
        context.route("**/*", route)
        self.page.goto(self.base)
        expect(self.page.locator("#run")).to_be_enabled()

    def tearDown(self):
        self.assertEqual(self.errors, [])
        self.assertTrue(all(u.startswith((self.base, self.peer)) for u in self.requests))

    def run_review(self, count):
        self.page.locator("#run").click()
        expect(self.page.locator("#status")).to_contain_text(f"Review complete · {count} indicators")
        expect(self.page.locator("#calls")).to_have_text("3 agents invoked · 3 site reads")

    def test_review_compare_filter_and_export(self):
        page = self.page
        self.run_review(6)
        page.locator("#compare").click()
        expect(page.locator("#difference")).to_contain_text("6 of 6")
        page.locator("#filter").select_option("high")
        expect(page.locator("#findings details")).to_have_count(2)
        with page.expect_download() as download:
            page.locator("#export").click()
        data = json.loads(Path(download.value.path()).read_text())
        self.assertEqual(len(data["audit"]["findings"]), 6)
        self.assertNotIn("example.test", json.dumps(data))
        page.locator("#extra").check()
        self.run_review(18)
        page.locator("#extra").uncheck()
        page.locator('[value="healthy"]').check()
        self.run_review(0)
        expect(page.locator("#compare")).to_be_disabled()
        page.set_viewport_size({"width": 375, "height": 812})
        page.locator('[value="http"]').check()
        self.run_review(2)
        self.assertTrue(page.evaluate("document.documentElement.scrollWidth <= innerWidth"))

    def test_patch_flow_uses_the_real_findings(self):
        page = self.page
        self.run_review(6)
        eyes = page.locator("#eyes button")
        expect(eyes).to_have_count(6)
        expect(page.locator("#watching")).to_have_text("Six eyes watching")
        expect(page.locator("#request")).to_contain_text("GET http://identity.example.test/signin?password=")
        eyes.nth(1).click()
        expect(page.locator("#fix-title")).to_have_text("Password form can use GET")
        expect(page.locator("#fix-after pre")).to_contain_text('method="post"')
        page.locator("#patch").click()
        expect(page.locator("#watching")).to_have_text("Five eyes watching")
        expect(eyes.nth(1)).to_have_accessible_name("Password form can use GET, high, patched. Open the fix")
        for _ in range(5):
            page.locator("#next-eye").click()
            page.locator("#patch").click()
        expect(page.locator("#done-title")).to_have_text("Same road. Now it has a shield.")
        expect(page.locator("#request-after")).to_have_text("POST https://example.test/signin")
        page.locator('[value="healthy"]').check()
        self.run_review(0)
        expect(page.locator("#done-title")).to_have_text("No holes in this one.")
        page.locator('[value="risky"]').check()
        page.locator("#extra").check()
        self.run_review(18)
        expect(eyes).to_have_count(18)

    def test_peer_requires_permission_and_runs_locally(self):
        page = self.page
        self.run_review(6)
        page.get_by_text("Run a peer network", exact=True).click()
        page.locator("#peer").fill(self.peer + "immunemesh")
        page.once("dialog", lambda d: d.dismiss())
        page.locator("#visit").click()
        expect(page.locator("#peer-status")).to_contain_text("declined")
        self.assertFalse(any(u.startswith(self.peer) for u in self.requests))
        page.on("dialog", lambda d: d.accept())
        page.locator("#visit").click()
        expect(page.locator("#peer-status")).to_contain_text("3 agent calls")
        self.assertEqual([u for u in self.requests if u.startswith(self.peer)],
                         [self.peer + "agent-manifest.json", self.peer + "immunemesh.network.json"])
