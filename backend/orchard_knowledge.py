"""果园作物、气候带与物候期知识底座（供后端档案接口与 AI 助手上下文注入共用）。

所有规则均为基于公开农学与果树物候常识的可解释规则，定位为“护果防鸟为主、农事协同为辅”，
不生成任何农药处方，并允许果农按大棚/地块实际手动覆盖物候期。
"""
import time

FRUITS = {
    'cherry': {
        'name': '大樱桃',
        'key_birds': ['白喉红臀鹎', '八哥', '红嘴蓝鹊', '树麻雀'],
        'harm_note': '皮薄色红，转色至成熟期极易遭集群啄食，单果破损即迅速腐烂',
    },
    'grape': {
        'name': '葡萄',
        'key_birds': ['白喉红臀鹎', '八哥', '黑领椋鸟', '丝光椋鸟'],
        'harm_note': '成熟浆果被啄破后汁液外流，高湿雨天易整串发生灰霉/酸腐病',
    },
    'peach': {
        'name': '水蜜桃',
        'key_birds': ['八哥', '红嘴蓝鹊', '白喉红臀鹎', '大嘴乌鸦'],
        'harm_note': '近熟软果香气浓，被啄出伤口即失去商品价值并招引果蝇',
    },
    'apple': {
        'name': '苹果',
        'key_birds': ['大嘴乌鸦', '八哥', '红嘴蓝鹊', '东方喜鹊'],
        'harm_note': '摘袋转色至采收期重点防大嘴乌鸦与八哥啄果、叼果',
    },
    'pear': {
        'name': '梨',
        'key_birds': ['八哥', '红嘴蓝鹊', '白喉红臀鹎', '大嘴乌鸦'],
        'harm_note': '果皮薄脆多汁，成熟期啄伤易诱发黑斑与褐腐',
    },
    'citrus': {
        'name': '柑橘',
        'key_birds': ['白喉红臀鹎', '黑领椋鸟', '丝光椋鸟', '八哥'],
        'harm_note': '秋冬转色挂果周期长，温暖产区须重点做好晨昏轮换防护',
    },
    'blueberry': {
        'name': '蓝莓',
        'key_birds': ['白喉红臀鹎', '树麻雀', '八哥', '丝光椋鸟'],
        'harm_note': '小浆果极易被整粒吞食，转色成熟期需紧盯防鸟网破口与晨昏高峰',
    },
    'bayberry': {
        'name': '杨梅',
        'key_birds': ['白喉红臀鹎', '八哥', '红嘴蓝鹊'],
        'harm_note': '裸露多汁且常遇梅雨，熟果啄损与雨淋落果叠加损失大',
    },
    'lychee': {
        'name': '荔枝/龙眼',
        'key_birds': ['白喉红臀鹎', '黑领椋鸟', '丝光椋鸟', '八哥'],
        'harm_note': '华南夏熟高糖果，成熟季常遇椋鸟集群晨昏突袭',
    },
    'kiwi': {
        'name': '猕猴桃',
        'key_birds': ['红嘴蓝鹊', '八哥', '树麻雀'],
        'harm_note': '幼果防嫩芽啄伤，膨果近熟期注意架面防风与防鸟啄果',
    },
}

STAGES = {
    'dormant': '休眠/采后期',
    'bloom': '萌芽/花期',
    'young': '幼果期',
    'coloring': '膨果转色期',
    'harvest': '成熟采收期',
}

CLIMATE_ZONES = {
    'south': {'label': '华南亚热带果区', 'fruits': ['lychee', 'citrus', 'bayberry', 'grape', 'blueberry']},
    'yangtze': {'label': '长江流域江南果区', 'fruits': ['peach', 'grape', 'bayberry', 'pear', 'citrus', 'blueberry', 'kiwi']},
    'north': {'label': '华北/胶东/黄土果区', 'fruits': ['cherry', 'apple', 'peach', 'pear', 'grape', 'kiwi']},
    'cold': {'label': '东北/西北寒温果区', 'fruits': ['apple', 'grape', 'blueberry', 'pear', 'cherry']},
}

