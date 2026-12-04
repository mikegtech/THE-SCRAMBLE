import copy
import importlib.util
import os
from pathlib import Path
import unittest
from unittest.mock import patch

source = Path(__file__).resolve().parents[1] / "infra" / "identity" / "quick_scope_trigger.py"
spec = importlib.util.spec_from_file_location("quick_scope_trigger", source)
scope_trigger = importlib.util.module_from_spec(spec)
spec.loader.exec_module(scope_trigger)


class QuickScopeTriggerTest(unittest.TestCase):
    def test_only_approved_connector_operator_gets_read_scope(self):
        env = {"QUICK_CONNECTOR_CLIENT_ID": "connector", "QUICK_OPERATOR_SUBJECT": "operator"}
        event = {
            "callerContext": {"clientId": "connector"},
            "request": {"userAttributes": {"sub": "operator"}, "scopes": ["openid"]},
            "response": {},
        }
        with patch.dict(os.environ, env):
            actual = scope_trigger.handler(copy.deepcopy(event), None)
            names = actual["response"]["claimsAndScopeOverrideDetails"]["accessTokenGeneration"]["scopesToAdd"]
            self.assertEqual(names, ["scramble-workshop/read"])
            self.assertEqual(scope_trigger.handler(actual, None), actual)
            for change in (
                {"callerContext": {"clientId": "workspace"}},
                {"request": {"userAttributes": {"sub": "different-operator"}, "scopes": ["openid"]}},
                {"request": {"userAttributes": {"sub": "operator"}, "scopes": ["profile"]}},
                {"request": {"userAttributes": {"sub": "operator"}, "scopes": ["openid", "scramble-workshop/read"]}},
            ):
                unapproved = {**event, **change}
                self.assertEqual(scope_trigger.handler(copy.deepcopy(unapproved), None), unapproved)


if __name__ == "__main__":
    unittest.main()
