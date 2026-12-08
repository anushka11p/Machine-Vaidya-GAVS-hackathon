import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from backend.api import create_app
from test_product import TestClient

class ServerTests(unittest.TestCase):
    def setUp(self):
        self.folder=tempfile.TemporaryDirectory();self.client=TestClient(create_app(Path(self.folder.name)/'server.sqlite3',config_path=Path(self.folder.name)/'.env'),base_url='http://localhost',client=('127.0.0.1',1234));self.client.get('/api/workshop')
    def tearDown(self):self.client.close();self.folder.cleanup()
    def test_configuration_never_exposes_credentials(self):
        with patch.dict('os.environ',{'LYZR_API_KEY':'secret-test-value'}),patch('backend.connections.runtime_status',return_value={'ready':False}):response=self.client.get('/api/status')
        self.assertEqual(response.status_code,200);self.assertNotIn('secret-test-value',response.text);self.assertFalse(response.json()['cloudEnabled']);self.assertEqual(response.headers['Cache-Control'],'no-store')
    def test_cross_origin_requests_are_rejected(self):
        response=self.client.post('/api/incidents/x/advice',json={},headers={'Origin':'https://unrelated.example'});self.assertEqual(response.status_code,403)
    def test_bad_json_is_rejected(self):
        self.assertEqual(self.client.post('/api/incidents/x/advice',content=b'{').status_code,422)
    def test_private_files_and_traversal_are_not_served(self):
        for path in ['/server.py','/.env','/../package.json','/%2e%2e/.env']:self.assertEqual(self.client.get(path).status_code,404,path)
    def test_local_model_routes_require_pairing(self):
        remote=TestClient(create_app(Path(self.folder.name)/'other.sqlite3'),base_url='https://192.168.1.9:5443',client=('192.168.1.20',1234))
        for path in ['/api/incidents/x/advice','/api/connections/local/verify']:self.assertEqual(remote.post(path,json={}).status_code,401)
        self.assertEqual(remote.get('/api/status').status_code,401);remote.close()
