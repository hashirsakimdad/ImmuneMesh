"""Native Chromium acceptance tests for the actual local operator console."""
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import unittest
from urllib.request import urlopen

from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[1]
TOKEN = "browser-test-only-token-0123456789abcdef"


class ConsoleBrowserTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.playwright = sync_playwright().start()
        cls.addClassCleanup(cls.playwright.stop)
        cls.browser = cls.playwright.chromium.launch(headless=True)
        cls.addClassCleanup(cls.browser.close)

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        env = os.environ | {"IMMUNEMESH_ADMIN_TOKEN":TOKEN,"IMMUNEMESH_PORT":"0",
                            "IMMUNEMESH_DB":str(Path(tmp.name)/"registry.sqlite3")}
        self.server = subprocess.Popen([sys.executable,"-m","mesh.server"],cwd=ROOT,env=env,
                                       stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
        self.addCleanup(self.stop_server)
        # Server prints the bound port before Uvicorn serves.
        line = self.server.stdout.readline().strip()
        self.assertTrue(line.startswith("MESH_PORT="), line)
        self.origin = "http://127.0.0.1:" + line.split("=",1)[1]
        for _ in range(40):
            try:
                with urlopen(self.origin + "/v1/info", timeout=.5): break
            except OSError:
                time.sleep(.1)
        else:
            self.fail("Server failed to start")
        self.context = self.browser.new_context(viewport={"width":1280,"height":900})
        self.addCleanup(self.context.close)
        self.external, self.errors = [], []
        def route(r):
            if r.request.url.startswith(self.origin + "/"): r.continue_()
            else:
                self.external.append(r.request.url)
                r.abort()
        self.context.route("**/*", route)
        self.page = self.context.new_page()
        self.page.on("pageerror", lambda e: self.errors.append(str(e)))
        self.page.goto(self.origin + "/console/")

    def stop_server(self):
        self.server.terminate()
        try: self.server.communicate(timeout=5)
        except subprocess.TimeoutExpired:
            self.server.kill()
            self.server.communicate()

    def tearDown(self):
        self.assertEqual(self.external,[], "No external requests expected")
        self.assertEqual(self.errors,[], "No uncaught page errors expected")

    def unlock(self):
        self.page.locator("#token").fill(TOKEN)
        self.page.locator("#unlock-btn").click()
        expect(self.page.locator("#workspace")).to_be_visible()

    def seed(self):
        expect(self.page.locator("#seed")).to_be_disabled()
        self.page.locator("#authorize-demo").check()
        self.page.locator("#seed").click()
        expect(self.page.locator("#metric-registered")).to_have_text("3")

    def test_invalid_token_unlock_and_lock(self):
        self.page.locator("#token").fill("x"*32)
        self.page.locator("#unlock-btn").click()
        expect(self.page.locator("#notice")).to_contain_text("Access denied")
        expect(self.page.locator("#workspace")).to_be_hidden()
        self.unlock()
        expect(self.page.locator("#metric-registered")).to_have_text("0")
        self.page.locator("#lock-btn").click()
        expect(self.page.locator("#workspace")).to_be_hidden()
        expect(self.page.locator("#token")).to_have_value("")
        self.assertEqual(self.page.evaluate("localStorage.length + sessionStorage.length"),0)

    def test_demo_and_revoke(self):
        self.unlock()
        self.seed()
        expect(self.page.locator("#metric-publishing")).to_have_text("2")
        expect(self.page.locator("#agent-rows tr")).to_have_count(3)
        expect(self.page.locator("#indicator-list .indicator-row")).to_have_count(3)
        publisher = self.page.locator("#agent-rows tr").filter(has_text="Publish").first
        publisher.get_by_role("button", name="Revoke identity").click()
        expect(self.page.locator("#revoke-dialog")).to_be_visible()
        self.page.locator("#cancel-revoke").click()
        expect(self.page.locator("#metric-publishing")).to_have_text("2")
        publisher.get_by_role("button", name="Revoke identity").click()
        self.page.locator("#confirm-revoke").click()
        expect(self.page.locator("#metric-publishing")).to_have_text("1")
        expect(self.page.locator("#metric-revoked")).to_have_text("1")

    def test_remove_revoked_identities(self):
        self.unlock()
        self.seed()
        expect(self.page.locator("#purge")).to_be_disabled()
        self.page.locator("#agent-rows button").first.click()
        self.page.locator("#confirm-revoke").click()
        expect(self.page.locator("#metric-revoked")).to_have_text("1")
        self.page.locator("#purge").click()
        self.page.locator("#cancel-purge").click()
        expect(self.page.locator("#metric-registered")).to_have_text("3")
        self.page.locator("#purge").click()
        self.page.locator("#confirm-purge").click()
        expect(self.page.locator("#metric-registered")).to_have_text("2")
        expect(self.page.locator("#purge")).to_be_disabled()

    def test_trust_evaluation_negative_controls(self):
        self.unlock()
        self.page.locator("#run-trust").click()
        expect(self.page.locator("#trust-results")).to_be_visible()
        expect(self.page.locator("#trust-weighted-score")).to_have_text("12 / 12 correct")
        expect(self.page.locator("#trust-raw-score")).to_have_text("1 / 12 correct")
        self.page.locator("#trust-scenario").select_option("behavior-shift")
        expect(self.page.locator("#trust-weighted-detail")).to_contain_text("12 incorrect")
        self.page.locator("#trust-scenario").select_option("sparse-history")
        expect(self.page.locator("#trust-weighted-detail")).to_contain_text("12 abstained")
        expect(self.page.locator("#metric-registered")).to_have_text("0")
        self.page.locator("#lock-btn").click()
        expect(self.page.locator("#workspace")).to_be_hidden()
        expect(self.page.locator("#trust-results")).to_be_hidden()

    def test_memory_temporal_evaluation(self):
        self.unlock()
        self.page.locator("#run-memory").click()
        expect(self.page.locator("#memory-results")).to_be_visible()
        expect(self.page.locator("#memory-frozen-score")).to_have_text("16 / 24 correct")
        expect(self.page.locator("#memory-adaptive-score")).to_have_text("21 / 24 correct")
        expect(self.page.locator("#memory-rounds tr")).to_have_count(24)
        self.page.locator("#memory-scenario").select_option("feedback-gap")
        expect(self.page.locator("#memory-adaptive-detail")).to_contain_text("15 abstained")
        expect(self.page.locator("#memory-no-indicators")).to_be_visible()
        self.page.locator("#memory-scenario").select_option("noisy-stable")
        expect(self.page.locator("#memory-alerts")).to_contain_text("1 error alert")
        expect(self.page.locator("#metric-registered")).to_have_text("0")
        self.page.locator("#lock-btn").click()
        expect(self.page.locator("#memory-results")).to_be_hidden()

    def test_mobile_layout_and_reload_locked(self):
        self.page.set_viewport_size({"width":390,"height":844})
        self.unlock()
        self.seed()
        self.assertTrue(self.page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1"))
        self.page.reload()
        expect(self.page.locator("#unlock")).to_be_visible()
        expect(self.page.locator("#workspace")).to_be_hidden()
        self.unlock()
        expect(self.page.locator("#metric-registered")).to_have_text("3")


if __name__ == "__main__":
    unittest.main()
