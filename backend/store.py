import json
import math
import re
import secrets
import unicodedata
import sqlite3
import threading
import time
from contextlib import contextmanager
from datetime import date, timedelta

from .knowledge import KNOWLEDGE_FIELDS, KNOWLEDGE_SPECIES
from .security import digest, hash_password, verify_password


class Conflict(Exception):
    pass


def normalize_email(email):
    """邮箱入库统一:去除首尾空白并转小写。"""
    return email.strip().lower()


def display_username(email):
    """注册用户名生成:邮箱前缀清洗为 [a-z0-9_],冲突时追加 _2/_3…。"""
    base = re.sub(r'[^a-z0-9_]', '', normalize_email(email).split('@')[0])[:32] or 'user'
    return base


class Store:
    FEEDBACK_REASONS = {
        'wrong_species': '认错鸟种',
        'outside_zone': '画面边缘/非目标区',
        'blurry': '画质模糊/阴影误判',
        'non_bird': '非鸟类目标',
    }

    def __init__(self, settings):
        self.lock = threading.RLock()
        settings.data_dir.mkdir(parents=True, exist_ok=True)
        self.db = sqlite3.connect(settings.data_dir / 'orchard.sqlite3', check_same_thread=False)
        self.db.row_factory = sqlite3.Row
        self.db.executescript('''
          PRAGMA journal_mode=WAL;
          PRAGMA foreign_keys=ON;
          CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY, username TEXT UNIQUE, password TEXT);
          CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, user_id INTEGER, expires REAL);
          CREATE TABLE IF NOT EXISTS settings (id INTEGER PRIMARY KEY, value TEXT);
          CREATE TABLE IF NOT EXISTS alarms (
            id TEXT PRIMARY KEY, task_id TEXT, site TEXT, species TEXT, count INTEGER,
            confidence REAL, at REAL, last_seen REAL, hits INTEGER, status TEXT,
            snapshot TEXT, video_time REAL, frame_id INTEGER, bbox TEXT, user_id INTEGER);
          CREATE TABLE IF NOT EXISTS commands (
            id TEXT PRIMARY KEY, request_id TEXT UNIQUE, alarm_id TEXT REFERENCES alarms(id),
            user_id INTEGER, duration INTEGER, scenario TEXT, status TEXT,
            at REAL, started_at REAL, ended_at REAL, message TEXT, mode TEXT, automatic INTEGER DEFAULT 0);
          CREATE UNIQUE INDEX IF NOT EXISTS one_active_command ON commands((1))
            WHERE status IN ('pending','running');
          CREATE TABLE IF NOT EXISTS events (
            id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT, ref_id TEXT, at REAL, message TEXT, user_id INTEGER);
          CREATE TABLE IF NOT EXISTS tasks (id TEXT PRIMARY KEY, status TEXT, at REAL, ended_at REAL, message TEXT, user_id INTEGER);
          CREATE TABLE IF NOT EXISTS videos (id TEXT PRIMARY KEY, name TEXT, path TEXT, duration REAL, fps REAL, at REAL, user_id INTEGER);
          CREATE TABLE IF NOT EXISTS samples (task_id TEXT, species TEXT, video_time REAL, count INTEGER, confidence REAL, frame_id INTEGER, user_id INTEGER);
          CREATE INDEX IF NOT EXISTS sample_lookup ON samples(task_id,species,video_time);
        ''')
        if 'sha256' not in {r[1] for r in self.db.execute('PRAGMA table_info(videos)')}:
            self.db.execute('ALTER TABLE videos ADD COLUMN sha256 TEXT')
        self.db.execute('CREATE INDEX IF NOT EXISTS video_sha256 ON videos(sha256)')
        columns = {r[1] for r in self.db.execute('PRAGMA table_info(tasks)')}
        for name, kind in [('video_id','TEXT'),('duration','REAL DEFAULT 0'),('progress','REAL DEFAULT 0'),('result_ready','INTEGER DEFAULT 0'),('fruit_zone','TEXT')]:
            if name not in columns:
                self.db.execute(f'ALTER TABLE tasks ADD COLUMN {name} {kind}')
        if 'last_video_time' not in {r[1] for r in self.db.execute('PRAGMA table_info(alarms)')}:
            self.db.execute('ALTER TABLE alarms ADD COLUMN last_video_time REAL')
        if 'user_id' not in {r[1] for r in self.db.execute('PRAGMA table_info(alarms)')}:
            self.db.execute('ALTER TABLE alarms ADD COLUMN user_id INTEGER')
        if 'bbox' not in {r[1] for r in self.db.execute('PRAGMA table_info(alarms)')}:
            self.db.execute('ALTER TABLE alarms ADD COLUMN bbox TEXT')
        if 'mode' not in {r[1] for r in self.db.execute('PRAGMA table_info(commands)')}:
            self.db.execute("ALTER TABLE commands ADD COLUMN mode TEXT DEFAULT 'both'")
        if 'automatic' not in {r[1] for r in self.db.execute('PRAGMA table_info(commands)')}:
            self.db.execute('ALTER TABLE commands ADD COLUMN automatic INTEGER DEFAULT 0')
        # 账号体系扩展:users 加列(旧库走 ALTER,种子账号 email/display_name 保持为空)
        user_columns = {r[1] for r in self.db.execute('PRAGMA table_info(users)')}
        for name, kind in [('email', 'TEXT'), ('display_name', 'TEXT'), ('avatar_path', 'TEXT'),
                           ('is_device_admin', 'INTEGER NOT NULL DEFAULT 0')]:
            if name not in user_columns:
                self.db.execute(f'ALTER TABLE users ADD COLUMN {name} {kind}')
        # 数据隔离:业务表补 user_id 列(旧库走 ALTER;存量归属见迁移脚本)
        for name in ('tasks', 'videos', 'samples', 'events'):
            if 'user_id' not in {r[1] for r in self.db.execute(f'PRAGMA table_info({name})')}:
                self.db.execute(f'ALTER TABLE {name} ADD COLUMN user_id INTEGER')
        self.db.execute('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email ON users(email)')
        self.db.execute('''CREATE TABLE IF NOT EXISTS user_preferences (
          user_id INTEGER PRIMARY KEY REFERENCES users(id),
          theme TEXT NOT NULL DEFAULT 'b1bit',
          confidence REAL)''')
        if 'confidence' not in {r[1] for r in self.db.execute('PRAGMA table_info(user_preferences)')}:
            self.db.execute('ALTER TABLE user_preferences ADD COLUMN confidence REAL')
        # 自动哨兵:响应规则(每用户多条) + 定时巡逻(每用户一条)
        self.db.execute('''CREATE TABLE IF NOT EXISTS automation_rules (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER NOT NULL REFERENCES users(id),
          name TEXT NOT NULL,
          trigger TEXT NOT NULL,
          mode TEXT NOT NULL,
          duration INTEGER NOT NULL,
          cooldown_minutes INTEGER NOT NULL DEFAULT 10,
          enabled INTEGER NOT NULL DEFAULT 1,
          last_fired_at REAL,
          created_at REAL NOT NULL)''')
        self.db.execute('''CREATE TABLE IF NOT EXISTS patrol_schedules (
          user_id INTEGER PRIMARY KEY REFERENCES users(id),
          enabled INTEGER NOT NULL DEFAULT 0,
          start_minute INTEGER NOT NULL DEFAULT 360,
          end_minute INTEGER NOT NULL DEFAULT 1140,
          interval_minutes INTEGER NOT NULL DEFAULT 120,
          mode TEXT NOT NULL DEFAULT 'acoustic',
          duration INTEGER NOT NULL DEFAULT 3,
          last_fired_at REAL)''')
        # 鸟类知识库:种子见 backend/knowledge.py,name 与 detector.NAMES 中文名一致
        self.db.execute('''CREATE TABLE IF NOT EXISTS species_knowledge (
          name TEXT PRIMARY KEY, en TEXT, scientific_name TEXT, family TEXT,
          domestic_protection TEXT, iucn_status TEXT, level TEXT,
          desc TEXT, harm TEXT, traits TEXT, voice TEXT, diet TEXT, ecology TEXT,
          hours TEXT, advice TEXT, sort INTEGER NOT NULL DEFAULT 0)''')
        # 误报反馈闭环:人工标记告警误报原因,驱动按物种阈值建议
        self.db.execute('''CREATE TABLE IF NOT EXISTS alarm_feedback (
          alarm_id TEXT PRIMARY KEY REFERENCES alarms(id),
          user_id INTEGER,
          reason TEXT NOT NULL,
          note TEXT,
          created_at REAL NOT NULL)''')
        # 本园档案:按账号持久化主栽果树、物候期与地区坐标,驱动因地制宜护果与农事建议
        self.db.execute('''CREATE TABLE IF NOT EXISTS orchard_profiles (
          user_id INTEGER PRIMARY KEY REFERENCES users(id),
          fruit TEXT NOT NULL DEFAULT 'grape',
          stage_mode TEXT NOT NULL DEFAULT 'auto',
          stage TEXT NOT NULL DEFAULT 'harvest',
          location_name TEXT,
          latitude REAL,
          longitude REAL,
          updated_at REAL NOT NULL)''')
        self.db.commit()
        with self.tx() as db:
            if not db.execute('SELECT 1 FROM users').fetchone():
                # 显式列名:users 已迁移扩展列,按位置插入会失配
                db.execute('INSERT INTO users (id, username, password) VALUES (1, ?, ?)',
                           (settings.username, hash_password(settings.password)))
            # 设备管理员:首个种子账号固定持有;已存在管理员时不覆盖
            db.execute('UPDATE users SET is_device_admin=1 WHERE id=1 AND NOT EXISTS (SELECT 1 FROM users WHERE is_device_admin=1)')
            defaults = {'scenario': 'normal', 'confidence': settings.confidence,
                        'consecutive': settings.consecutive, 'cooldown': settings.cooldown}
            db.execute('INSERT OR IGNORE INTO settings VALUES (1,?)', (json.dumps(defaults),))
            # 知识库 UPSERT:代码即权威版本,旧库升级自动补种,代码修订后下次启动自动对齐
            for item in KNOWLEDGE_SPECIES:
                values = [item[field] for field in KNOWLEDGE_FIELDS]
                updates = ','.join(f'{field}=excluded.{field}' for field in KNOWLEDGE_FIELDS if field != 'name')
                db.execute(f'''INSERT INTO species_knowledge ({','.join(KNOWLEDGE_FIELDS)})
                               VALUES ({','.join('?' * len(KNOWLEDGE_FIELDS))})
                               ON CONFLICT(name) DO UPDATE SET {updates}''', values)
        self.recover()

    @contextmanager
    def tx(self):
        with self.lock:
            try:
                self.db.execute('BEGIN IMMEDIATE')
                yield self.db
                self.db.commit()
            except Exception:
                self.db.rollback()
                raise

    def rows(self, sql, args=()):
        with self.lock:
            return [dict(r) for r in self.db.execute(sql, args).fetchall()]

    def event(self, db, kind, ref_id, message, user_id=None):
        db.execute('INSERT INTO events(kind,ref_id,at,message,user_id) VALUES (?,?,?,?,?)',
                   (kind, ref_id, time.time(), message, user_id))

    def recover(self):
        with self.tx() as db:
            for c in db.execute("SELECT * FROM commands WHERE status IN ('pending','running')").fetchall():
                self._finish(db, c, 'unknown', '服务中断，执行结果未知；不会自动重放')
            db.execute("UPDATE tasks SET status='interrupted',ended_at=?,message='服务重启，需手动重新开始' WHERE status IN ('starting','running','stopping')", (time.time(),))

    def login(self, identifier, password):
        """identifier 支持用户名或邮箱(邮箱统一小写匹配)。"""
        ident = identifier.strip()
        email = normalize_email(ident) if '@' in ident else '\x00not-an-email'
        users = self.rows('SELECT * FROM users WHERE username=? COLLATE NOCASE OR email=?', (ident, email))
        if not users or not verify_password(password, users[0]['password']):
            return None
        token = secrets.token_urlsafe(32)
        with self.tx() as db:
            db.execute('DELETE FROM sessions WHERE expires < ?', (time.time(),))
            db.execute('INSERT INTO sessions VALUES (?,?,?)', (digest(token), users[0]['id'], time.time() + 86400))
        return token

    def session(self, session_id):
        rows = self.rows('SELECT user_id FROM sessions WHERE id=? AND expires>?', (session_id, time.time()))
        return rows[0]['user_id'] if rows else None

    def logout(self, session_id):
        with self.tx() as db:
            db.execute('DELETE FROM sessions WHERE id=?', (session_id,))

    # ---- 账号体系:注册 / 资料 / 主题 / 密码 ----

    def create_user(self, email, password):
        """注册新账号;邮箱唯一由唯一索引+前置检查双重保证,用户名自动派生。"""
        email = normalize_email(email)
        with self.tx() as db:
            if db.execute('SELECT 1 FROM users WHERE email=?', (email,)).fetchone():
                raise Conflict('该邮箱已注册，请直接登录')
            username = 'user_' + secrets.token_hex(5)
            while db.execute('SELECT 1 FROM users WHERE username=?', (username,)).fetchone():
                username = 'user_' + secrets.token_hex(5)
            db.execute('INSERT INTO users (username, password, email, display_name) VALUES (?,?,?,?)',
                       (username, hash_password(password), email, '果园用户'))
            user_id = db.execute('SELECT id FROM users WHERE username=?', (username,)).fetchone()[0]
            # 新账号默认主题 C(信号台);用户选定主题后按账号持久化,登录恢复走 /me
            db.execute('INSERT INTO user_preferences (user_id, theme) VALUES (?,?)', (user_id, 'signal'))
        return self.get_profile(user_id)

    def set_username(self, user_id, username):
        name = unicodedata.normalize('NFKC', username.strip())
        if not 2 <= len(name) <= 20 or not re.fullmatch(r'[A-Za-z0-9_\u4e00-\u9fff]+', name):
            raise ValueError('用户名须为 2–20 个汉字、字母、数字或下划线')
        with self.tx() as db:
            others = db.execute('SELECT username FROM users WHERE id<>?', (user_id,)).fetchall()
            if any(unicodedata.normalize('NFKC', row[0]).casefold() == name.casefold() for row in others):
                raise Conflict('当前名称重复')
            db.execute('UPDATE users SET username=? WHERE id=?', (name, user_id))
        return name

    def get_profile(self, user_id):
        rows = self.rows('''SELECT u.id, u.username, u.email, u.display_name, u.avatar_path,
                            u.is_device_admin,
                            COALESCE(p.theme, 'b1bit') AS theme,
                            p.confidence AS user_confidence
                            FROM users u LEFT JOIN user_preferences p ON p.user_id = u.id WHERE u.id=?''', (user_id,))
        return rows[0] if rows else None

    def is_device_admin(self, user_id):
        if user_id is None:
            return True
        rows = self.rows('SELECT is_device_admin FROM users WHERE id=?', (user_id,))
        return bool(rows and rows[0]['is_device_admin'])

    def update_profile(self, user_id, display_name=None, avatar_path=None):
        changes, values = [], []
        if display_name is not None:
            changes.append('display_name=?'); values.append(display_name)
        if avatar_path is not None:
            changes.append('avatar_path=?'); values.append(avatar_path)
        if not changes:
            return
        with self.tx() as db:
            db.execute(f'UPDATE users SET {", ".join(changes)} WHERE id=?', (*values, user_id))

    def set_user_theme(self, user_id, theme):
        with self.tx() as db:
            db.execute('''INSERT INTO user_preferences (user_id, theme) VALUES (?,?)
                          ON CONFLICT(user_id) DO UPDATE SET theme=excluded.theme''', (user_id, theme))

    def get_orchard_profile(self, user_id):
        rows = self.rows('SELECT * FROM orchard_profiles WHERE user_id=?', (user_id,))
        if rows:
            row = rows[0]
            return {
                'fruit': row['fruit'],
                'stage_mode': row['stage_mode'],
                'stage': row['stage'],
                'location_name': row['location_name'],
                'latitude': row['latitude'],
                'longitude': row['longitude'],
                'configured': True,
                'updated_at': row['updated_at'],
            }
        return {
            'fruit': 'grape',
            'stage_mode': 'auto',
            'stage': 'harvest',
            'location_name': None,
            'latitude': None,
            'longitude': None,
            'configured': False,
            'updated_at': None,
        }

    def set_orchard_profile(self, user_id, fruit, stage_mode='auto', stage='harvest',
                            location_name=None, latitude=None, longitude=None):
        now = time.time()
        loc = (location_name or '').strip()[:60] or None
        lat = round(float(latitude), 4) if latitude is not None else None
        lon = round(float(longitude), 4) if longitude is not None else None
        with self.tx() as db:
            db.execute('''INSERT INTO orchard_profiles
                          (user_id, fruit, stage_mode, stage, location_name, latitude, longitude, updated_at)
                          VALUES (?,?,?,?,?,?,?,?)
                          ON CONFLICT(user_id) DO UPDATE SET
                            fruit=excluded.fruit,
                            stage_mode=excluded.stage_mode,
                            stage=excluded.stage,
                            location_name=COALESCE(excluded.location_name, orchard_profiles.location_name),
                            latitude=COALESCE(excluded.latitude, orchard_profiles.latitude),
                            longitude=COALESCE(excluded.longitude, orchard_profiles.longitude),
                            updated_at=excluded.updated_at''',
                       (user_id, fruit, stage_mode, stage, loc, lat, lon, now))
        return self.get_orchard_profile(user_id)

    def set_password(self, user_id, hashed):
        """改密/重置密码:同一事务内吊销该用户全部会话,旧 token/媒体票据/WS 即刻失效。"""
        with self.tx() as db:
            db.execute('UPDATE users SET password=? WHERE id=?', (hashed, user_id))
            db.execute('DELETE FROM sessions WHERE user_id=?', (user_id,))

    def config(self, user_id=None):
        cfg = json.loads(self.rows('SELECT value FROM settings WHERE id=1')[0]['value'])
        if user_id is not None:
            pref = self.rows('SELECT confidence FROM user_preferences WHERE user_id=?', (user_id,))
            if pref and pref[0]['confidence'] is not None:
                cfg['confidence'] = round(float(pref[0]['confidence']), 2)
        return cfg

    def set_user_confidence(self, user_id, confidence):
        """按账号保存个人识别置信度阈值(0.10-0.95),使非管理员注册账号也能独立校准检测灵敏度。"""
        val = round(float(confidence), 2)
        if not 0.1 <= val <= 0.95:
            raise ValueError('置信度阈值必须在 0.10 到 0.95 之间')
        with self.tx() as db:
            db.execute('''INSERT INTO user_preferences (user_id, theme, confidence) VALUES (?,?,?)
                          ON CONFLICT(user_id) DO UPDATE SET confidence=excluded.confidence''', (user_id, 'signal', val))
            admin = db.execute('SELECT is_device_admin FROM users WHERE id=?', (user_id,)).fetchone()
            busy = db.execute("SELECT 1 FROM commands WHERE status IN ('pending','running')").fetchone()
            if admin and admin[0] and not busy:
                cfg = json.loads(db.execute('SELECT value FROM settings WHERE id=1').fetchone()[0])
                cfg['confidence'] = val
                db.execute('UPDATE settings SET value=? WHERE id=1', (json.dumps(cfg),))
        return self.config(user_id)

    def configure(self, changes, actor_user_id=None):
        with self.tx() as db:
            if db.execute("SELECT 1 FROM commands WHERE status IN ('pending','running')").fetchone():
                raise Conflict('执行期间不能切换演示参数')
            config = json.loads(db.execute('SELECT value FROM settings WHERE id=1').fetchone()[0])
            config.update(changes)
            db.execute('UPDATE settings SET value=? WHERE id=1', (json.dumps(config),))
            if actor_user_id is not None and 'confidence' in changes:
                db.execute('UPDATE user_preferences SET confidence=NULL WHERE user_id=?', (actor_user_id,))
        return config

    def alarm(self, task_id, species, count, confidence, snapshot, video_time, frame_id, cooldown, now=None, video_clock=False, bbox=None, user_id=None, manual_review=False):
        now = now if now is not None else time.time()
        with self.tx() as db:
            old = db.execute('SELECT * FROM alarms WHERE task_id=? AND species=? ORDER BY last_seen DESC LIMIT 1', (task_id, species)).fetchone()
            age = (video_time - (old['last_video_time'] if old['last_video_time'] is not None else old['video_time'])) if old and video_clock else (now - old['last_seen'] if old else cooldown)
            if old and 0 <= age < cooldown:
                # Preserve the original evidence/count; hits tracks repeated detections, not individual birds.
                db.execute('UPDATE alarms SET last_seen=?,last_video_time=?,hits=hits+1 WHERE id=?', (now, video_time, old['id']))
                return old['id'], False
            # 告警归属跟随任务 owner；测试可显式传 user_id（无任务记录时回退种子账号）
            if user_id is None:
                row = db.execute('SELECT user_id FROM tasks WHERE id=?', (task_id,)).fetchone()
                user_id = row['user_id'] if row and row['user_id'] is not None else 1
            aid = 'A' + secrets.token_hex(5)
            # bbox 记录的是"本条告警抓拍帧"里的检测框，保证 snapshot 图与框始终成对
            bbox_json = json.dumps(bbox) if bbox else None
            db.execute('INSERT INTO alarms(id,task_id,site,species,count,confidence,at,last_seen,hits,status,snapshot,video_time,frame_id,last_video_time,bbox,user_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
                       (aid, task_id, '东区 · CAM 01', species, count, confidence, now, now, 1, 'new', snapshot, video_time, frame_id, video_time, bbox_json, user_id))
            self.event(db, 'detection', aid, f'检测到{species}，画面中 {count} 只', user_id=user_id)
            rule = None if manual_review else self._match_rules(db, now, user_id)
            if rule:
                self._fire_automation(db, rule, aid, now, '自动响应')
            return aid, True

    def ignore(self, alarm_id, user_id=None):
        with self.tx() as db:
            rows = db.execute('SELECT * FROM alarms WHERE id=?', (alarm_id,)).fetchall()
            if rows and user_id is not None and rows[0]['user_id'] is not None and rows[0]['user_id'] != user_id:
                raise Conflict('告警不存在或无权操作')
            result = db.execute("UPDATE alarms SET status='ignored' WHERE id=? AND status='new'", (alarm_id,))
            if result.rowcount != 1:
                raise Conflict('告警已被处理或不存在，请刷新')
            self.event(db, 'ignored', alarm_id, '人工忽略本次告警', user_id=user_id or (rows[0]['user_id'] if rows else None))

    def mark_feedback(self, alarm_id, reason, note='', user_id=None, ignore_alarm=True):
        """人工标记告警误报原因(闭环反馈):写入 alarm_feedback,待处理告警可同步忽略。"""
        if reason not in self.FEEDBACK_REASONS:
            raise Conflict('不支持的误报原因')
        with self.tx() as db:
            row = db.execute('SELECT * FROM alarms WHERE id=?', (alarm_id,)).fetchone()
            if not row or (user_id is not None and row['user_id'] is not None and row['user_id'] != user_id):
                raise Conflict('告警不存在或无权操作')
            owner = user_id if user_id is not None else row['user_id']
            now = time.time()
            db.execute(
                '''INSERT INTO alarm_feedback(alarm_id, user_id, reason, note, created_at) VALUES (?,?,?,?,?)
                   ON CONFLICT(alarm_id) DO UPDATE SET reason=excluded.reason, note=excluded.note, created_at=excluded.created_at''',
                (alarm_id, owner, reason, (note or '')[:200], now),
            )
            did_ignore = False
            label = self.FEEDBACK_REASONS[reason]
            if ignore_alarm and row['status'] == 'new':
                db.execute("UPDATE alarms SET status='ignored' WHERE id=? AND status='new'", (alarm_id,))
                did_ignore = True
                self.event(db, 'ignored', alarm_id, f'人工标记误报（{label}）并忽略', user_id=owner)
            else:
                self.event(db, 'feedback', alarm_id, f'人工标记误报（{label}）', user_id=owner)
            return {'alarm_id': alarm_id, 'reason': reason, 'reason_label': label, 'note': (note or '')[:200], 'ignored': did_ignore}

    def start_command(self, request_id, alarm_id, duration, user_id, mode='both', automatic=False):
        if duration not in (3, 5, 8):
            raise Conflict('执行时长必须为 3、5 或 8 秒')
        if mode not in ('acoustic', 'infrared', 'both'):
            raise Conflict('驱离方式必须是 acoustic、infrared 或 both')
        with self.tx() as db:
            return self._insert_command(db, request_id, alarm_id, duration, user_id, mode, automatic)

    def _insert_command(self, db, request_id, alarm_id, duration, user_id, mode='both', automatic=False):
        """在调用方事务内落一条指令(去重/离线/互斥检查);人工与自动触发共用,保证同一套边界。"""
        old = db.execute('SELECT * FROM commands WHERE request_id=?', (request_id,)).fetchone()
        if old:
            if (old['alarm_id'], old['duration'], old['user_id'], old['mode'], bool(old['automatic'])) != (alarm_id, duration, user_id, mode, bool(automatic)):
                raise Conflict('重复请求的内容不一致')
            return dict(old)
        config = json.loads(db.execute('SELECT value FROM settings WHERE id=1').fetchone()[0])
        if config['scenario'] == 'offline':
            raise Conflict('模拟设备离线，未下发指令')
        if db.execute("SELECT 1 FROM commands WHERE status IN ('pending','running')").fetchone():
            raise Conflict('已有执行中的指令，请等待或停止')
        if alarm_id:
            a = db.execute('SELECT * FROM alarms WHERE id=?', (alarm_id,)).fetchone()
            if not a or a['status'] != 'new':
                raise Conflict('关联告警已被处理或不存在')
            db.execute("UPDATE alarms SET status='processing' WHERE id=?", (alarm_id,))
        cid = 'C' + secrets.token_hex(5)
        db.execute('INSERT INTO commands(id,request_id,alarm_id,user_id,duration,scenario,status,at,started_at,ended_at,message,mode,automatic) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',
                   (cid, request_id, alarm_id, user_id, duration, config['scenario'], 'pending', time.time(), None, None, '等待模拟设备接收', mode, int(bool(automatic))))
        source = '自动策略触发' if automatic else '人工确认'
        self.event(db, 'command', cid, f'{source}，指令已入队（模拟设备）', user_id=user_id)
        return dict(db.execute('SELECT * FROM commands WHERE id=?', (cid,)).fetchone())

    def _finish(self, db, command, status, message):
        db.execute('UPDATE commands SET status=?,ended_at=?,message=? WHERE id=?', (status, time.time(), message, command['id']))
        if command['alarm_id']:
            db.execute('UPDATE alarms SET status=? WHERE id=?', ('handled' if status == 'completed' else 'new', command['alarm_id']))
        self.event(db, status, command['id'], message, user_id=command['user_id'])

    def stop_command(self, cid, user_id=None):
        with self.tx() as db:
            c = db.execute('SELECT * FROM commands WHERE id=?', (cid,)).fetchone()
            if not c:
                raise Conflict('指令不存在')
            if user_id is not None and c['user_id'] is not None and c['user_id'] != user_id:
                raise Conflict('指令不存在或无权操作')
            if c['status'] in ('pending', 'running'):
                self._finish(db, c, 'cancelled', '模拟执行器已确认停止')
        return self.rows('SELECT * FROM commands WHERE id=?', (cid,))[0]

    def tick(self, now=None):
        now = now if now is not None else time.time()
        with self.tx() as db:
            for c in db.execute("SELECT * FROM commands WHERE status IN ('pending','running')").fetchall():
                if c['status'] == 'pending':
                    db.execute("UPDATE commands SET status='running',started_at=?,message='模拟设备已接收，正在执行' WHERE id=?", (now, c['id']))
                    self.event(db, 'running', c['id'], '模拟设备开始执行', user_id=c['user_id'])
                elif now - c['started_at'] >= c['duration']:
                    timeout = c['scenario'] == 'timeout'
                    self._finish(db, c, 'failed' if timeout else 'completed',
                                 '执行超时，未收到模拟完成回执' if timeout else '模拟完成回执已收到；不代表实际驱鸟效果')

    # ---- 自动哨兵:响应规则 + 定时巡逻 ----

    MODE_CN = {'acoustic': '声波', 'infrared': '红外', 'both': '双模'}
    RULE_FIELDS = ('name', 'trigger', 'mode', 'duration', 'cooldown_minutes', 'enabled')

    def rules(self, user_id):
        return self.rows('SELECT * FROM automation_rules WHERE user_id=? ORDER BY id', (user_id,))

    def create_rule(self, user_id, name, trigger, mode, duration, cooldown_minutes):
        if trigger not in ('alarm_any', 'alarm_burst'):
            raise Conflict('触发条件无效')
        if mode not in self.MODE_CN:
            raise Conflict('驱离方式无效')
        if duration not in (3, 5, 8):
            raise Conflict('执行时长必须为 3、5 或 8 秒')
        with self.tx() as db:
            cur = db.execute('INSERT INTO automation_rules(user_id,name,trigger,mode,duration,cooldown_minutes,enabled,last_fired_at,created_at) VALUES (?,?,?,?,?,?,1,NULL,?)',
                             (user_id, name, trigger, mode, duration, cooldown_minutes, time.time()))
            return dict(db.execute('SELECT * FROM automation_rules WHERE id=?', (cur.lastrowid,)).fetchone())

    def update_rule(self, user_id, rule_id, changes):
        sets = [k for k in self.RULE_FIELDS if k in changes]
        if sets:
            with self.tx() as db:
                cur = db.execute(f'UPDATE automation_rules SET {", ".join(k + "=?" for k in sets)} WHERE id=? AND user_id=?',
                                 (*[changes[k] for k in sets], rule_id, user_id))
                if cur.rowcount != 1:
                    raise Conflict('规则不存在或无权修改')
        rows = self.rows('SELECT * FROM automation_rules WHERE id=? AND user_id=?', (rule_id, user_id))
        if not rows:
            raise Conflict('规则不存在或无权修改')
        return rows[0]

    def delete_rule(self, user_id, rule_id):
        with self.tx() as db:
            cur = db.execute('DELETE FROM automation_rules WHERE id=? AND user_id=?', (rule_id, user_id))
            if cur.rowcount != 1:
                raise Conflict('规则不存在或无权删除')

    def patrol(self, user_id):
        rows = self.rows('SELECT * FROM patrol_schedules WHERE user_id=?', (user_id,))
        if rows:
            return rows[0]
        return {'user_id': user_id, 'enabled': 0, 'start_minute': 360, 'end_minute': 1140,
                'interval_minutes': 120, 'mode': 'acoustic', 'duration': 3, 'last_fired_at': None}

    def set_patrol(self, user_id, changes):
        merged = {k: v for k, v in self.patrol(user_id).items() if k != 'user_id'}
        merged.update(changes)
        if merged['start_minute'] >= merged['end_minute']:
            raise Conflict('巡逻时段无效，需开始早于结束')
        if merged['mode'] not in self.MODE_CN:
            raise Conflict('驱离方式无效')
        if merged['duration'] not in (3, 5, 8):
            raise Conflict('执行时长必须为 3、5 或 8 秒')
        with self.tx() as db:
            db.execute('''INSERT INTO patrol_schedules(user_id,enabled,start_minute,end_minute,interval_minutes,mode,duration,last_fired_at)
                          VALUES (?,?,?,?,?,?,?,?)
                          ON CONFLICT(user_id) DO UPDATE SET enabled=excluded.enabled,
                            start_minute=excluded.start_minute,end_minute=excluded.end_minute,
                            interval_minutes=excluded.interval_minutes,mode=excluded.mode,duration=excluded.duration''',
                       (user_id, int(bool(merged['enabled'])), merged['start_minute'], merged['end_minute'],
                        merged['interval_minutes'], merged['mode'], merged['duration'], merged['last_fired_at']))
        return self.patrol(user_id)

    def _match_rules(self, db, now, user_id=None):
        """挑选当前该触发的首条启用规则(按告警 owner 作用域);burst 需 10 分钟内 ≥3 报,冷却期内静默跳过。"""
        burst = None
        rules_sql = 'SELECT * FROM automation_rules WHERE enabled=1'
        args = ()
        if user_id is not None:
            rules_sql += ' AND user_id=?'
            args = (user_id,)
        for rule in db.execute(rules_sql + ' ORDER BY id', args).fetchall():
            if rule['trigger'] == 'alarm_burst':
                if burst is None:
                    burst_sql = 'SELECT COUNT(*) n FROM alarms WHERE at>=?'
                    burst_args = [now - 600]
                    if user_id is not None:
                        burst_sql += ' AND user_id=?'
                        burst_args.append(user_id)
                    burst = db.execute(burst_sql, tuple(burst_args)).fetchone()[0]
                if burst < 3:
                    continue
            if rule['last_fired_at'] is not None and now - rule['last_fired_at'] < rule['cooldown_minutes'] * 60:
                continue
            return rule
        return None

    def _fire_automation(self, db, rule, alarm_id, now, source):
        """在当前事务内触发规则;离线/互斥冲突记跳过事件,并同样占用冷却窗口防止事件刷屏。"""
        request_id = f'rule-{rule["id"]}-{alarm_id or int(now)}'
        try:
            c = self._insert_command(db, request_id, alarm_id, rule['duration'], rule['user_id'], rule['mode'], True)
        except Conflict as exc:
            db.execute('UPDATE automation_rules SET last_fired_at=? WHERE id=?', (now, rule['id']))
            self.event(db, 'automation', f'rule-{rule["id"]}', f'{source}未触发：规则「{rule["name"]}」，{exc}', user_id=rule['user_id'])
            return None
        db.execute('UPDATE automation_rules SET last_fired_at=? WHERE id=?', (now, rule['id']))
        self.event(db, 'automation', c['id'], f'{source}：规则「{rule["name"]}」→ {self.MODE_CN[rule["mode"]]} {rule["duration"]} 秒', user_id=rule['user_id'])
        return c

    def automation_tick(self, now=None):
        """worker 循环调用:巡逻窗口内按间隔自动触发;与响应规则共用单指令互斥边界。"""
        now = now if now is not None else time.time()
        if not self.rows('SELECT 1 FROM patrol_schedules WHERE enabled=1 LIMIT 1'):
            return
        local = time.localtime(now)
        cur = local.tm_hour * 60 + local.tm_min
        with self.tx() as db:
            for p in db.execute('SELECT * FROM patrol_schedules WHERE enabled=1').fetchall():
                if not (p['start_minute'] <= cur < p['end_minute']):
                    continue
                if p['last_fired_at'] is not None and now - p['last_fired_at'] < p['interval_minutes'] * 60:
                    continue
                request_id = f'patrol-{p["user_id"]}-{int(now)}'
                try:
                    c = self._insert_command(db, request_id, None, p['duration'], p['user_id'], p['mode'], True)
                    self.event(db, 'automation', c['id'], f'定时巡逻：{self.MODE_CN[p["mode"]]} {p["duration"]} 秒', user_id=p['user_id'])
                except Conflict as exc:
                    self.event(db, 'automation', f'patrol-{p["user_id"]}', f'定时巡逻未触发：{exc}', user_id=p['user_id'])
                db.execute('UPDATE patrol_schedules SET last_fired_at=? WHERE user_id=?', (now, p['user_id']))

    def task(self, task_id, status, message='', user_id=None):
        with self.tx() as db:
            db.execute('INSERT OR IGNORE INTO tasks(id,status,at,ended_at,message,user_id) VALUES (?,?,?,?,?,?)',
                       (task_id, status, time.time(), None, message, user_id))
            db.execute('UPDATE tasks SET status=?,message=?,ended_at=? WHERE id=?',
                       (status, message, None if status in ('starting', 'running', 'stopping') else time.time(), task_id))

    def snapshot(self, user_id=None):
        """按账号作用域的快照;user_id=None 时为全库视图(仅测试/内部使用)。"""
        with self.lock:
            w, args = ('WHERE user_id=?', (user_id,)) if user_id is not None else ('', ())
            wa = 'WHERE a.user_id=?' if user_id is not None else ''
            aw, aargs = ('AND user_id=?', (user_id,)) if user_id is not None else ('', ())
            alarms = self.rows(
                f'SELECT a.*, f.reason AS feedback_reason FROM alarms a LEFT JOIN alarm_feedback f ON f.alarm_id=a.id {wa} ORDER BY a.at DESC LIMIT 100',
                args,
            )
            commands = self.rows(f'SELECT * FROM commands {w} ORDER BY at DESC LIMIT 100', args)
            events = self.rows(f'SELECT * FROM events {w} ORDER BY id DESC LIMIT 100', args)
            counts = self.rows(f"SELECT COUNT(*) total,SUM(status='new') pending FROM alarms {w}", args)[0]
            counts['completed'] = self.rows(f"SELECT COUNT(*) n FROM commands WHERE status='completed' {aw}", aargs)[0]['n']
            counts['pending'] = counts['pending'] or 0
            return {'alarms': alarms, 'commands': commands, 'events': events, 'counts': counts,
                    'latest_detection': self.latest_detection(user_id), 'settings': self.config(user_id),
                    'is_device_admin': self.is_device_admin(user_id)}

    def latest_detection(self, user_id=None):
        """最近一次检测告警(任意状态):驱动 App 端"监测到鸟情"提醒,自动处理过的告警也能被看到。"""
        w, args = ('WHERE user_id=?', (user_id,)) if user_id is not None else ('', ())
        rows = self.rows(f'SELECT id,species,count,at FROM alarms {w} ORDER BY at DESC, rowid DESC LIMIT 1', args)
        return rows[0] if rows else None

    def latest_new_alarm_by_species(self, species, user_id=None):
        """该物种最新一条待处理告警 id(无则 None);AI 处置建议未绑定告警时的关联兜底。"""
        w, args = ('AND user_id=?', (user_id,)) if user_id is not None else ('', ())
        rows = self.rows(f"SELECT id FROM alarms WHERE species=? AND status='new' {w} ORDER BY at DESC, rowid DESC LIMIT 1",
                         (species,) + args)
        return rows[0]['id'] if rows else None

    def new_alarm_exists(self, alarm_id, user_id=None):
        """告警存在、归属当前账号且待处理(供 AI 建议绑定显式 alarm_id)。"""
        w, args = ('AND user_id=?', (user_id,)) if user_id is not None else ('', ())
        return bool(self.rows(f"SELECT 1 FROM alarms WHERE id=? AND status='new' {w}", (alarm_id,) + args))

    def stats(self, days, user_id=None):
        """果园数据分析聚合(口径见接口文档;user_id 给定时仅统计该账号数据):

        - 范围:服务器本地时区自然日,含今天,共 days 个日桶;
        - trend = 按天告警事件数(口径=检测告警,非逐帧识别次数),缺失日期补 0;
        - species = 按告警条数 TOP5,不累计鸟只数;
        - task_trend / bird_trend / bird_species = 已归档视频任务及每场各物种峰值之和;
        - hourly = 范围内所有天按小时聚合 24 桶;
        - breakdown = 范围内告警状态分布;
        - exec = 范围内指令统计,平均启动响应=started_at-at、平均完成耗时=ended_at-at
          (仅 status='completed'),无记录时为 null;双模占比分母=范围内已完成指令。
        """
        now = time.time()
        local = time.localtime(now)
        dates = [(date(local.tm_year, local.tm_mon, local.tm_mday) - timedelta(days=days - 1 - i)).isoformat() for i in range(days)]
        start_date = dates[0]
        start = time.mktime(time.strptime(start_date, '%Y-%m-%d'))
        date_index = {day: i for i, day in enumerate(dates)}
        aw, aargs = ('AND user_id=?', (user_id,)) if user_id is not None else ('', ())
        qargs = (start, user_id) if user_id is not None else (start,)
        tw = 'AND t.user_id=?' if user_id is not None else ''
        targs = (start, user_id) if user_id is not None else (start,)
        trend = [0] * days
        for row in self.rows(f"SELECT date(at, 'unixepoch', 'localtime') day, COUNT(*) n FROM alarms WHERE at>=? {aw} GROUP BY day", qargs):
            if row['day'] in date_index:
                trend[date_index[row['day']]] = row['n']
        species = self.rows(f'SELECT species, COUNT(*) count FROM alarms WHERE at>=? {aw} GROUP BY species ORDER BY count DESC, species LIMIT 5', qargs)
        task_trend = [0] * days
        bird_trend = [0] * days
        archived = f'''FROM tasks t JOIN videos v ON v.id=t.video_id
            WHERE t.result_ready=1 AND t.at>=? {tw}'''
        for row in self.rows(f"SELECT date(t.at, 'unixepoch', 'localtime') day, COUNT(*) n {archived} GROUP BY day", targs):
            if row['day'] in date_index:
                task_trend[date_index[row['day']]] = row['n']
        peaks = f'''FROM (SELECT s.task_id,s.species,MAX(s.count) peak FROM samples s
            JOIN tasks t ON t.id=s.task_id JOIN videos v ON v.id=t.video_id
            WHERE t.result_ready=1 AND t.at>=? {tw} GROUP BY s.task_id,s.species) p
            JOIN tasks t ON t.id=p.task_id'''
        for row in self.rows(f"SELECT date(t.at, 'unixepoch', 'localtime') day, SUM(p.peak) n {peaks} GROUP BY day", targs):
            if row['day'] in date_index:
                bird_trend[date_index[row['day']]] = row['n']
        bird_species = self.rows(f'SELECT p.species, SUM(p.peak) count {peaks} GROUP BY p.species ORDER BY count DESC,p.species LIMIT 5', targs)
        hourly = [0] * 24
        for row in self.rows(f"SELECT CAST(strftime('%H', at, 'unixepoch', 'localtime') AS INTEGER) h, COUNT(*) n FROM alarms WHERE at>=? {aw} GROUP BY h", qargs):
            if 0 <= row['h'] < 24:
                hourly[row['h']] = row['n']
        breakdown = {'new': 0, 'processing': 0, 'handled': 0, 'ignored': 0}
        for row in self.rows(f'SELECT status, COUNT(*) n FROM alarms WHERE at>=? {aw} GROUP BY status', qargs):
            if row['status'] in breakdown:
                breakdown[row['status']] = row['n']
        commands = self.rows(f'SELECT status, COUNT(*) n FROM commands WHERE at>=? {aw} GROUP BY status', qargs)
        counts = {r['status']: r['n'] for r in commands}
        total = sum(counts.values())
        completed = counts.get('completed', 0)
        failed = counts.get('failed', 0)
        def avg(sql, args=()):
            rows = self.rows(sql, args)
            return round(rows[0]['avg'], 2) if rows and rows[0]['avg'] is not None else None
        avg_start = avg(f'SELECT AVG(started_at-at) avg FROM commands WHERE at>=? AND started_at IS NOT NULL {aw}', qargs)
        avg_done = avg(f"SELECT AVG(ended_at-at) avg FROM commands WHERE at>=? AND status='completed' AND ended_at IS NOT NULL {aw}", qargs)
        dual = self.rows(f"SELECT COUNT(*) n FROM commands WHERE at>=? AND status='completed' AND mode='both' {aw}", qargs)[0]['n']
        return {'range_days': days, 'dates': dates, 'trend': trend, 'species': species, 'hourly': hourly,
                'task_trend': task_trend, 'bird_trend': bird_trend, 'bird_species': bird_species,
                'breakdown': breakdown,
                'exec': {'total': total, 'completed': completed, 'failed': failed,
                         'avg_start_seconds': avg_start, 'avg_done_seconds': avg_done,
                         'dual_share': round(dual / completed, 2) if completed else None},
                'repel_comparison': self._repel_comparison(start, user_id),
                'feedback': self._feedback_stats(start, user_id)}

    def _repel_comparison(self, start, user_id=None):
        """驱离前后画面鸟数对照(口径=同段录像驱离后至多 30 秒内的 YOLOv8 实际检测帧):
        仅客观反映后续录像窗口内的画面鸟数变化,不推论真实硬件物理驱离效果。"""
        cw = 'AND c.user_id=?' if user_id is not None else ''
        args = (start, user_id) if user_id is not None else (start,)
        rows = self.rows(f'''
            SELECT c.id AS command_id, c.alarm_id, c.mode, c.duration, c.at,
                   a.task_id, a.species, a.count AS before_count, a.video_time,
                   t.duration AS task_duration, v.duration AS video_duration
            FROM commands c
            JOIN alarms a ON a.id=c.alarm_id
            LEFT JOIN tasks t ON t.id=a.task_id
            LEFT JOIN videos v ON v.id=t.video_id
            WHERE c.status='completed' AND c.alarm_id IS NOT NULL AND c.at>=? {cw}
            ORDER BY c.at DESC LIMIT 8
        ''', args)
        items = []
        for r in rows:
            task_id = r['task_id']
            before_count = int(r['before_count'] or 0)
            after_start = float(r['video_time'] or 0.0) + float(r['duration'] or 0.0)
            after_end = after_start + 30.0
            dur = float(r['task_duration'] or r['video_duration'] or 0.0)
            if dur <= 0 and task_id:
                max_row = self.rows('SELECT MAX(video_time) AS mt FROM samples WHERE task_id=?', (task_id,))
                dur = float(max_row[0]['mt'] or 0.0) if max_row else 0.0
            window_s = round(max(0.0, min(30.0, dur - after_start)), 1) if dur > 0 else 0.0
            observable = bool(task_id and window_s >= 2.0)
            if observable:
                peak_rows = self.rows(
                    '''SELECT MAX(frame_total) AS peak FROM (
                         SELECT frame_id, SUM(count) AS frame_total
                         FROM samples WHERE task_id=? AND video_time>? AND video_time<=?
                         GROUP BY frame_id
                       )''',
                    (task_id, after_start, after_end),
                )
                after_count = int((peak_rows[0]['peak'] or 0) if peak_rows else 0)
                cleared = after_count == 0
                delta = after_count - before_count
            else:
                after_count, cleared, delta = None, None, None
            items.append({
                'command_id': r['command_id'], 'alarm_id': r['alarm_id'], 'task_id': task_id,
                'species': r['species'], 'mode': r['mode'] or 'both', 'duration': int(r['duration'] or 0),
                'at': r['at'], 'video_time': round(float(r['video_time'] or 0.0), 1),
                'window_seconds': window_s, 'before_count': before_count, 'after_count': after_count,
                'delta': delta, 'cleared': cleared, 'observable': observable,
            })
        obs = [x for x in items if x['observable']]
        obs_n = len(obs)
        cleared_n = sum(1 for x in obs if x['cleared'])
        return {
            'total': len(items),
            'observable_count': obs_n,
            'cleared_count': cleared_n,
            'clear_rate': round(cleared_n / obs_n, 2) if obs_n else None,
            'avg_before': round(sum(x['before_count'] for x in obs) / obs_n, 1) if obs_n else None,
            'avg_after': round(sum(x['after_count'] for x in obs) / obs_n, 1) if obs_n else None,
            'items': items,
        }

    def _feedback_stats(self, start, user_id=None):
        """误报反馈汇总与按物种阈值/挂果区建议(人机协同闭环)。

        规则：
        - 「不在挂果区」属于空间区域误报而非低置信度误报，不建议上调置信度阈值（避免漏检真鸟），改为引导圈选挂果区；
        - 视觉误报（认错鸟种 / 画质模糊 / 非鸟类目标）在误报率 ≥ 25% 或累计 ≥ 2 条时，
          按「视觉误报平均置信度 + 0.05」向上对齐至 0.05 档位（封顶 0.85），避免过度过滤。
        """
        cur_conf = round(float(self.config(user_id).get('confidence', 0.35)), 2)
        aw = 'AND a.user_id=?' if user_id is not None else ''
        args = (start, user_id) if user_id is not None else (start,)
        reason_counts = {k: 0 for k in self.FEEDBACK_REASONS}
        fp_rows = self.rows(f'''
            SELECT a.species, a.confidence, f.reason
            FROM alarm_feedback f
            JOIN alarms a ON a.id=f.alarm_id
            WHERE a.at>=? {aw}
        ''', args)
        by_species = {}
        for r in fp_rows:
            if r['reason'] in reason_counts:
                reason_counts[r['reason']] += 1
            bucket = by_species.setdefault(r['species'], {'confs': [], 'visual_confs': [], 'reasons': {}})
            conf = float(r['confidence'] or 0.0)
            bucket['confs'].append(conf)
            if r['reason'] != 'outside_zone':
                bucket['visual_confs'].append(conf)
            bucket['reasons'][r['reason']] = bucket['reasons'].get(r['reason'], 0) + 1
        totals_rows = self.rows(f'SELECT a.species, COUNT(*) AS n FROM alarms a WHERE a.at>=? {aw} GROUP BY a.species', args)
        totals = {r['species']: int(r['n']) for r in totals_rows}
        advice_list = []
        for sp, info in by_species.items():
            fp_n = len(info['confs'])
            total_n = max(fp_n, totals.get(sp, fp_n))
            fp_rate = round(fp_n / total_n, 2)
            avg_fp_conf = round(sum(info['confs']) / fp_n, 2)
            top_reason = max(info['reasons'].items(), key=lambda kv: (kv[1], kv[0]))[0]
            top_label = self.FEEDBACK_REASONS.get(top_reason, top_reason)
            pct = int(round(fp_rate * 100))
            suggested = None
            action_kind = 'review'
            if top_reason == 'outside_zone':
                action_kind = 'roi'
                tip = f'误报率 {pct}%（{fp_n}/{total_n}），主因「{top_label}」· 属画面边缘误报，不建议调高置信度（易漏检真鸟），建议微调摄像头机位与监控角度'
            else:
                vconfs = info['visual_confs'] or info['confs']
                visual_avg = round(sum(vconfs) / len(vconfs), 2)
                if fp_rate >= 0.25 or len(vconfs) >= 2:
                    # 向上取整至 0.05 档位(对齐前端设置滑块步长;先 round 消除浮点尾差),封顶 0.85 保真鸟召回;
                    # 仅当目标阈值严格高于当前阈值时才建议上调,应用后自动收敛不再连环递增
                    snapped = round(math.ceil(round((visual_avg + 0.05) * 20, 6)) / 20, 2)
                    candidate = min(0.85, snapped)
                    if candidate > cur_conf:
                        suggested = candidate
                        action_kind = 'threshold'
                        tip = f'误报率 {pct}%（{fp_n}/{total_n}），主因「{top_label}」（视觉误报均置信 {int(round(visual_avg * 100))}%）· 建议将置信度阈值调高至 {suggested:.2f}'
                    elif cur_conf >= 0.85:
                        tip = f'误报率 {pct}%（{fp_n}/{total_n}），主因「{top_label}」· 当前阈值 {cur_conf:.2f} 已处高位，继续调高易漏检真鸟，建议结合画面光线与机位复核'
                    else:
                        tip = f'误报率 {pct}%（{fp_n}/{total_n}），主因「{top_label}」· 当前阈值 {cur_conf:.2f} 已高于历史视觉误报均置信（{int(round(visual_avg * 100))}%），暂无需继续上调'
                else:
                    tip = f'误报率 {pct}%（{fp_n}/{total_n}），主因「{top_label}」· 误报占比较低，暂无需上调阈值，可继续观察'
            advice_list.append({
                'species': sp, 'alarms': total_n, 'false_positives': fp_n, 'fp_rate': fp_rate,
                'avg_fp_confidence': avg_fp_conf, 'top_reason': top_reason, 'top_reason_label': top_label,
                'action_kind': action_kind, 'suggested_threshold': suggested, 'advice': tip,
            })
        advice_list.sort(key=lambda x: (-x['false_positives'], -x['fp_rate'], x['species']))
        return {
            'total': len(fp_rows),
            'reasons': reason_counts,
            'current_threshold': cur_conf,
            'species_advice': advice_list,
        }

    def knowledge_rows(self):
        """知识库原始行(不含本园统计);统计由路由层合并现有聚合,保证口径一致。"""
        return self.rows('SELECT * FROM species_knowledge ORDER BY sort')

    def knowledge_hours(self, user_id=None):
        """全历史告警按一天 0-23 时聚合(服务器本地时间,口径同 stats 的 hourly;
        user_id 给定时仅统计该账号),供知识卡展示各鸟种活动规律;返回 {species: [24 桶]}。"""
        w, args = ('WHERE user_id=?', (user_id,)) if user_id is not None else ('', ())
        buckets = {}
        for row in self.rows(f"SELECT species, CAST(strftime('%H', at, 'unixepoch', 'localtime') AS INTEGER) h, COUNT(*) n FROM alarms {w} GROUP BY species, h", args):
            if 0 <= row['h'] < 24:
                buckets.setdefault(row['species'], [0] * 24)[row['h']] = row['n']
        return buckets

    def close(self):
        with self.lock:
            self.db.close()
