import tempfile
import time
import unittest
from pathlib import Path

from fastapi.testclient import TestClient

from backend.config import Settings
from backend.main import create_app
from backend.store import Conflict, Store


class FeedbackAndComparisonTests(unittest.TestCase):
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
        self.store = Store(self.settings)

    def tearDown(self):
        self.store.close()
        self.tmp.cleanup()

    def test_false_positive_feedback_and_threshold_advice(self):
        now = time.time()
        a1 = self.store.alarm('T1', '树麻雀', 2, 0.62, 's1.jpg', 1.0, 10, 1, now - 30, user_id=1)[0]
        a2 = self.store.alarm('T1', '树麻雀', 1, 0.68, 's2.jpg', 5.0, 20, 1, now - 20, user_id=1)[0]
        a3 = self.store.alarm('T1', '树麻雀', 3, 0.91, 's3.jpg', 9.0, 30, 1, now - 10, user_id=1)[0]
        a4 = self.store.alarm('T1', '珠颈斑鸠', 1, 0.55, 's4.jpg', 12.0, 40, 1, now - 5, user_id=1)[0]

        res1 = self.store.mark_feedback(a1, 'wrong_species', '背景树叶误判', user_id=1, ignore_alarm=True)
        res2 = self.store.mark_feedback(a2, 'wrong_species', '', user_id=1, ignore_alarm=True)
        res4 = self.store.mark_feedback(a4, 'outside_zone', '', user_id=1, ignore_alarm=False)
        self.assertTrue(res1['ignored'])
        self.assertTrue(res2['ignored'])
        self.assertFalse(res4['ignored'])

        snap = self.store.snapshot(user_id=1)
        by_id = {a['id']: a for a in snap['alarms']}
        self.assertEqual(by_id[a1]['status'], 'ignored')
        self.assertEqual(by_id[a1]['feedback_reason'], 'wrong_species')
        self.assertEqual(by_id[a3]['status'], 'new')
        self.assertIsNone(by_id[a3]['feedback_reason'])
        self.assertEqual(by_id[a4]['status'], 'new')
        self.assertEqual(by_id[a4]['feedback_reason'], 'outside_zone')

        stats = self.store.stats(7, user_id=1)
        fb = stats['feedback']
        self.assertEqual(fb['total'], 3)
        self.assertEqual(fb['reasons']['wrong_species'], 2)
        self.assertEqual(fb['reasons']['outside_zone'], 1)
        sp_map = {row['species']: row for row in fb['species_advice']}
        sparrow = sp_map['树麻雀']
        self.assertEqual(sparrow['alarms'], 3)
        self.assertEqual(sparrow['false_positives'], 2)
        self.assertAlmostEqual(sparrow['fp_rate'], 0.67, places=2)
        self.assertEqual(sparrow['suggested_threshold'], 0.70)
        self.assertEqual(sparrow['action_kind'], 'threshold')
        self.assertIn('0.70', sparrow['advice'])
        dove = sp_map['珠颈斑鸠']
        self.assertEqual(dove['action_kind'], 'roi')
        self.assertIsNone(dove['suggested_threshold'])
        self.assertIn('圈选挂果区', dove['advice'])
        self.assertIn('不建议调高置信度', dove['advice'])

        with self.assertRaises(Conflict):
            self.store.mark_feedback(a1, 'blurry', '', user_id=999)

    def test_repel_before_after_comparison_honest_windows(self):
        now = time.time()
        with self.store.tx() as db:
            db.execute("INSERT INTO tasks(id,status,at,ended_at,message,duration,result_ready,user_id) VALUES ('T_CLEAR','ended',?,?,'ok',40.0,1,1)", (now - 60, now - 50))
            db.execute("INSERT INTO tasks(id,status,at,ended_at,message,duration,result_ready,user_id) VALUES ('T_STAY','ended',?,?,'ok',30.0,1,1)", (now - 40, now - 30))
            db.execute("INSERT INTO tasks(id,status,at,ended_at,message,duration,result_ready,user_id) VALUES ('T_TAIL','ended',?,?,'ok',10.0,1,1)", (now - 20, now - 10))
            # T_CLEAR: 2.0s alarm (count=3), 5s repel -> window (7.0, 37.0] has 0 samples -> cleared
            db.execute("INSERT INTO samples(task_id,species,video_time,count,confidence,frame_id,user_id) VALUES ('T_CLEAR','八哥',2.0,3,0.9,10,1)")
            # T_STAY: 2.0s alarm (count=2), 3s repel -> window (5.0, 35.0] has 1 bird remaining at 12.0s
            db.execute("INSERT INTO samples(task_id,species,video_time,count,confidence,frame_id,user_id) VALUES ('T_STAY','珠颈斑鸠',2.0,2,0.88,10,1)")
            db.execute("INSERT INTO samples(task_id,species,video_time,count,confidence,frame_id,user_id) VALUES ('T_STAY','珠颈斑鸠',12.0,1,0.82,60,1)")

        a_clear = self.store.alarm('T_CLEAR', '八哥', 3, 0.9, 'c1.jpg', 2.0, 10, 1, now - 55, user_id=1)[0]
        c1 = self.store.start_command('req-cmp-clear-001', a_clear, 5, 1, 'both')
        self.store.tick(now - 54)
        self.store.tick(now - 48)

        a_stay = self.store.alarm('T_STAY', '珠颈斑鸠', 2, 0.88, 'c2.jpg', 2.0, 10, 1, now - 35, user_id=1)[0]
        c2 = self.store.start_command('req-cmp-stay-002', a_stay, 3, 1, 'acoustic')
        self.store.tick(now - 34)
        self.store.tick(now - 30)

        a_tail = self.store.alarm('T_TAIL', '树麻雀', 1, 0.85, 'c3.jpg', 8.5, 42, 1, now - 15, user_id=1)[0]
        c3 = self.store.start_command('req-cmp-tail-003', a_tail, 3, 1, 'both')
        self.store.tick(now - 14)
        self.store.tick(now - 10)

        cmp_data = self.store.stats(7, user_id=1)['repel_comparison']
        self.assertEqual(cmp_data['total'], 3)
        self.assertEqual(cmp_data['observable_count'], 2)
        self.assertEqual(cmp_data['cleared_count'], 1)
        self.assertAlmostEqual(cmp_data['clear_rate'], 0.5, places=2)
        self.assertAlmostEqual(cmp_data['avg_before'], 2.5, places=1)
        self.assertAlmostEqual(cmp_data['avg_after'], 0.5, places=1)

        by_cmd = {item['command_id']: item for item in cmp_data['items']}
        self.assertTrue(by_cmd[c1['id']]['observable'])
        self.assertEqual(by_cmd[c1['id']]['before_count'], 3)
        self.assertEqual(by_cmd[c1['id']]['after_count'], 0)
        self.assertTrue(by_cmd[c1['id']]['cleared'])
        self.assertEqual(by_cmd[c1['id']]['window_seconds'], 30.0)

        self.assertTrue(by_cmd[c2['id']]['observable'])
        self.assertEqual(by_cmd[c2['id']]['before_count'], 2)
        self.assertEqual(by_cmd[c2['id']]['after_count'], 1)
        self.assertFalse(by_cmd[c2['id']]['cleared'])
        self.assertEqual(by_cmd[c2['id']]['delta'], -1)

        self.assertFalse(by_cmd[c3['id']]['observable'])
        self.assertIsNone(by_cmd[c3['id']]['after_count'])

    def test_feedback_http_endpoint(self):
        app = create_app(self.settings)
        with TestClient(app) as client:
            token = client.post('/api/login', json={'username': 'tester', 'password': 'test-password'}).json()['token']
            headers = {'Authorization': 'Bearer ' + token}
            aid = app.state.store.alarm('T_HTTP', '白喉红臀鹎', 2, 0.72, 'h.jpg', 1.0, 5, 1, time.time(), user_id=1)[0]
            r = client.post(f'/api/alarms/{aid}/feedback', json={'reason': 'blurry', 'note': '反光'}, headers=headers)
            self.assertEqual(r.status_code, 200)
            self.assertEqual(r.json()['reason'], 'blurry')
            self.assertTrue(r.json()['ignored'])
            detail = client.get(f'/api/detail/alarms/{aid}', headers=headers).json()
            self.assertEqual(detail['feedback_reason'], 'blurry')
            stats = client.get('/api/stats?range=7d', headers=headers).json()
            self.assertEqual(stats['feedback']['total'], 1)
            self.assertEqual(stats['feedback']['species_advice'][0]['species'], '白喉红臀鹎')
            suggested = stats['feedback']['species_advice'][0]['suggested_threshold']
            self.assertIsNotNone(suggested)
            # 模拟前端「一键应用建议阈值」闭环（走 /api/me/threshold，管理员与普通账号通用）
            upd = client.put('/api/me/threshold', json={'confidence': suggested}, headers=headers)
            self.assertEqual(upd.status_code, 200)
            self.assertAlmostEqual(upd.json()['confidence'], suggested, places=2)
            stats_after = client.get('/api/stats?range=7d', headers=headers).json()
            self.assertAlmostEqual(stats_after['feedback']['current_threshold'], suggested, places=2)

            # 管理员仍可通过 /api/settings 改回全局阈值且立刻生效
            cur_cfg = client.get('/api/state', headers=headers).json()['settings']
            upd_admin = client.put('/api/settings', json={**cur_cfg, 'confidence': 0.40}, headers=headers)
            self.assertEqual(upd_admin.status_code, 200)
            self.assertAlmostEqual(client.get('/api/state', headers=headers).json()['settings']['confidence'], 0.40, places=2)
            self.assertTrue(client.get('/api/me', headers=headers).json()['is_device_admin'])

            # 普通注册账号（非设备管理员）：PUT /api/settings 仍被 403 拦截，但 PUT /api/me/threshold 可独立校准本人阈值且不影响管理员
            normal_user = app.state.store.create_user('farmer@example.com', 'farmer-pass-123')
            normal_token = client.post('/api/login', json={'username': 'farmer@example.com', 'password': 'farmer-pass-123'}).json()['token']
            normal_headers = {'Authorization': 'Bearer ' + normal_token}
            self.assertFalse(client.get('/api/me', headers=normal_headers).json()['is_device_admin'])
            self.assertFalse(client.get('/api/state', headers=normal_headers).json()['is_device_admin'])
            self.assertEqual(
                client.put('/api/settings', json={'scenario': 'normal', 'confidence': 0.65, 'consecutive': 2, 'cooldown': 20}, headers=normal_headers).status_code,
                403,
            )
            aid_u = app.state.store.alarm('T_USER', '树麻雀', 1, 0.58, 'u1.jpg', 1.0, 4, 1, time.time(), user_id=normal_user['id'])[0]
            self.assertEqual(client.post(f'/api/alarms/{aid_u}/feedback', json={'reason': 'non_bird', 'note': '落叶'}, headers=normal_headers).status_code, 200)
            u_stats = client.get('/api/stats?range=7d', headers=normal_headers).json()
            u_suggested = u_stats['feedback']['species_advice'][0]['suggested_threshold']
            self.assertEqual(u_suggested, 0.65)
            u_upd = client.put('/api/me/threshold', json={'confidence': u_suggested}, headers=normal_headers)
            self.assertEqual(u_upd.status_code, 200)
            self.assertAlmostEqual(client.get('/api/state', headers=normal_headers).json()['settings']['confidence'], 0.65, places=2)
            u_stats_after = client.get('/api/stats?range=7d', headers=normal_headers).json()
            self.assertAlmostEqual(u_stats_after['feedback']['current_threshold'], 0.65, places=2)
            # 应用建议阈值后应自动收敛，不再继续建议上调到 0.70
            self.assertIsNone(u_stats_after['feedback']['species_advice'][0]['suggested_threshold'])
            self.assertIn('暂无需继续上调', u_stats_after['feedback']['species_advice'][0]['advice'])
            # 管理员自身阈值不受普通账号个人阈值影响
            self.assertAlmostEqual(client.get('/api/state', headers=headers).json()['settings']['confidence'], 0.40, places=2)

            # 已处理的历史告警也支持补记误报（保持 handled 状态，不误改为 ignored），且 outside_zone 引导圈选挂果区而非上调阈值
            aid2 = app.state.store.alarm('T_HTTP', '东方喜鹊', 1, 0.93, 'h2.jpg', 0.5, 2, 1, time.time(), user_id=1)[0]
            app.state.store.start_command('req-fb-handled-1', aid2, 3, 1, 'both')
            app.state.store.tick(time.time() + 1)
            app.state.store.tick(time.time() + 10)
            r2 = client.post(
                f'/api/alarms/{aid2}/feedback',
                json={'reason': 'outside_zone', 'note': '鸟不在目标区域', 'ignore_alarm': True},
                headers=headers,
            )
            self.assertEqual(r2.status_code, 200)
            self.assertFalse(r2.json()['ignored'])
            detail2 = client.get(f'/api/detail/alarms/{aid2}', headers=headers).json()
            self.assertEqual(detail2['status'], 'handled')
            self.assertEqual(detail2['feedback_reason'], 'outside_zone')
            listed = client.get('/api/alarm-list?species=东方喜鹊', headers=headers).json()['items']
            self.assertEqual(listed[0]['feedback_reason'], 'outside_zone')
            admin_advice = {x['species']: x for x in client.get('/api/stats?range=7d', headers=headers).json()['feedback']['species_advice']}
            self.assertEqual(admin_advice['东方喜鹊']['action_kind'], 'roi')
            self.assertIsNone(admin_advice['东方喜鹊']['suggested_threshold'])


if __name__ == '__main__':
    unittest.main()
