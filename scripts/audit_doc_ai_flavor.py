#!/usr/bin/env python3
"""
中文技术文档 / 参赛作品介绍文档「AI 写作痕迹与排版硬伤」本地自检工具。

设计参考：
- Wikipedia WikiProject AI Cleanup: "Signs of AI writing"（blader/humanizer 规则集）
- 中文文档去 AI 味审计思路（S1eeeeeep/zh-thesis-anti-aigc、swaylq/humanize-chinese）

特点：
- 纯本地 Python 运行，零外部大模型 API 依赖、结果确定可复现；
- 支持扫描 .docx / .md / .txt，并可选配合导出的 .pdf 核验总页数、孤行页与目录页码一致性。

用法示例：
  python scripts/audit_doc_ai_flavor.py "docs/青禾果园守护_作品介绍_新版.docx"
  python scripts/audit_doc_ai_flavor.py "docs/青禾果园守护_作品介绍_新版.docx" --pdf "docs/青禾果园守护_作品介绍_新版.pdf" --max-pages 30
  python scripts/audit_doc_ai_flavor.py README.md --json audit_report.json --strict
"""

from __future__ import annotations

import argparse
import json
import math
import re
import sys
from collections import Counter
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Iterable

try:
    import docx  # type: ignore
except ImportError:
    docx = None

try:
    from pypdf import PdfReader  # type: ignore
except ImportError:
    PdfReader = None


@dataclass
class Issue:
    severity: str  # ERROR | WARN | INFO
    category: str
    location: str
    message: str
    excerpt: str = ""


# 1. 高频 AI 对比金句骨架（“不是 A，而是 B” / “不在 X，而在 Y” / “不只…更”）
CONTRAST_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    ("不是…而是/而不是", re.compile(r"(?:不是|并非)[^。！？\n]{1,28}[，,、]?(?:而是|而不是)")),
    ("不在…而在", re.compile(r"不在[^。！？\n]{1,24}[，,、]?而在")),
    ("不只/不仅…更", re.compile(r"(?:不只|不仅|不只是|不仅仅)[^。！？\n]{1,26}[，,、]?(?:更|而且更)")),
    ("而不是为了/凑数", re.compile(r"而不是(?:为了|按|把|只|靠)")),
    ("是X，不是Y短金句", re.compile(r"[^，。；\n]{2,10}是[^，。；\n]{2,10}[，,]不是[^，。；\n]{2,10}[。；]")),
]

# 2. AI 审稿/自查元话语泄露（常见于直接保留 AI 改稿建议或提示词约束）
META_LEAK_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    ("提交前自查清单泄露", re.compile(r"提交前需确认|提交前的材料核对|上传方式以官方报名页面为准")),
    ("作者改稿指导口吻", re.compile(r"需要在\s*README\s*中写明|正式提交若要陈述|应另提供|不能把既有.*描述为|因而应把.*分别说明")),
    ("提示词自约束口吻", re.compile(r"一概不写|本文不声称其最优|这些数字我们不报|单独拎出来")),
    ("典型套话过渡词", re.compile(r"总而言之|综上所述|值得注意的是|毋庸置疑|显而易见|不难发现|值得一提的是|与此同时|基于此")),
    ("空泛拔高营销词", re.compile(r"全面赋能|深度赋能|生态赋能|范式转移|里程碑式|划时代|全链路赋能|多维抓手")),
]

# 3. 机器三连排比模式（“可X、可Y、可Z” / “有X、有Y、有Z”）
TRIAD_PATTERN = re.compile(
    r"(?:可[\u4e00-\u9fff]{1,4}[、，]可[\u4e00-\u9fff]{1,4}[、，]可[\u4e00-\u9fff]{1,4}"
    r"|有[\u4e00-\u9fff]{1,4}[、，]有[\u4e00-\u9fff]{1,4}[、，]有[\u4e00-\u9fff]{1,4}"
    r"|从[\u4e00-\u9fff]{2,6}到[\u4e00-\u9fff]{2,6}[，,]再从[\u4e00-\u9fff]{2,6}到[\u4e00-\u9fff]{2,6})"
)

