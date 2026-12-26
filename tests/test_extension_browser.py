"""Load the shipped local edition in a disposable full Chromium profile.

This exercises the real extension page, origin, CSP, WebSocket and operator UI.
The source is a detached, synthetic document. Invoking activeTab from the
browser toolbar remains a separate human acceptance check.
"""
import hashlib
import json
import os
from pathlib import Path
import secrets
import subprocess
import sys
import tempfile
import time
import unittest
from urllib.request import urlopen
import zipfile

from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[1]
ZIP = ROOT / 'artifacts' / 'ImmuneMesh-Stage-8-Extension.zip'
ORIGIN = 'http://127.0.0.1:8767'


def unpacked_id(folder):
    # The Chromium unpacked extension ID is derived from the absolute path.
    path = str(folder.resolve())
    if sys.platform == 'win32':
        path = path[:1].upper() + path[1:]
    encoded = path.encode('utf-16-le' if sys.platform == 'win32' else 'utf-8')
    digest = hashlib.sha256(encoded).hexdigest()[:32]
    return ''.join(chr(ord('a') + int(c, 16)) for c in digest)


class ExtensionAcceptance(unittest.TestCase):
    def test_popup_to_desk(self):
        with tempfile.TemporaryDirectory() as directory, sync_playwright() as pw:
            temp = Path(directory)
            ext = temp / 'local-edition'
            with zipfile.ZipFile(ZIP) as archive:
                archive.extractall(ext)
            token = secrets.token_hex(32)
            env = os.environ | {'IMMUNEMESH_DB':str(temp/'test.sqlite3'),
                                'IMMUNEMESH_PORT':'8767','IMMUNEMESH_ADMIN_TOKEN':token}
            with subprocess.Popen([sys.executable,'-m','mesh.server'],env=env,cwd=ROOT,
                                  stdout=subprocess.PIPE,text=True) as server:
                try:
                    # Never connect to a real registry if the port is already in use.
                    self.assertEqual(server.stdout.readline().strip(),'MESH_PORT=8767',
                                     'Stop the local console before running this test.')
                    for _ in range(60):
                        try:
                            with urlopen(ORIGIN+'/v1/info',timeout=.5) as res:
                                if res.status==200:
                                    break
                        except OSError:
                            time.sleep(.05)
                    else:
                        self.fail('Temporary console failed to start')
                    options = {'channel':'chromium'}
                    if os.environ.get('IMMUNEMESH_TEST_CHROMIUM'):
                        options = {'executable_path':os.environ['IMMUNEMESH_TEST_CHROMIUM']}
                    context = pw.chromium.launch_persistent_context(
                        str(temp/'profile'),headless=True,**options,
                        args=[f'--disable-extensions-except={ext}',f'--load-extension={ext}'])
                    try:
                        self.exercise(context,token,unpacked_id(ext))
                    finally:
                        context.close()
                finally:
                    if server.poll() is None:
                        server.terminate()
                        try:
                            server.wait(8)
                        except subprocess.TimeoutExpired:
                            server.kill()

    def exercise(self,context,token,extension_id):
        failures = []
        console = context.new_page()
        popup = context.new_page()
        for page in (console,popup):
            page.on('pageerror',lambda err:failures.append(str(err)))
        console.goto(ORIGIN+'/console/')
        console.locator('#token').fill(token)
        console.locator('#unlock-btn').click()
        expect(console.locator('#workspace')).to_be_visible()
        console.locator('#pair').click()
        expect(console.locator('#pair-box')).to_be_visible()
        code = console.locator('#pair-code').input_value()
        self.assertEqual(len(code),32)
        popup.goto(f'chrome-extension://{extension_id}/popup.html')
        expect(popup.locator('#inspect')).to_be_disabled()
        # Only the test document is observed. No host permissions or background
        # worker are added to the ZIP for this check.
        await_fixture = """async () => {
          const load = file => import(chrome.runtime.getURL(file));
          const {observeDocument}=await load('observe.js');
          const {runAgent}=await load('agent.js');
          const {buildAudit}=await load('audit-report.js');
          const {attachHandoff}=await load('handoff.js');
          const doc=document.implementation.createHTMLDocument('Fixture');
          const form=doc.createElement('form');
          form.method='get';
          const field=doc.createElement('input');
          field.type='password';
          form.append(field);doc.body.append(form);
          const pageUrl='https://fixture.invalid/?local=PRIVATE';
          const result=await runAgent({userInitiated:true,pageUrl,observe:()=>observeDocument(doc,pageUrl)});
          attachHandoff(document.querySelector('#report'),buildAudit(result.report));
          return result.status;
        }"""
        self.assertEqual(popup.evaluate(await_fixture),'complete')
        popup.get_by_text('Send to local incident desk').click()
        expect(popup.locator('#report')).to_contain_text('IM-003')
        field=popup.get_by_label('Single-use pairing code')
        send=popup.get_by_role('button',name='Authorize and send once')
        field.fill('invalid')
        send.click()
        expect(popup.locator('#report')).to_contain_text('32-character code')
        expect(console.locator('#received')).to_have_text('0')
        field.fill(code)
        send.click()
        expect(popup.locator('#report')).to_contain_text('Incident accepted')
        expect(send).to_be_disabled()
        expect(field).to_have_value('')
        expect(console.locator('#received')).to_have_text('1',timeout=12000)
        expect(console.locator('#incident-evidence')).to_contain_text('IM-003')
        expect(console.locator('#metric-registered')).to_have_text('0')
        console.locator('#advance').click()
        expect(console.locator('#advance')).to_have_text('Resolve')
        console.locator('#advance').click()
        expect(console.locator('#closed')).to_have_text('1 / 1')
        with console.expect_download() as download:
            console.locator('#export-json').click()
        raw=download.value.path().read_text()
        self.assertEqual(json.loads(raw)['incidents'][0]['codes'],['IM-003'])
        for private in (token,code,'PRIVATE','fixture.invalid'):
            self.assertNotIn(private,raw)
        console.locator('#lock-btn').click()
        expect(console.locator('#incident-list')).to_be_empty()
        self.assertEqual(failures,[])
