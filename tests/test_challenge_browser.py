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
        def serve(*options):
            child = subprocess.Popen([sys.executable, "scripts/serve-challenge.py", "--port", "0", *options],
                                     stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True)
            def stop():
                child.terminate()
                child.communicate(timeout=5)
            cls.addClassCleanup(stop)
            url = child.stdout.readline().strip()
            if not url.startswith("http://127.0.0.1:"):
                raise RuntimeError("Static preview did not start")
            return url
        cls.base, cls.peer = serve(), serve('--ollama', 'immunemesh-unavailable')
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
        self.assertEqual([e["id"] for e in data["explanations"]],
                         [row["findingId"] for row in data["team"]["queue"]])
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

    def test_explanations_match_current_eye_and_clear_on_reset(self):
        page=self.page
        self.run_review(6)
        page.set_viewport_size({"width":375,"height":812})
        page.locator("#eyes button").nth(1).click()
        summary=page.locator("#fix-coach summary")
        summary.press("Enter")
        expect(page.locator("#fix-why")).to_contain_text("history")
        expect(page.locator("#fix-verify")).to_contain_text("POST over HTTPS")
        expect(page.locator("#fix-links")).to_have_text("IM-002 · IM-003 · IM-004")
        self.assertTrue(page.evaluate("document.documentElement.scrollWidth <= innerWidth"))
        page.locator("#back").click()
        page.locator("#eyes button").nth(2).click()
        expect(page.locator("#fix-why")).to_be_hidden()
        page.locator('[value="healthy"]').check()
        expect(page.locator("#fix-why")).to_be_empty()
        expect(page.locator("#findings")).to_be_empty()
        self.run_review(0)
        with page.expect_download() as download:
            page.locator("#export").click()
        data=json.loads(Path(download.value.path()).read_text())
        self.assertEqual(data["explanations"],[])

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

    def test_agent_walkthrough_and_grounded_followups(self):
        page=self.page
        self.run_review(6)
        page.locator("#see-agents").click()
        page.locator("#replay").click()
        expect(page.locator("#replay")).to_have_text("Stop replay")
        page.locator("#phases button").last.click()
        expect(page.locator("#phase-body")).to_contain_text("6 of 6")
        page.locator("#focus-id").select_option("IM-003")
        page.locator("#prompts button").nth(1).click()
        expect(page.locator("#conversation")).to_contain_text("history")
        page.locator("#question").fill("How can I verify it?")
        page.locator("#question").press("Enter")
        expect(page.locator("#conversation")).to_contain_text("POST over HTTPS")
        with page.expect_download() as dl:
            page.locator("#save-brief").click()
        report=Path(dl.value.path()).read_text(encoding="utf8")
        self.assertIn("KB-01",report)
        self.assertIn("POST over HTTPS",report)
        self.assertNotIn("How can I",report)
        page.set_viewport_size({"width": 360, "height": 800})
        self.assertTrue(page.evaluate("document.documentElement.scrollWidth <= innerWidth"))
        page.locator("#open-focus").click()
        expect(page.locator("#fix-title")).to_contain_text("GET")
        page.locator("#extra").check()
        expect(page.locator("#studio")).to_be_hidden()
        expect(page.locator("#conversation")).to_be_empty()
        self.run_review(18)
        page.locator("#phases button").last.click()
        expect(page.locator("#phase-detail")).to_contain_text("Transport configuration")
        expect(page.locator("#local-model")).to_be_hidden()
        page.goto(self.peer)
        self.run_review(6)
        page.locator("#local-model").check()
        page.route("**/_local/plan",lambda route:route.fulfill(status=503,body=""))
        page.locator("#prompts button").first.click()
        expect(page.locator("#conversation")).to_contain_text("local model unavailable")

    def test_local_plan_opt_in_and_origin_boundary(self):
        page=self.page
        page.goto(self.peer)
        self.run_review(6)
        calls=[]
        def model(route):
            calls.append(route.request.post_data_json)
            route.fulfill(json={"engine":"test model","plan":{"intent":"why","also":"verify"}})
        page.route("**/_local/plan",model)
        page.locator("#prompts button").nth(1).click()
        self.assertEqual(calls,[])
        page.locator("#local-model").check()
        page.locator("#prompts button").nth(1).click()
        expect(page.locator("#conversation article").last).to_contain_text("Local model · test model")
        expect(page.locator("#conversation article").last).to_contain_text("Verify")
        self.assertEqual(calls,[{"question":"Why does it matter?"}])
        headers={"X-ImmuneMesh":"review", "Content-Type":"application/json"}
        for origin,body,status in [(self.base,"{}",403),(self.peer,"{}",422),(self.peer," "*2100,413)]:
            res=page.request.post(self.peer+"_local/plan",headers={**headers,"Origin":origin.rstrip("/")},data=body)
            self.assertEqual(res.status,status)