# 按果树定义典型物候窗口（以长江流域为基准月份，华南提前约 1 个月，华北/寒温延后 0.5–1 个月）
_STAGE_WINDOWS = {
    'cherry':    {'bloom': (3, 3),  'young': (4, 4),  'coloring': (4, 5),  'harvest': (5, 6)},
    'grape':     {'bloom': (4, 5),  'young': (5, 6),  'coloring': (7, 7),  'harvest': (8, 9)},
    'peach':     {'bloom': (3, 4),  'young': (4, 5),  'coloring': (6, 6),  'harvest': (7, 8)},
    'apple':     {'bloom': (4, 4),  'young': (5, 7),  'coloring': (8, 9),  'harvest': (9, 11)},
    'pear':      {'bloom': (3, 4),  'young': (4, 6),  'coloring': (7, 7),  'harvest': (8, 9)},
    'citrus':    {'bloom': (4, 5),  'young': (6, 8),  'coloring': (9, 10), 'harvest': (11, 1)},
    'blueberry': {'bloom': (3, 4),  'young': (4, 5),  'coloring': (5, 5),  'harvest': (6, 7)},
    'bayberry':  {'bloom': (3, 4),  'young': (4, 5),  'coloring': (5, 5),  'harvest': (6, 6)},
    'lychee':    {'bloom': (2, 3),  'young': (4, 4),  'coloring': (5, 5),  'harvest': (6, 7)},
    'kiwi':      {'bloom': (4, 5),  'young': (5, 7),  'coloring': (8, 8),  'harvest': (9, 10)},
}


def classify_climate_zone(latitude=None, location_name=None):
    """按纬度优先、地名关键词兜底判断所属果区气候带。"""
    if latitude is not None:
        try:
            lat = float(latitude)
            if lat < 25.0:
                return 'south'
            if lat < 33.0:
                return 'yangtze'
            if lat < 40.0:
                return 'north'
            return 'cold'
        except (TypeError, ValueError):
            pass
    name = (location_name or '').strip()
    if any(k in name for k in ('广州', '深圳', '佛山', '东莞', '湛江', '茂名', '南宁', '桂林', '福州', '厦门', '漳州', '海口', '三亚')):
        return 'south'
    if any(k in name for k in ('哈尔滨', '长春', '沈阳', '大连', '呼和浩特', '乌鲁木齐', '阿克苏', '吐鲁番', '银川')):
        return 'cold'
    if any(k in name for k in ('北京', '天津', '烟台', '青岛', '济南', '潍坊', '石家庄', '郑州', '洛阳', '西安', '延安', '运城', '太原')):
        return 'north'
    return 'yangtze'


def _month_in(month: int, start: int, end: int) -> bool:
    if start <= end:
        return start <= month <= end
    # 跨年窗口（如柑橘 11 月–次年 1 月）
    return month >= start or month <= end


def infer_growth_stage(fruit: str, zone_id: str = 'yangtze', month: int | None = None) -> str:
    """按果树与气候带推算当前默认物候期（果农可在界面手动覆盖以兼容大棚/早晚熟品种）。"""
    m = month if month is not None else time.localtime().tm_mon
    shift = {'south': 1, 'yangtze': 0, 'north': 0, 'cold': -1}.get(zone_id, 0)
    adj = ((m - 1 + shift) % 12) + 1
    win = _STAGE_WINDOWS.get(fruit, _STAGE_WINDOWS['grape'])
    for stage_id in ('harvest', 'coloring', 'young', 'bloom'):
        s, e = win[stage_id]
        if _month_in(adj, s, e):
            return stage_id
    return 'dormant'


def resolve_stage(profile: dict, month: int | None = None) -> tuple[str, str]:
    """返回 (effective_stage, climate_zone_id)。"""
    zone_id = classify_climate_zone(profile.get('latitude'), profile.get('location_name'))
    fruit = profile.get('fruit') if profile.get('fruit') in FRUITS else 'grape'
    if profile.get('stage_mode') == 'manual' and profile.get('stage') in STAGES:
        return profile['stage'], zone_id
    return infer_growth_stage(fruit, zone_id, month), zone_id


def format_orchard_context_block(profile: dict, weather_context: str | None = None, month: int | None = None) -> str:
    """格式化【本园果园档案与气象】参考块供 AI 助手使用。"""
    fruit_id = profile.get('fruit') if profile.get('fruit') in FRUITS else 'grape'
    fruit = FRUITS[fruit_id]
    stage_id, zone_id = resolve_stage(profile, month)
    zone_label = CLIMATE_ZONES[zone_id]['label']
    stage_label = STAGES[stage_id]
    loc = (profile.get('location_name') or '').strip() or '未指定城市'
    lines = [
        '【本园果园档案与实时气象】',
        f'地区与气候带：{loc}（{zone_label}）',
        f"主栽果树：{fruit['name']} · 当前物候期：{stage_label}（{'手动指定' if profile.get('stage_mode') == 'manual' else '按气候与月份推算'}）",
        f"该果树常见重点鸟害：{'、'.join(fruit['key_birds'])}（{fruit['harm_note']}）",
    ]
    if weather_context and weather_context.strip():
        lines.append(f'实时气象摘要：{weather_context.strip()[:220]}')
    lines.append('提示：请结合本园主栽果树、物候期与当地气象给出因地制宜的生态防鸟与物理农事建议，不编造农药配方。')
    return '\n'.join(lines)
