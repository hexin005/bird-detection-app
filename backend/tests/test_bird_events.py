import json
import os
import tempfile
import unittest
from pathlib import Path

from backend.bird_events import ZoneReplay, validate_zone
from backend.config import Settings
from backend.store import Store
from backend.video_pipeline import VideoPipeline

ZONE = (.4, .4, .9, .9)


def bird(x=.6, y=.6, species='八哥', confidence=.9):
    return dict(species=species, confidence=confidence, box=[x-.01,y-.01,x+.01,y+.01])


def feed(replay, times, birds):
    promoted = []
    for t in times:
        promoted.extend(replay.update(dict(frame=int(t*30), time_s=t, birds=birds, consecutive=2,
                                           confidence=.35, cooldown=20)))
    return promoted


class ReplayTests(unittest.TestCase):
    def test_flyby_does_not_swallow_later_priority(self):
        replay = ZoneReplay(ZONE)
        feed(replay, [0,.5], [bird(.1,.1)])
        feed(replay, [1,1.5], [])
        actions = feed(replay, [i/2 for i in range(4,15)], [bird()])
        self.assertEqual([v['time_s'] for v in replay.baseline], [.5])
        self.assertEqual([e['level'] for e in replay.events], ['record', 'priority'])
        self.assertEqual([(i,e['time_s'],e['frame']) for i,e in actions], [(0,5,150)])

    def test_missing_frame_not_counted(self):
        replay = ZoneReplay(ZONE)
        feed(replay,[0,.5,1], [bird()])
        feed(replay,[1.5], [])
        self.assertFalse(feed(replay,[2,2.5,3,3.5], [bird()]))
        self.assertEqual(len(feed(replay,[4], [bird()])),1)
        self.assertEqual(len(replay.events),1)

    def test_simultaneous_detections_and_uncertain_species(self):
        replay = ZoneReplay(ZONE)
        for i in range(9):
            birds = [bird(.52),bird(.7, species='珠颈斑鸠'),bird(.405),bird(.8, confidence=.5)]
            feed(replay,[i/2], birds if i%2 else list(reversed(birds)))
        self.assertEqual(len(replay.area_alerts),4)
        self.assertCountEqual([e['level'] for e in replay.events], ['priority','review','review','review'])
        self.assertTrue(any('边界' in e['reason'] for e in replay.events))

    def test_label_jitter_and_different_sampling_rates(self):
        for rate in (2,4):
            replay = ZoneReplay(ZONE)
            for n in range(4*rate):
                feed(replay,[n/rate],[bird(species='八哥' if n%2 else '树麻雀')])
            self.assertEqual(len(replay.events),1)
            self.assertEqual(replay.events[0]['level'],'review')
            self.assertEqual(replay.area_alerts[0]['time_s'],3)

    def test_invalid_coordinates(self):
        for zone in [(1,0,0,1),(0,0,float('nan'),1),(0,0,.001,1)]:
            with self.assertRaises(ValueError):
                validate_zone(zone)


@unittest.skipUnless(os.getenv('BIRD_ZONE_INTEGRATION')=='1','requires local YOLO and FFmpeg')
class ZonePipelineTests(unittest.TestCase):
    def test_model_video_archive_matches_replay(self):
        root = Path(__file__).resolve().parents[2]
        with tempfile.TemporaryDirectory() as tmp:
            settings = Settings(Path(tmp), root/'assets/best.pt', root/'assets/demo-bird.mp4',
                                'tester','test-password','test-secret')
            store = Store(settings)
            monitor = VideoPipeline(settings,store)
            zone = (0.,0.,1.,1.)
            try:
                store.create_rule(1,'自动响应','alarm_any','both',3,1)
                monitor.start(user_id=1,fruit_zone=zone)
                monitor.thread.join(240)
                state = monitor.snapshot()
                self.assertEqual(state['status'],'ended',state['message'])
                task_id = state['task_id']
                job = monitor.library.job_dir(task_id)
                report = monitor.library.detail(task_id)['zone_report']
                replay = ZoneReplay(zone)
                with (job/'detections.jsonl').open(encoding='utf-8') as stream:
                    for line in stream:
                        replay.update(json.loads(line))
                self.assertEqual(report,json.loads(json.dumps(replay.report())))
                self.assertTrue(report['events'])
                self.assertTrue((job/'result.mp4').is_file())
                priorities = [e for e in report['events'] if e['level']=='priority']
                alarms = store.rows('SELECT * FROM alarms ORDER BY frame_id')
                self.assertCountEqual([(a['frame_id'],a['species']) for a in alarms],
                                      [(e['frame'],e['species']) for e in priorities])
                self.assertTrue(all((Path(tmp)/'captures'/a['snapshot']).is_file() for a in alarms))
                self.assertEqual(store.rows('SELECT id FROM commands'),[])
                print('Zone replay: baseline=%d area=%d priority=%d events=%d' %
                      (len(report['baseline']),len(report['area_alerts']),len(priorities),len(report['events'])))
            finally:
                monitor.close()
                store.close()