# 4. 过度重复防御性免责关键词（集中声明 1-2 处最佳，满篇重复反而稀释产品价值）
DISCLAIMER_PATTERN = re.compile(
    r"不代表真实|不证明.*有效|不做精度声明|不等于.*实地|并非.*最优|不在本版承诺|未接真实硬件|不包装成.*生产级|不能据此推断"
)

# 5. 隐藏机器字符、Word 中残留 Markdown 符号，以及 Word 中文与数字/单位间多余手工空格（AI 盘古空格痕迹）
HIDDEN_CHAR_PATTERN = re.compile(r"[\u200b\u200c\u200d\u2060\ufeff]")
MARKDOWN_LEAK_PATTERN = re.compile(r"`[^`\n]{1,60}`|\*\*[^*\n]{1,40}\*\*")
CJK_SPACE_NUM_PATTERN = re.compile(r"[\u4e00-\u9fff] \d|\d [\u4e00-\u9fff]")

# 6. 交叉引用匹配
SECTION_REF_PATTERN = re.compile(r"(?:见|参见|详见|见第)\s*(\d+\.\d+(?:\.\d+)?)")
FIG_REF_PATTERN = re.compile(r"(图\s*\d+-\d+)")
TABLE_REF_PATTERN = re.compile(r"(表\s*\d+-\d+)")


def short_excerpt(text: str, start: int = 0, span: int = 44) -> str:
    clean = re.sub(r"\s+", " ", text).strip()
    if len(clean) <= span:
        return clean
    left = max(0, start - 10)
    right = min(len(clean), left + span)
    prefix = "…" if left > 0 else ""
    suffix = "…" if right < len(clean) else ""
    return f"{prefix}{clean[left:right]}{suffix}"


def load_paragraphs(path: Path) -> tuple[list[dict], list[str], list[tuple[str, int]]]:
    """
    返回:
    - paragraphs: [{index, style, text, is_toc, is_heading}]
    - table_texts: 所有表格单元格拼接文本（用于图表/引用核对）
    - toc_entries: [(title, page_no)]
    """
    suffix = path.suffix.lower()
    paragraphs: list[dict] = []
    table_texts: list[str] = []
    toc_entries: list[tuple[str, int]] = []

    if suffix == ".docx":
        if docx is None:
            raise RuntimeError("缺少 python-docx 依赖，请先安装: pip install python-docx")
        document = docx.Document(str(path))
        for idx, p in enumerate(document.paragraphs, start=1):
            style = p.style.name if p.style else "Normal"
            text = p.text.strip()
            is_toc = style.lower().startswith("toc")
            is_heading = style.startswith("Heading")
            if is_toc and "\t" in p.text:
                parts = p.text.rsplit("\t", 1)
                if parts[1].strip().isdigit():
                    toc_entries.append((parts[0].strip(), int(parts[1].strip())))
            if text:
                paragraphs.append({
                    "index": idx,
                    "style": style,
                    "text": text,
                    "is_toc": is_toc,
                    "is_heading": is_heading,
                })
        for tbl in document.tables:
            for row in tbl.rows:
                row_txt = " | ".join(c.text.strip() for c in row.cells)
                if row_txt.strip(" |"):
                    table_texts.append(row_txt)
    else:
        raw = path.read_text(encoding="utf-8")
        for idx, line in enumerate(raw.splitlines(), start=1):
            text = line.strip()
            if not text:
                continue
            is_heading = text.startswith("#")
            paragraphs.append({
                "index": idx,
                "style": "Heading" if is_heading else "Normal",
                "text": text.lstrip("#").strip() if is_heading else text,
                "is_toc": False,
                "is_heading": is_heading,
            })

    return paragraphs, table_texts, toc_entries


def check_section_numbering(headings: list[dict]) -> tuple[set[str], list[Issue]]:
    """校验一级/二级/三级数字章节号是否连续（如捕捉 7.1 直接跳 7.3）。"""
    issues: list[Issue] = []
    existing_nums: set[str] = set()
    by_parent: dict[str, list[tuple[int, int, str]]] = {}

    for h in headings:
        m = re.match(r"^(\d+\.\d+(?:\.\d+)?)\s+", h["text"])
        if not m:
            continue
        num = m.group(1)
        existing_nums.add(num)
        parts = num.split(".")
        parent = ".".join(parts[:-1])
        seq = int(parts[-1])
        by_parent.setdefault(parent, []).append((seq, h["index"], h["text"]))

    for parent, items in by_parent.items():
        expected = 1
        for seq, p_idx, text in items:
            if seq != expected:
                issues.append(Issue(
                    severity="ERROR",
                    category="章节编号断层",
                    location=f"段落 #{p_idx}",
                    message=f"章节号不连续：期望 {parent}.{expected}，实际出现 {parent}.{seq}",
                    excerpt=text,
                ))
            expected = seq + 1

    return existing_nums, issues


