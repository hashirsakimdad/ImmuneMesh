"""Native Chromium acceptance tests for the actual local operator console."""
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import unittest
from urllib.request import urlopen

import json
import pyotp
from websockets.sync.client import connect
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
        env = os.environ | {"IMMUNEMESH_NOTIFICATIONS":"off","IMMUNEMESH_ADMIN_TOKEN":TOKEN,"IMMUNEMESH_PORT":"0",
                            "IMMUNEMESH_MFA_KEY_FILE":str(Path(tmp.name)/"mfa.key"),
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

    def test_signal_playback_layout_and_registry(self):
        self.unlock()
        expect(self.page.locator("html")).to_have_attribute("data-mode","signal")
        expect(self.page.locator("#layout, #theme")).to_have_count(0)
        self.assertEqual(self.page.evaluate("getComputedStyle(document.documentElement).colorScheme"),"light")
        expect(self.page.locator("#play")).to_be_disabled()
        self.seed()
        self.page.locator("#guide-mode").click()
        self.page.locator("#node1").press("Enter")
        expect(self.page.locator("#picked")).to_have_text("Publisher 1")
        self.page.locator("#step1").click()
        expect(self.page.locator("#run-state")).to_have_text("Paused")
        position = self.page.locator("#scrub").input_value()
        for width in (1280, 390, 1024):
            self.page.set_viewport_size({"width":width,"height":900})
            expect(self.page.locator("#picked")).to_have_text("Publisher 1")
            expect(self.page.locator("#scrub")).to_have_value(position)
            self.assertTrue(self.page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1"))
        self.page.locator("#to-agent").click()
        expect(self.page.locator("#agent-rows tr")).to_have_count(1)
        self.page.locator("#lock-btn").click()
        expect(self.page.locator("#diagram")).to_be_empty()
        expect(self.page.locator("#find")).to_have_value("")

    def test_operator_events_replay_and_zoom(self):
        self.unlock()
        self.seed()
        expect(self.page.locator("#event-list button")).to_have_count(9)
        self.page.locator("#event-list button").first.click()
        expect(self.page.locator("#event-kind")).to_have_text("Summary read")
        expect(self.page.locator("#run-state")).to_have_text("Paused")
        self.page.locator("#zoom-in").click()
        expect(self.page.locator("#zoom-fit")).to_have_text("125%")
        self.page.locator("#diagram").press("Home")
        expect(self.page.locator("#zoom-fit")).to_have_text("100%")
        self.page.locator("#event-filter").select_option("data")
        expect(self.page.locator("#event-list button")).to_have_count(3)
        self.page.locator("#replay-all").click()
        expect(self.page.locator("#run-state")).to_have_text("Replay")
        self.page.locator("#live-mode").click()
        expect(self.page.locator("#run-state")).to_have_text("Live")
        self.page.locator("#lock-btn").click()
        expect(self.page.locator("#event-list")).to_be_empty()

    def test_operator_decisions_and_reviews(self):
        self.unlock()
        self.seed()
        find = self.page.locator
        find("#event-list button").first.click()
        expect(find("#decision-title")).to_have_text("Summary read")
        expect(find("#decision-evidence")).to_contain_text("Consent #2")
        find("#event-flagged").click()
        expect(find("#event-review-status")).to_have_text("Flagged")
        find("#event-clear").click()
        expect(find("#event-review-status")).to_have_text("Unreviewed")
        find("#run-trust").click()
        expect(find("#case-verdict")).to_have_text("Absent")
        expect(find("#case-steps")).to_contain_text("17/9")
        find("#case-reviewed").click()
        expect(find("#case-review-status")).to_have_text("Reviewed")
        find("#trust-scenario").select_option("sparse-history")
        expect(find("#case-verdict")).to_have_text("Abstained")
        expect(find("#case-review-status")).to_have_text("Unreviewed")
        find("#lock-btn").click()
        expect(find("#decision-evidence")).to_be_empty()
        expect(find("#case-steps")).to_be_empty()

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

    def test_security_monitor_live_filters_exports_and_lock(self):
        self.unlock()
        find = self.page.locator
        find("#audit-panel > summary").click()
        expect(find("#audit-content")).to_be_visible()
        expect(find("#audit-total")).to_have_text("0")
        # Real requests in a separate test client trigger the next dashboard poll.
        for _ in range(3):
            r=self.context.request.post(self.origin+"/console/api/login",
                                        data={"name":"sample.user","password":"local test password"})
            self.assertEqual(r.status,403)
        expect(find("#audit-total")).to_have_text("1",timeout=15000)
        find("#audit-alerts button").click()
        expect(find("#audit-subject")).to_have_value("sample.user")
        expect(find("#audit-kind")).to_have_value("rejected")
        expect(find("#audit-events .audit-line")).to_have_count(3)
        self.page.set_viewport_size({"width":390,"height":844})
        self.assertTrue(find("#audit-panel").evaluate("el=>el.scrollWidth<=el.clientWidth+1"))
        with self.page.expect_download() as download:
            find("#audit-csv").click()
        csv=download.value.path().read_text()
        self.assertEqual(len(csv.splitlines()),4)
        self.assertIn("'@unknown",csv)
        with self.page.expect_download() as download:
            find("#audit-json").click()
        report=json.loads(download.value.path().read_text())
        self.assertEqual(report["summary"]["rejected"],3)
        self.assertNotIn(TOKEN,str(report))
        find("#lock-btn").click()
        expect(find("#audit-events")).to_be_empty()
        expect(find("#audit-accounts")).to_be_empty()
        expect(find("#audit-panel")).to_be_hidden()

    def test_keyboard_policy_preview_save_and_investigation(self):
        self.unlock()
        find=self.page.locator
        summary=find("#audit-panel > summary")
        summary.focus()
        summary.press("Enter")
        expect(find("#audit-content")).to_be_visible()
        find("#audit-settings > summary").press("Enter")
        threshold=self.page.get_by_role("spinbutton", name="Rejected attempts")
        expect(threshold).to_have_value("3")
        threshold.fill("4")
        expect(find("#audit-example")).to_contain_text("Below threshold")
        threshold.fill("2")
        find("#audit-window").select_option("900")
        find("#audit-retention").select_option("100")
        expect(find("#audit-trim")).to_be_visible()
        find("#audit-trim").check()
        find("#audit-save").click()
        expect(find("#audit-result")).to_have_text("Settings saved.")
        expect(find("#audit-rule")).to_contain_text("2 or more")
        for _ in range(2):
            self.context.request.post(self.origin+"/console/api/login",
                data={"name":"operator.demo","password":"isolated test only"})
        expect(find("#audit-total")).to_have_text("1",timeout=15000)
        find("#audit-alerts button").click()
        find("#audit-cases > summary").press("Enter")
        find("#audit-open").click()
        expect(find("#audit-case-message")).to_have_text("Investigation saved.")
        expect(find("#audit-evidence")).to_contain_text("2 rejections")
        find("#audit-outcome").select_option("expected")
        find("#audit-resolve").click()
        expect(find("#audit-case-message")).to_have_text("Resolution recorded.")
        expect(find("#audit-history")).to_contain_text("expected")
        self.page.set_viewport_size({"width":390,"height":844})
        self.assertTrue(find("#audit-panel").evaluate("el=>el.scrollWidth<=el.clientWidth+1"))
        find("#audit-defaults").click()
        find("#audit-save").click()
        expect(find("#audit-rule")).to_contain_text("3 or more")
        find("#lock-btn").click()
        expect(find("#audit-history")).to_be_empty()
        expect(find("#audit-threshold")).to_have_value("")

    def test_operator_login_and_lock(self):
        self.unlock()
        find = self.page.locator
        find("#access-panel > summary").click()
        find("#operator-name").fill("viewer01")
        find("#operator-password").fill("Browser test only 123!")
        find("#operator-submit").click()
        expect(find("#operator-list")).to_contain_text("viewer01")
        find("#lock-btn").click()
        find("#login-name").fill("viewer01")
        find("#login-password").fill("Browser test only 123!")
        find("#login-btn").click()
        expect(find("#workspace")).to_be_visible()
        expect(find("#access-panel")).to_be_hidden()
        expect(find("#audit-panel")).to_be_hidden()
        expect(find("#pair")).to_be_hidden()
        find("#lock-btn").click()
        expect(find("#operator-list")).to_be_empty()

    def test_authenticator_setup_and_backup_login(self):
        self.unlock()
        find = self.page.locator
        password = "local browser test only"
        find("#access-panel > summary").click()
        find("#operator-name").fill("reader03")
        find("#operator-password").fill(password)
        find("#operator-submit").click()
        expect(find("#operator-list")).to_contain_text("reader03")
        find("#lock-btn").click()

        def login(code=""):
            find("#login-name").fill("reader03")
            find("#login-password").fill(password)
            find("#login-code").fill(code)
            find("#login-btn").click()

        login()
        find("#security-panel > summary").click()
        find("#factor-password").fill(password)
        find("#factor-action").click()
        expect(find("#factor-qr")).to_be_visible()
        self.assertTrue(find("#factor-qr").evaluate("""el => {
            const pixels=el.getContext('2d').getImageData(0,0,el.width,el.height).data;
            return el.width>150 && pixels[0]===255 && pixels.includes(0);
        }"""))
        self.page.set_viewport_size({"width":390,"height":844})
        self.assertTrue(find("#factor-panel").evaluate("el => el.scrollWidth <= el.clientWidth"))
        otp = pyotp.TOTP(find("#factor-secret").text_content())
        find("#factor-otp").fill(otp.now())
        find("#factor-enable").click()
        expect(find("#factor-codes code")).to_have_count(10)
        expect(find("#factor-secret")).to_be_empty()
        backups = find("#factor-codes code").all_text_contents()
        self.assertTrue(find("#factor-panel").evaluate("el => el.scrollWidth <= el.clientWidth"))
        find("#factor-done").click()
        expect(find("#factor-codes")).to_be_empty()
        find("#lock-btn").click()
        login()
        expect(find("#notice")).to_contain_text("authenticator or backup code")
        login(backups[0])
        find("#security-panel > summary").click()
        expect(find("#factor-state")).to_contain_text("9 backup codes left")
        expect(find("#login-code")).to_have_value("")
        find("#factor-password").fill(password)
        find("#factor-code").fill(backups[1])
        find("#factor-disable").click()
        expect(find("#factor-state")).to_have_text("Off")

    def test_account_recovery_session_termination_and_password_change(self):
        self.unlock()
        find = self.page.locator
        find("#access-panel > summary").click()
        find("#operator-name").fill("viewer02")
        find("#operator-password").fill("Original test password")
        find("#operator-submit").click()
        expect(find("#operator-list")).to_contain_text("viewer02")
        find("#recovery-user").select_option("viewer02")
        find("#recovery-issue").click()
        expect(find("#recovery-code")).to_be_visible()
        code = find("#recovery-code").input_value()
        self.assertEqual(len(code),64)
        find("#lock-btn").click()
        expect(find("#recovery-code")).to_have_value("")
        find("#reset-panel summary").click()
        find("#reset-name").fill("viewer02")
        find("#reset-code").fill(code)
        find("#reset-password").fill("Fresh test password")
        find("#reset-confirm").fill("Fresh test password")
        find("#reset-submit").click()
        expect(find("#notice")).to_contain_text("Password reset")
        expect(find("#reset-code")).to_have_value("")
        find("#login-password").fill("Fresh test password")
        find("#login-btn").click()
        expect(find("#security-panel")).to_be_visible()
        second = self.context.new_page()
        second.goto(self.origin+"/console/")
        second.locator("#login-name").fill("viewer02")
        second.locator("#login-password").fill("Fresh test password")
        second.locator("#keep-others").check()
        second.locator("#login-btn").click()
        expect(second.locator("#workspace")).to_be_visible()
        find("#security-panel > summary").click()
        expect(find("#security-sessions .login-session")).to_have_count(2)
        find("#security-sessions button").click()
        expect(second.locator("#workspace")).to_be_hidden(timeout=10000)
        expect(find("#security-sessions .login-session")).to_have_count(1)
        find("#history-panel summary").click()
        expect(find("#security-history")).to_contain_text("password reset")
        self.page.set_viewport_size({"width":390,"height":844})
        self.assertTrue(self.page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1"))
        find("#current-password").fill("Fresh test password")
        find("#next-password").fill("Rotated local password")
        find("#confirm-password").fill("Rotated local password")
        find("#change-submit").click()
        expect(find("#workspace")).to_be_hidden()
        expect(find("#security-sessions")).to_be_empty()
        expect(find("#next-password")).to_have_value("")
        find("#login-name").fill("viewer02")
        find("#login-password").fill("Rotated local password")
        find("#login-btn").click()
        expect(find("#workspace")).to_be_visible()

    def test_local_handoff_and_export(self):
        self.unlock()
        find = self.page.locator
        find("#pair").click()
        expect(find("#pair-box")).to_be_visible()
        code = find("#pair-code").input_value()
        with connect(self.origin.replace("http:", "ws:")+"/console/handoff",
                     origin="chrome-extension://"+"a"*32,proxy=None) as ws:
            ws.send(json.dumps({"code":code}))
            self.assertEqual(json.loads(ws.recv(timeout=3)),{"ready":True})
            ws.send(json.dumps({"authorized":True,"codes":["IM-003"]}))
            self.assertEqual(json.loads(ws.recv(timeout=3)),{"accepted":True})
        expect(find("#received")).to_have_text("1")
        expect(find("#pair-box")).to_be_hidden()
        find("#desk-alert").click()
        find("#label-urgent").click()
        expect(find("#assigned")).to_contain_text("urgent")
        expect(find("#assist-basis")).to_contain_text("priority over")
        expect(find(".incident-advice")).to_contain_text("POST over HTTPS")
        expect(find(".incident-advice")).to_contain_text("dummy data")
        find("#desk-search").fill("IM-003")
        find("#desk-priority").select_option("routine")
        expect(find("#incident-empty")).to_be_visible()
        expect(find("#advance")).to_be_disabled()
        find("#desk-priority").select_option("urgent")
        find("#desk-order").select_option("review")
        expect(find("#incident-list")).to_contain_text("Marked urgent")
        expect(find("#desk-matches")).to_have_text("1 of 1 shown")
        find("#review-matrix button.urgent").first.click()
        find("#matrix-results button").first.click()
        expect(find("#desk-search")).to_have_value("")
        find("#send-panel summary").click()
        find("#preview-message").click()
        expect(find("#message-text")).to_contain_text("Preview only")
        expect(find("#send-message")).to_be_hidden()
        find("#advance").click()
        expect(find("#advance")).to_have_text("Resolve")
        find("#advance").click()
        expect(find("#closed")).to_have_text("1 / 1")
        with self.page.expect_download() as download:
            find("#export-json").click()
        report = json.loads(download.value.path().read_text())
        self.assertEqual(report["incidents"][0]["status"],"resolved")
        self.assertNotIn(code, str(report))
        self.page.set_viewport_size({"width":390,"height":844})
        find("#period").select_option("30")
        self.assertTrue(self.page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1"))
        find("#desk-search").fill("password")
        find("#lock-btn").click()
        expect(find("#desk-search")).to_have_value("")
        expect(find("#incident-list")).to_be_empty()
        expect(find("#incident-evidence")).to_be_empty()
        expect(find("#assist-basis")).to_be_empty()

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
