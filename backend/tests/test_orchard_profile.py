import tempfile
import unittest
from pathlib import Path

from fastapi.testclient import TestClient

from backend import assistant as assistant_mod
from backend.config import Settings
from backend.main import create_app
from backend.orchard_knowledge import classify_climate_zone, infer_growth_stage, format_orchard_context_block


class OrchardProfileTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.settings = Settings(
            Path(self.tmp.name),
            Path('missing.pt'),
            Path('missing.mp4'),
            'tester',
            'test-password',
            'test-secret',
            worker_enabled=False,
        )

    def tearDown(self):
        self.tmp.cleanup()

    def test_climate_zone_and_phenology_inference(self):
        self.assertEqual(classify_climate_zone(23.1, '广州市'), 'south')
        self.assertEqual(classify_climate_zone(32.06, '南京市'), 'yangtze')
        self.assertEqual(classify_climate_zone(37.46, '烟台市'), 'north')
        self.assertEqual(classify_climate_zone(45.8, '哈尔滨'), 'cold')

        # 葡萄：长江 8 月成熟、12 月休眠；柑橘：12 月跨年成熟采收期
        self.assertEqual(infer_growth_stage('grape', 'yangtze', month=8), 'harvest')
        self.assertEqual(infer_growth_stage('grape', 'yangtze', month=12), 'dormant')
        self.assertEqual(infer_growth_stage('citrus', 'yangtze', month=12), 'harvest')
        # 烟台大樱桃 5 月成熟采收
        self.assertEqual(infer_growth_stage('cherry', 'north', month=5), 'harvest')

    def test_orchard_profile_http_isolation_and_assistant_context(self):
        app = create_app(self.settings)
        with TestClient(app) as client:
            t1 = client.post('/api/login', json={'username': 'tester', 'password': 'test-password'}).json()['token']
            h1 = {'Authorization': 'Bearer ' + t1}

            # 初始未配置返回默认档案
            init = client.get('/api/me/orchard', headers=h1)
            self.assertEqual(init.status_code, 200)
            self.assertFalse(init.json()['configured'])

            # 普通注册账号也可以独立配置自己的果园档案
            u2 = app.state.store.create_user('orchard2@example.com', 'pass123456')
            t2 = client.post('/api/login', json={'username': 'orchard2@example.com', 'password': 'pass123456'}).json()['token']
            h2 = {'Authorization': 'Bearer ' + t2}

            put1 = client.put('/api/me/orchard', json={
                'fruit': 'cherry', 'stage_mode': 'manual', 'stage': 'harvest',
                'location_name': '烟台市', 'latitude': 37.4638, 'longitude': 121.4479,
            }, headers=h1)
            self.assertEqual(put1.status_code, 200)
            self.assertEqual(put1.json()['fruit'], 'cherry')
            self.assertEqual(put1.json()['stage'], 'harvest')
            self.assertTrue(put1.json()['configured'])

            put2 = client.put('/api/me/orchard', json={
                'fruit': 'citrus', 'stage_mode': 'auto', 'stage': 'harvest',
                'location_name': '广州市', 'latitude': 23.1291, 'longitude': 113.2644,
            }, headers=h2)
            self.assertEqual(put2.status_code, 200)
            self.assertEqual(put2.json()['fruit'], 'citrus')

            # 账号之间严格隔离
            self.assertEqual(client.get('/api/me/orchard', headers=h1).json()['fruit'], 'cherry')
            self.assertEqual(client.get('/api/me/orchard', headers=h2).json()['fruit'], 'citrus')

            # AI 检索自动注入本园果园档案与实时气象（全局问题不注入）
            blocks, _ = assistant_mod.retrieve('今天怎么防鸟？', app.state.store, user_id=1, weather_context='烟台市 · 晴 26°C · 湿度 50%')
            orch_block = next((b for b in blocks if b.startswith('【本园果园档案与实时气象】')), '')
            self.assertIn('大樱桃', orch_block)
            self.assertIn('成熟采收期', orch_block)
            self.assertIn('烟台市', orch_block)
            self.assertIn('晴 26°C', orch_block)

            blocks_u2, _ = assistant_mod.retrieve('今天怎么防鸟？', app.state.store, user_id=u2['id'])
            orch_u2 = next((b for b in blocks_u2 if b.startswith('【本园果园档案与实时气象】')), '')
            self.assertIn('柑橘', orch_u2)
            self.assertIn('华南亚热带果区', orch_u2)

            # 全局常识问答不被果园档案干扰
            blocks_global, refs_global = assistant_mod.retrieve('世界上大约有多少种鸟', app.state.store, user_id=1)
            self.assertEqual(blocks_global, [])
            self.assertEqual(refs_global, [])

            # 格式化块安全兜底
            formatted = format_orchard_context_block(put1.json(), '烟台市 · 大风 35km/h')
            self.assertIn('不编造农药配方', formatted)


if __name__ == '__main__':
    unittest.main()
