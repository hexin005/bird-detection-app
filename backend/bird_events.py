"""Replay sampled YOLO boxes using video seconds and normalized image coordinates."""
import argparse
import json
import math
from collections import Counter
from pathlib import Path

from .detector import AlarmGate
from .knowledge import KNOWLEDGE_SPECIES

PRIORITY_SPECIES = {item['name'] for item in KNOWLEDGE_SPECIES if item['level'] == 'high'}
DWELL_SECONDS = 3.0
MAX_GAP = 1.5


def validate_zone(zone):
    if len(zone) != 4 or not all(math.isfinite(v) and 0 <= v <= 1 for v in zone):
        raise ValueError('挂果区须为画面内的矩形')
    left, top, right, bottom = zone
    if right - left < .02 or bottom - top < .02:
        raise ValueError('挂果区太小，请重新选择两个对角')
    return tuple(zone)


def sample_row(frame, time_s, detections, width, height, config):
    birds = []
    for detection in detections:
        x1, y1, x2, y2 = detection['bbox']
        birds.append(dict(species=detection['species'], confidence=detection['confidence'],
                          box=[x1 / width, y1 / height, x2 / width, y2 / height]))
    return dict(frame=frame, time_s=time_s, birds=birds, consecutive=config['consecutive'],
                confidence=config['confidence'], cooldown=config['cooldown'])


class ZoneReplay:
    def __init__(self, zone):
        self.zone = validate_zone(zone)
        self.gate = AlarmGate()
        self.signature = None
        self.last_seen = {}
        self.baseline = []
        self.area_alerts = []
        self.events = []
        self.active = {}

    def _baseline(self, sample):
        signature = (sample['confidence'], sample['consecutive'])
        if signature != self.signature:
            self.gate = AlarmGate()
            self.signature = signature
        now = sample['time_s']
        for species in self.gate.update(sample['birds'], sample['consecutive']):
            previous = self.last_seen.get(species)
            if previous is None or now - previous >= sample['cooldown']:
                self.baseline.append(dict(species=species, time_s=now))
            self.last_seen[species] = now

    def update(self, sample):
        self._baseline(sample)
        now = sample['time_s']
        birds = sample['birds']
        centers = [((b['box'][0] + b['box'][2]) / 2, (b['box'][1] + b['box'][3]) / 2) for b in birds]
        self.active = {key: track for key, track in self.active.items() if now - track['last'] <= MAX_GAP}
        # Match each previous track and current observation at most once, nearest first.
        pairs = sorted((math.dist(center, track['center']), key, i)
                       for key, track in self.active.items() for i, center in enumerate(centers))
        assigned, used = {}, set()
        for distance, key, i in pairs:
            if distance > .08:
                break
            if i not in assigned and key not in used:
                assigned[i] = key
                used.add(key)
        promoted = []
        observed = set()
        left, top, right, bottom = self.zone
        for i, bird in enumerate(birds):
            center = centers[i]
            x, y = center
            inside = left <= x <= right and top <= y <= bottom
            if i not in assigned:
                key = len(self.events) + 1
                event = dict(id=key, start=now, end=now, species=bird['species'], level='record',
                             time_s=now, reason='尚未达到区内停留条件', dwell=0)
                self.events.append(event)
                self.active[key] = dict(event=event, votes=Counter(), last=now, center=center,
                                        inside=False, observed=False, dwell=0.0, area=False)
            else:
                key = assigned[i]
            track = self.active[key]
            observed.add(key)
            if not inside:
                track['dwell'] = 0.0
            elif track['inside'] and track['observed']:
                track['dwell'] += now - track['last']
            track.update(center=center, inside=inside, observed=True, last=now)
            track['votes'][bird['species']] += 1
            species, votes = track['votes'].most_common(1)[0]
            event = track['event']
            event['end'] = now
            if event['level'] == 'record':
                event.update(species=species, dwell=round(track['dwell'], 2))
            if track['dwell'] + 1e-7 < DWELL_SECONDS:
                continue
            if not track['area']:
                self.area_alerts.append(dict(id=key, species=species, time_s=now))
                track['area'] = True
            stable = (species == bird['species'] and votes / sum(track['votes'].values()) >= .75
                      and bird['confidence'] >= .65)
            if event['level'] == 'priority':
                continue
            near_edge = min(x-left, right-x, y-top, bottom-y) < .015
            priority = stable and species in PRIORITY_SPECIES and not near_edge
            if priority or event['level'] == 'record':
                reason = '重点关注鸟种，持续出现在挂果区' if priority else (
                    '靠近挂果区边界，请复核' if near_edge else
                    '鸟种或置信度不稳定，请复核' if not stable else '区内持续出现，需人工判断')
                event.update(species=species, time_s=now, dwell=round(track['dwell'], 2),
                             frame=sample['frame'], box=bird['box'], level='priority' if priority else 'review',
                             reason=reason)
                if priority:
                    promoted.append((i, event))
        for k, track in self.active.items():
            if k not in observed:
                track['observed'] = False
        return promoted

    def report(self):
        return dict(version=1, zone=self.zone, dwell_threshold=DWELL_SECONDS,
                    baseline=self.baseline, area_alerts=self.area_alerts, events=self.events)


def main():
    parser = argparse.ArgumentParser(description='用同一份采样框重放原规则、区域规则及完整策略')
    parser.add_argument('samples', type=Path)
    parser.add_argument('--zone', nargs=4, type=float, required=True, metavar=('LEFT','TOP','RIGHT','BOTTOM'))
    args = parser.parse_args()
    replay = ZoneReplay(args.zone)
    with args.samples.open(encoding='utf-8') as stream:
        for line in stream:
            replay.update(json.loads(line))
    print(json.dumps(replay.report(), ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