def check_pdf_layout(
    pdf_path: Path,
    toc_entries: list[tuple[str, int]],
    max_pages: int,
) -> tuple[dict, list[Issue]]:
    issues: list[Issue] = []
    if PdfReader is None:
        issues.append(Issue("WARN", "PDF核验跳过", str(pdf_path), "缺少 pypdf，无法核验 PDF 页数与目录页码"))
        return {}, issues

    reader = PdfReader(str(pdf_path))
    total_pages = len(reader.pages)
    norm_pages = [re.sub(r"\s+", "", page.extract_text() or "") for page in reader.pages]

    if total_pages > max_pages:
        issues.append(Issue(
            severity="ERROR",
            category="页数超标",
            location=pdf_path.name,
            message=f"PDF 总页数为 {total_pages} 页，超过上限 {max_pages} 页",
        ))

    # 检查近空白页 / 孤行页（除封面外，正文字数极少的页提示排查排版留白）
    sparse_pages: list[int] = []
    for i, raw_page in enumerate(reader.pages, start=1):
        txt = (raw_page.extract_text() or "").strip()
        # 去除页眉页脚常见短行后估算有效字符
        lines = [ln.strip() for ln in txt.splitlines() if ln.strip()]
        core = "".join(ln for ln in lines if not ln.isdigit() and "传智杯" not in ln and ln != "青禾果园守护")
        if i > 1 and len(core) < 40 and not raw_page.images:
            sparse_pages.append(i)
            issues.append(Issue(
                severity="WARN",
                category="孤行/近空白页",
                location=f"PDF 第 {i} 页",
                message=f"该页仅约 {len(core)} 个有效字符且无图片，疑似分页留白或封面裂页",
                excerpt=short_excerpt(core, 0, 40),
            ))

    # 定位目录页范围与正文首页，防止目录页码误指回目录页自身
    toc_pages: set[int] = set()
    for idx, ptxt in enumerate(norm_pages, start=1):
        if "目录" in ptxt and "第一章" in ptxt and ("1.1" in ptxt or "参考资料" in ptxt):
            toc_pages.add(idx)
    body_start_page = max(toc_pages) + 1 if toc_pages else 3

    # 校验目录页码与 PDF 实际页码一致性
    toc_mismatches = 0
    for title, toc_page in toc_entries:
        needle = re.sub(r"\s+", "", title)
        if not needle:
            continue
        if toc_page < 1 or toc_page > total_pages:
            toc_mismatches += 1
            issues.append(Issue(
                severity="ERROR",
                category="目录页码越界",
                location=f"目录「{title}」",
                message=f"目录标注第 {toc_page} 页，但 PDF 共 {total_pages} 页",
            ))
            continue
        if needle not in ("摘要", "目录") and toc_page in toc_pages:
            actual = next((idx + 1 for idx, ptxt in enumerate(norm_pages) if (idx + 1) >= body_start_page and needle in ptxt), None)
            toc_mismatches += 1
            issues.append(Issue(
                severity="ERROR",
                category="目录页码错位",
                location=f"目录「{title}」",
                message=f"目录标第 {toc_page} 页（落入目录页本身），实际正文出现在第 {actual if actual else '未找到'} 页",
            ))
            continue
        if needle not in norm_pages[toc_page - 1]:
            search_from = 2 if needle in ("摘要", "目录") else body_start_page
            actual = next((idx + 1 for idx, ptxt in enumerate(norm_pages) if (idx + 1) >= search_from and needle in ptxt), None)
            toc_mismatches += 1
            issues.append(Issue(
                severity="ERROR",
                category="目录页码错位",
                location=f"目录「{title}」",
                message=f"目录标第 {toc_page} 页，实际出现在第 {actual if actual else '未找到'} 页",
            ))

    pdf_stats = {
        "total_pages": total_pages,
        "max_pages": max_pages,
        "sparse_pages": sparse_pages,
        "toc_mismatches": toc_mismatches,
    }
    return pdf_stats, issues


