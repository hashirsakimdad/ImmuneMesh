"""No network delivery. Both transports are replaced with local test doubles."""
import os
import unittest
from unittest.mock import patch
from fastapi.testclient import TestClient
from mesh.notifications import Delivery
from mesh.server import make_app
from test_mesh import TOKEN, ADMIN

ENV = dict(IMMUNEMESH_NOTIFICATIONS="on",IMMUNEMESH_SLACK_WEBHOOK="https://hooks.slack.com/services/example/channel/synthetic",
           IMMUNEMESH_SMTP_FROM="mesh@example.invalid",IMMUNEMESH_SMTP_TO="ops@example.invalid",
           IMMUNEMESH_SMTP_HOST="mail.example.invalid",IMMUNEMESH_SMTP_USER="test",
           IMMUNEMESH_SMTP_PASSWORD="test")
API = "/console/api/notify"


class NotificationTest(unittest.TestCase):
    def setUp(self):
        self.now = 1800000000
        with patch.dict(os.environ, ENV):
            self.app = make_app(TOKEN,lambda:self.now)
        self.c = self.enterContext(TestClient(self.app,base_url="http://127.0.0.1"))
        case = self.app.state.mesh.incidents.receive({"authorized":True,"codes":["IM-003"]},self.now)
        self.request = dict(channel="slack",id=case,revision=1,version=0)

    def preview(self):
        response = self.c.post(API,json=self.request,headers=ADMIN)
        self.assertEqual(response.status_code,200)
        self.assertNotIn("IM-003", response.text)
        self.assertNotIn("hooks.slack", response.text)
        return self.request | {"confirmation": response.json()["confirmation"]}

    @patch.object(Delivery,"deliver")
    def test_no_auto_send_no_custom_payload_and_no_reuse(self, deliver):
        self.assertEqual(self.c.post(API,json=self.request).status_code,403)
        self.assertEqual(self.c.post(API,json=self.request|{"recipient":"x"},headers=ADMIN).status_code,409)
        req = self.preview()
        deliver.assert_not_called()
        self.assertEqual(self.c.post(API,json=req,headers=ADMIN).status_code,200)
        self.assertEqual(self.c.post(API,json=req,headers=ADMIN).status_code,409)
        self.assertEqual(self.c.post(API,json=self.preview(),headers=ADMIN).status_code,429)
        deliver.assert_called_once()
        self.assertNotIn("IM-003",deliver.call_args.args[1])

    @patch.object(Delivery,"deliver")
    def test_confirmations_expire_and_are_bound_to_case_and_channel(self,deliver):
        req = self.preview()
        self.now += 60
        self.assertEqual(self.c.post(API,json=req,headers=ADMIN).status_code,409)
        self.assertEqual(self.c.post(API,json=self.preview()|{"channel":"email"},headers=ADMIN).status_code,409)
        req = self.preview()
        self.app.state.mesh.incidents.update(dict(id=req["id"],revision=1,status="investigating"), self.now, "admin")
        self.assertEqual(self.c.post(API,json=req,headers=ADMIN).status_code,409)
        deliver.assert_not_called()

    @patch.object(Delivery,"deliver",side_effect=OSError("PRIVATE"))
    def test_failure_is_generic(self,deliver):
        response=self.c.post(API,json=self.preview(),headers=ADMIN)
        self.assertEqual(response.status_code,502)
        self.assertNotIn("PRIVATE",response.text)

    def test_channels_are_opt_in_and_destinations_are_fixed(self):
        self.assertFalse(Delivery(ENV|{"IMMUNEMESH_NOTIFICATIONS":"off"}).configured("slack"))
        for hook in ["https://hooks.slack.com.example.invalid/services/a/b/c",
                     "http://hooks.slack.com/services/a/b/c", ENV["IMMUNEMESH_SLACK_WEBHOOK"]+"?x=1"]:
            self.assertFalse(Delivery(ENV|{"IMMUNEMESH_SLACK_WEBHOOK":hook}).configured("slack"))
        self.assertFalse(Delivery(ENV|{"IMMUNEMESH_SMTP_TO":"a@b.com\nBcc: other"}).configured("email"))

    def test_mocked_transport_contracts(self):
        delivery=Delivery(ENV)
        with patch("mesh.notifications.httpx.Client") as client:
            transport=client.return_value.__enter__.return_value
            reply=transport.stream.return_value.__enter__.return_value
            reply.status_code=200
            delivery.deliver("slack","test message")
            self.assertFalse(client.call_args.kwargs["follow_redirects"])
            self.assertEqual(transport.stream.call_args.kwargs["json"],{"text":"test message"})
            reply.status_code=302
            with self.assertRaises(ValueError):
                delivery.deliver("slack","test message")
        with patch("mesh.notifications.smtplib.SMTP_SSL") as smtp:
            delivery.deliver("email","test message")
            self.assertEqual(smtp.call_args.args[1],465)
            self.assertTrue(smtp.call_args.kwargs["context"].check_hostname)
            sent=smtp.return_value.__enter__.return_value.send_message.call_args.args[0]
            self.assertEqual(sent["To"], ENV["IMMUNEMESH_SMTP_TO"])
            self.assertEqual(sent.get_content().strip(),"test message")