def audit_document(path: Path, pdf_path: Path | None = None, max_pages: int = 30) -> dict:
    paragraphs, table_texts, toc_entries = load_paragraphs(path)
    body_paras = [p for p in paragraphs if not p["is_toc"]]
    headings = [p for p in body_paras if p["is_heading"]]
    prose_paras = [
        p for p in body_paras
        if not p["is_heading"] and p["style"] not in ("图注", "Note") and len(p["text"]) >= 25
    ]

    issues: list[Issue] = []

    # 1. 结构与编号连续性
    existing_sections, num_issues = check_section_numbering(headings)
    issues.extend(num_issues)

    # 收集所有图注/表题编号，供交叉引用核对
    all_text_for_caps = [p["text"] for p in body_paras] + table_texts
    existing_figs: set[str] = set()
    existing_tables: set[str] = set()
    for t in all_text_for_caps:
        m_fig = re.match(r"^(图\s*\d+-\d+)\b", t)
        if m_fig:
            existing_figs.add(re.sub(r"\s+", "", m_fig.group(1)))
        m_tbl = re.match(r"^(表\s*\d+-\d+)\b", t)
        if m_tbl:
            existing_tables.add(re.sub(r"\s+", "", m_tbl.group(1)))

    # 2. 逐段扫描 AI 痕迹 + 交叉引用
    em_dash_count = 0
    contrast_count = 0
    meta_leak_count = 0
    triad_count = 0
    disclaimer_paras: list[int] = []
    hidden_char_count = 0
    cjk_space_count = 0
    buzzword_counter: Counter[str] = Counter()

    for p in body_paras:
        txt = p["text"]
        loc = f"段落 #{p['index']}"

        # 隐藏字符
        if HIDDEN_CHAR_PATTERN.search(txt):
            hidden_char_count += 1
            issues.append(Issue("ERROR", "隐藏机器字符", loc, "检测到零宽字符或异常 BOM", short_excerpt(txt)))

        # Word 文档内残留 Markdown 符号（反引号 / 双星号）
        if path.suffix.lower() == ".docx":
            for m in MARKDOWN_LEAK_PATTERN.finditer(txt):
                issues.append(Issue(
                    severity="ERROR",
                    category="Markdown符号残留",
                    location=loc,
                    message=f"Word 正文残留原始 Markdown 符号「{m.group(0)}」，请转为纯文本或正式加粗/等宽样式",
                    excerpt=short_excerpt(txt, m.start()),
                ))
            # 统计正文里“中文 + 空格 + 数字 / 数字 + 空格 + 中文”的 AI 盘古空格残留（排除章节号/图表题与日期）
            if not p["is_heading"] and p["style"] not in ("图注", "Note"):
                cjk_space_count += len(CJK_SPACE_NUM_PATTERN.findall(txt))

        # 破折号
        dashes = txt.count("——")
        if dashes:
            em_dash_count += dashes
            if dashes >= 2 or em_dash_count > 3:
                issues.append(Issue(
                    severity="WARN",
                    category="破折号过密",
                    location=loc,
                    message=f"出现长破折号 ——（本段 {dashes} 次，累计 {em_dash_count} 次），建议改用逗号/句号/括号",
                    excerpt=short_excerpt(txt, txt.find("——")),
                ))

        # 对比金句骨架
        for label, pat in CONTRAST_PATTERNS:
            for m in pat.finditer(txt):
                contrast_count += 1
                issues.append(Issue(
                    severity="WARN",
                    category="AI对比金句",
                    location=loc,
                    message=f"命中高频 AI 句式骨架「{label}」，建议改为直白陈述",
                    excerpt=short_excerpt(txt, m.start()),
                ))

        # 元话语 / 审稿人口吻 / 空泛词
        for label, pat in META_LEAK_PATTERNS:
            for m in pat.finditer(txt):
                meta_leak_count += 1
                sev = "ERROR" if label in ("提交前自查清单泄露", "作者改稿指导口吻", "提示词自约束口吻") else "WARN"
                issues.append(Issue(
                    severity=sev,
                    category=label,
                    location=loc,
                    message=f"命中「{m.group(0)}」，存在明显 AI 审稿/套话痕迹",
                    excerpt=short_excerpt(txt, m.start()),
                ))

        # 三连排比
        for m in TRIAD_PATTERN.finditer(txt):
            triad_count += 1
            issues.append(Issue(
                severity="INFO",
                category="三连排比",
                location=loc,
                message=f"命中三连排比「{m.group(0)}」，可按需拆为具体事实",
                excerpt=short_excerpt(txt, m.start()),
            ))

        # 重复免责分散度
        if DISCLAIMER_PATTERN.search(txt):
            disclaimer_paras.append(p["index"])

        # 高频词统计（如“闭环”“维度”）
        for w in ("闭环", "维度", "赋能", "底座", "范式"):
            c = txt.count(w)
            if c:
                buzzword_counter[w] += c

        # 交叉引用闭包核验（仅当文档有数字章节时）
        if existing_sections and not p["is_heading"]:
            for m in SECTION_REF_PATTERN.finditer(txt):
                ref = m.group(1)
                if ref not in existing_sections:
                    issues.append(Issue(
                        severity="ERROR",
                        category="悬空章节引用",
                        location=loc,
                        message=f"正文引用了不存在的章节「{ref}」",
                        excerpt=short_excerpt(txt, m.start()),
                    ))
            if existing_figs:
                for m in FIG_REF_PATTERN.finditer(txt):
                    ref = re.sub(r"\s+", "", m.group(1))
                    if ref not in existing_figs:
                        issues.append(Issue(
                            severity="ERROR",
                            category="悬空图片引用",
                            location=loc,
                            message=f"正文引用了不存在的图片编号「{ref}」",
                            excerpt=short_excerpt(txt, m.start()),
                        ))
            if existing_tables:
                for m in TABLE_REF_PATTERN.finditer(txt):
                    ref = re.sub(r"\s+", "", m.group(1))
                    if ref not in existing_tables:
                        issues.append(Issue(
                            severity="ERROR",
                            category="悬空表格引用",
                            location=loc,
                            message=f"正文引用了不存在的表格编号「{ref}」",
                            excerpt=short_excerpt(txt, m.start()),
                        ))

    # 3. 全局统计阈值预警
    if len(disclaimer_paras) > 6:
        issues.append(Issue(
            severity="WARN",
            category="防御性免责过散",
            location="全文",
            message=f"共 {len(disclaimer_paras)} 个段落重复出现“无硬件/不证明有效”类免责声明，建议集中在边界表与局限章节声明",
        ))
    if path.suffix.lower() == ".docx" and cjk_space_count > 10:
        issues.append(Issue(
            severity="WARN",
            category="中西文手工空格过密",
            location="全文",
            message=f"正文检测到 {cjk_space_count} 处「中文与数字间手工半角空格」（AI 常见排版痕迹），建议交由 Word 自动中西文微距处理",
        ))
    for word, cnt in buzzword_counter.items():
        if cnt >= 12:
            issues.append(Issue(
                severity="INFO",
                category="高频抽象词",
                location="全文",
                message=f"「{word}」全文出现 {cnt} 次，建议部分替换为具体业务动词或名词",
            ))

    # 段落长度节奏（Burstiness / 变异系数）
    lengths = [len(p["text"]) for p in prose_paras]
    if len(lengths) >= 5:
        mean_len = sum(lengths) / len(lengths)
        std_len = math.sqrt(sum((x - mean_len) ** 2 for x in lengths) / len(lengths))
        cv = std_len / mean_len if mean_len > 0 else 0.0
    else:
        mean_len, std_len, cv = 0.0, 0.0, 0.0

    # 4. 可选 PDF 成品核验
    pdf_stats: dict = {}
    if pdf_path is not None:
        pdf_stats, pdf_issues = check_pdf_layout(pdf_path, toc_entries, max_pages)
        issues.extend(pdf_issues)

    # 5. 综合健康分（满分 100）
    err_cnt = sum(1 for i in issues if i.severity == "ERROR")
    warn_cnt = sum(1 for i in issues if i.severity == "WARN")
    info_cnt = sum(1 for i in issues if i.severity == "INFO")
    score = max(0, 100 - err_cnt * 12 - warn_cnt * 4 - info_cnt * 1)

    return {
        "file": str(path),
        "pdf": str(pdf_path) if pdf_path else None,
        "summary": {
            "score": score,
            "errors": err_cnt,
            "warnings": warn_cnt,
            "infos": info_cnt,
            "body_paragraphs": len(body_paras),
            "prose_paragraphs": len(prose_paras),
            "total_chars": sum(len(p["text"]) for p in body_paras),
            "em_dashes": em_dash_count,
            "contrast_cliches": contrast_count,
            "meta_leaks": meta_leak_count,
            "triads": triad_count,
            "disclaimer_paragraphs": len(disclaimer_paras),
            "hidden_chars": hidden_char_count,
            "cjk_num_spaces": cjk_space_count,
            "paragraph_len_mean": round(mean_len, 1),
            "paragraph_len_cv": round(cv, 3),
            "buzzwords": dict(buzzword_counter),
            "pdf": pdf_stats,
        },
        "issues": [asdict(i) for i in issues],
    }


def print_report(report: dict) -> None:
    s = report["summary"]
    print("=" * 72)
    print(f"文档 AI 痕迹与排版质量审计报告: {report['file']}")
    if report["pdf"]:
        print(f"配套 PDF 成品核验: {report['pdf']}")
    print("=" * 72)
    print(
        f"综合健康分: {s['score']}/100  |  "
        f"ERROR: {s['errors']}  WARN: {s['warnings']}  INFO: {s['infos']}"
    )
    print(
        f"正文统计: {s['body_paragraphs']} 段 / {s['total_chars']} 字  |  "
        f"段落均长 {s['paragraph_len_mean']} 字 (CV={s['paragraph_len_cv']})"
    )
    print(
        f"AI 痕迹指标: 长破折号(——)={s['em_dashes']}  对比金句={s['contrast_cliches']}  "
        f"元话语/套话={s['meta_leaks']}  三连排比={s['triads']}  "
        f"分散免责段={s['disclaimer_paragraphs']}  隐藏字符={s['hidden_chars']}"
    )
    if s["buzzwords"]:
        bw = ", ".join(f"{k}:{v}" for k, v in sorted(s["buzzwords"].items(), key=lambda kv: -kv[1]))
        print(f"抽象高频词: {bw}")
    if s["pdf"]:
        ps = s["pdf"]
        print(
            f"PDF 核验: {ps.get('total_pages')} / {ps.get('max_pages')} 页  |  "
            f"目录错位={ps.get('toc_mismatches')}  孤行/近空页={ps.get('sparse_pages')}"
        )
    print("-" * 72)
    if not report["issues"]:
        print("未检出任何硬伤或明显 AI 痕迹，文档质量达标。")
    else:
        for idx, item in enumerate(report["issues"], start=1):
            ex = f" | 示例: {item['excerpt']}" if item["excerpt"] else ""
            print(f"[{idx:02d}] [{item['severity']}] [{item['category']}] ({item['location']}) {item['message']}{ex}")
    print("=" * 72)


def main(argv: Iterable[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="中文参赛/工程文档 AI 痕迹与排版质量本地自检脚本")
    parser.add_argument("target", type=Path, help="待审计文档路径（支持 .docx / .md / .txt）")
    parser.add_argument("--pdf", type=Path, default=None, help="可选：配套导出的 PDF，用于核验总页数与目录页码")
    parser.add_argument("--max-pages", type=int, default=30, help="PDF 最大允许页数（默认 30）")
    parser.add_argument("--json", type=Path, default=None, help="可选：导出完整 JSON 报告路径")
    parser.add_argument("--strict", action="store_true", help="严格模式：存在任意 ERROR 时返回非零退出码")
    args = parser.parse_args(list(argv) if argv is not None else None)

    if not args.target.exists():
        print(f"错误: 文件不存在 -> {args.target}", file=sys.stderr)
        return 2

    report = audit_document(args.target, pdf_path=args.pdf, max_pages=args.max_pages)
    print_report(report)

    if args.json:
        args.json.parent.mkdir(parents=True, exist_ok=True)
        args.json.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"JSON 报告已保存: {args.json}")

    if args.strict and report["summary"]["errors"] > 0:
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
