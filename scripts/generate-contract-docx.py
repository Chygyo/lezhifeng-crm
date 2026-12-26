#!/usr/bin/env python3
"""
基于官方《智算通软件用户服务协议》Word 模板填充数据并输出 .docx。
严格保持原模板全部字体（微软雅黑）、字号、行距、列宽、边框与对齐方式不变。
用法:
  python3 scripts/generate-contract-docx.py <template_docx> <payload_json> <output_docx>
"""
import copy
import json
import sys
import docx
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Pt, RGBColor

FONT_NAME = '微软雅黑'


def apply_run_style(run, size_pt=8.5, bold=False, color_hex='1A1A1A', underline=False):
    run.font.name = FONT_NAME
    run.font.size = Pt(size_pt)
    run.bold = bold
    run.underline = underline
    run.font.color.rgb = RGBColor.from_string(color_hex)
    rpr = run._element.get_or_add_rPr()
    rfonts = rpr.find(qn('w:rFonts'))
    if rfonts is None:
        rfonts = OxmlElement('w:rFonts')
        rpr.insert(0, rfonts)
    rfonts.set(qn('w:ascii'), FONT_NAME)
    rfonts.set(qn('w:hAnsi'), FONT_NAME)
    rfonts.set(qn('w:eastAsia'), FONT_NAME)
    rfonts.set(qn('w:cs'), FONT_NAME)


def clear_paragraph_content(p):
    """彻底清空段落除 w:pPr 外的所有子节点（包括 w:r、w:ins、w:del、书签等）。"""
    p_pr_tag = qn('w:pPr')
    for child in list(p._element):
        if child.tag != p_pr_tag:
            p._element.remove(child)


def accept_all_revisions(doc):
    """按 OOXML 规范接受文档中的全部修订并关闭修订跟踪。"""
    settings_el = doc.settings.element
    for tr in list(settings_el.findall(qn('w:trackRevisions'))):
        settings_el.remove(tr)

    body = doc.element.body
    p_tag = qn('w:p')
    p_pr_tag = qn('w:pPr')
    r_pr_tag = qn('w:rPr')
    del_tag = qn('w:del')
    ins_tag = qn('w:ins')

    # 1. 处理段落回车删除标记（w:p/w:pPr/w:rPr/w:del）
    for p in list(body.iter(p_tag)):
        if p.getparent() is None:
            continue
        p_pr = p.find(p_pr_tag)
        r_pr = p_pr.find(r_pr_tag) if p_pr is not None else None
        p_del = r_pr.find(del_tag) if r_pr is not None else None
        if p_del is not None:
            r_pr.remove(p_del)
            has_content = any(c.tag != p_pr_tag for c in p)
            if not has_content:
                p.getparent().remove(p)
            else:
                nxt = p.getnext()
                if nxt is not None and nxt.tag == p_tag:
                    for c in list(nxt):
                        if c.tag != p_pr_tag:
                            p.append(c)
                    nxt.getparent().remove(nxt)

    # 2. 移除 w:pPr/w:rPr 内的 w:ins 标记
    for p_pr in list(body.iter(p_pr_tag)):
        r_pr = p_pr.find(r_pr_tag)
        if r_pr is not None:
            for ins in list(r_pr.findall(ins_tag)):
                r_pr.remove(ins)

    # 3. 移除正文中所有剩余的 w:del 元素（接受文本删除）
    for d in list(body.iter(del_tag)):
        parent = d.getparent()
        if parent is not None:
            parent.remove(d)

    # 4. 展开（unwrap）正文中所有剩余的 w:ins 元素（保留插入内容，去掉修订外壳）
    for ins in reversed(list(body.iter(ins_tag))):
        parent = ins.getparent()
        if parent is None:
            continue
        for child in list(ins):
            ins.addprevious(child)
        parent.remove(ins)

    # 5. 移除所有属性变更修订节点
    change_tags = (
        qn('w:pPrChange'),
        qn('w:rPrChange'),
        qn('w:tblGridChange'),
        qn('w:tblPrChange'),
        qn('w:tcPrChange'),
        qn('w:trPrChange'),
        qn('w:sectPrChange'),
    )
    for tag in change_tags:
        for el in list(body.iter(tag)):
            parent = el.getparent()
            if parent is not None:
                parent.remove(el)


def set_cell_text(cell, text, size_pt=8.5, bold=False, color_hex='1A1A1A', align=None, underline=False):
    p = cell.paragraphs[0]
    for extra_p in cell.paragraphs[1:]:
        p_el = extra_p._element
        p_el.getparent().remove(p_el)
    if align is not None:
        p.alignment = align
    clear_paragraph_content(p)
    run = p.add_run(text)
    apply_run_style(run, size_pt=size_pt, bold=bold, color_hex=color_hex, underline=underline)


def format_date_parts(parts):
    if not parts:
        return None
    return f"{parts['year']} 年 {parts['month']} 月 {parts['day']} 日"


def fill_contract_docx(template_path: str, payload_path: str, output_path: str) -> None:
    with open(payload_path, 'r', encoding='utf-8') as f:
        data = json.load(f)

    doc = docx.Document(template_path)
    accept_all_revisions(doc)

    # 1. 封面表 T0（完整保留新版模板自身居中列宽与字体字号：11.0pt #333333 左对齐）
    if len(doc.tables) >= 1:
        t0 = doc.tables[0]
        contract_no = (data.get('contract_no') or '').strip()
        if contract_no:
            target_len = 34
            pad_each = max(4, (target_len - len(contract_no)) // 2)
            nbsp = '\u00A0'
            padded_no = f"{nbsp * pad_each}{contract_no}{nbsp * pad_each}\u2060"
            set_cell_text(
                t0.cell(0, 1),
                padded_no,
                size_pt=11.0,
                bold=False,
                color_hex='333333',
                align=WD_ALIGN_PARAGRAPH.LEFT,
                underline=True,
            )
        signed_parts = data.get('signed_date')
        if signed_parts and signed_parts.get('year') and signed_parts.get('month') and signed_parts.get('day'):
            cell = t0.cell(1, 1)
            for extra_p in cell.paragraphs[1:]:
                extra_p._element.getparent().remove(extra_p._element)
            p = cell.paragraphs[0]
            p.alignment = WD_ALIGN_PARAGRAPH.LEFT
            clear_paragraph_content(p)
            segments = [
                (f"\u00A0\u00A0\u00A0\u00A0{signed_parts['year']}\u00A0\u00A0\u00A0\u00A0", True),
                (' 年 ', False),
                (f"\u00A0\u00A0\u00A0{signed_parts['month']}\u00A0\u00A0\u00A0", True),
                (' 月 ', False),
                (f"\u00A0\u00A0\u00A0{signed_parts['day']}\u00A0\u00A0\u00A0", True),
                (' 日', False),
            ]
            for seg_text, seg_ul in segments:
                run = p.add_run(seg_text)
                apply_run_style(run, size_pt=11.0, bold=False, color_hex='333333', underline=seg_ul)

    # 2. 甲乙双方基本信息表 T1（原模板：8.5pt #1A1A1A 左对齐）
    if len(doc.tables) >= 2:
        t1 = doc.tables[1]
        pa = data.get('party_a') or {}
        pb = data.get('party_b') or {}
        set_cell_text(t1.cell(0, 1), pa.get('company_name') or '', size_pt=8.5, color_hex='1A1A1A', align=WD_ALIGN_PARAGRAPH.LEFT)
        set_cell_text(t1.cell(1, 1), pa.get('contact_name') or '', size_pt=8.5, color_hex='1A1A1A', align=WD_ALIGN_PARAGRAPH.LEFT)
        set_cell_text(t1.cell(1, 3), pa.get('contact_phone') or '', size_pt=8.5, color_hex='1A1A1A', align=WD_ALIGN_PARAGRAPH.LEFT)
        set_cell_text(t1.cell(2, 1), pb.get('company_name') or '福建省智算通数智科技有限公司', size_pt=8.5, color_hex='1A1A1A', align=WD_ALIGN_PARAGRAPH.LEFT)
        set_cell_text(t1.cell(3, 1), pb.get('contact_name') or '', size_pt=8.5, color_hex='1A1A1A', align=WD_ALIGN_PARAGRAPH.LEFT)
        set_cell_text(t1.cell(3, 3), pb.get('contact_phone') or '', size_pt=8.5, color_hex='1A1A1A', align=WD_ALIGN_PARAGRAPH.LEFT)

    # 3. 第 1.1 条采购明细表 T2（严格保持原字号：C0 8.5pt bold center / C1 8.0pt left / C2-C5 8.5pt center）
    if len(doc.tables) >= 3:
        t2 = doc.tables[2]
        standard_rows = data.get('standard_rows') or []
        extra_rows = data.get('extra_rows') or []
        merge_basic_ai = bool(data.get('merge_basic_ai'))

        # 先保存未合并前的干净样本行 XML，供 extra_rows 克隆使用，避免受 vMerge 影响
        clean_sample_tr = copy.deepcopy(t2.rows[1]._tr)

        start_idx = 0
        if merge_basic_ai and len(standard_rows) >= 2:
            row_basic = t2.rows[1]
            row_ai = t2.rows[2]
            basic_data = standard_rows[0]
            ai_data = standard_rows[1]
            set_cell_text(row_basic.cells[1], basic_data.get('config_text', ''), size_pt=8.0, color_hex='1A1A1A', align=WD_ALIGN_PARAGRAPH.LEFT)
            set_cell_text(row_ai.cells[1], ai_data.get('config_text', ''), size_pt=8.0, color_hex='1A1A1A', align=WD_ALIGN_PARAGRAPH.LEFT)
            # 纵向合并「采购数量」「服务年限」「年度单价(元)」「小计(元)」四列（保留原模板垂直居中）
            for col_idx, field_key in ((2, 'qty_text'), (3, 'years_text'), (4, 'unit_price_text'), (5, 'amount_text')):
                merged_cell = row_basic.cells[col_idx].merge(row_ai.cells[col_idx])
                set_cell_text(merged_cell, basic_data.get(field_key, ''), size_pt=8.5, color_hex='1A1A1A', align=WD_ALIGN_PARAGRAPH.CENTER)
            start_idx = 2

        for idx in range(start_idx, min(len(standard_rows), 5)):
            row_data = standard_rows[idx]
            row = t2.rows[idx + 1]
            is_checked = bool(row_data.get('checked'))
            set_cell_text(row.cells[1], row_data.get('config_text', ''), size_pt=8.0, color_hex='1A1A1A', align=WD_ALIGN_PARAGRAPH.LEFT)
            if is_checked:
                set_cell_text(row.cells[2], row_data.get('qty_text', ''), size_pt=8.5, color_hex='1A1A1A', align=WD_ALIGN_PARAGRAPH.CENTER)
                set_cell_text(row.cells[3], row_data.get('years_text', ''), size_pt=8.5, color_hex='1A1A1A', align=WD_ALIGN_PARAGRAPH.CENTER)
                set_cell_text(row.cells[4], row_data.get('unit_price_text', ''), size_pt=8.5, color_hex='1A1A1A', align=WD_ALIGN_PARAGRAPH.CENTER)
                set_cell_text(row.cells[5], row_data.get('amount_text', ''), size_pt=8.5, color_hex='1A1A1A', align=WD_ALIGN_PARAGRAPH.CENTER)

        # 若有附加产品行，克隆未合并前的样本行 XML 插入总计行之前，保持完全相同的字体字号
        if extra_rows:
            total_tr = t2.rows[-1]._tr
            for row_data in extra_rows:
                new_tr = copy.deepcopy(clean_sample_tr)
                total_tr.addprevious(new_tr)
                new_row = t2.rows[-2]
                set_cell_text(new_row.cells[0], row_data.get('category', ''), size_pt=8.5, bold=True, color_hex='1A1A1A', align=WD_ALIGN_PARAGRAPH.CENTER)
                set_cell_text(new_row.cells[1], row_data.get('config_text', ''), size_pt=8.0, color_hex='1A1A1A', align=WD_ALIGN_PARAGRAPH.LEFT)
                set_cell_text(new_row.cells[2], row_data.get('qty_text', ''), size_pt=8.5, color_hex='1A1A1A', align=WD_ALIGN_PARAGRAPH.CENTER)
                set_cell_text(new_row.cells[3], row_data.get('years_text', ''), size_pt=8.5, color_hex='1A1A1A', align=WD_ALIGN_PARAGRAPH.CENTER)
                set_cell_text(new_row.cells[4], row_data.get('unit_price_text', ''), size_pt=8.5, color_hex='1A1A1A', align=WD_ALIGN_PARAGRAPH.CENTER)
                set_cell_text(new_row.cells[5], row_data.get('amount_text', ''), size_pt=8.5, color_hex='1A1A1A', align=WD_ALIGN_PARAGRAPH.CENTER)

        # 更新最后一行：合同总金额（原模板 8.5pt #1A1A1A 左对齐，不重复追加“元整”）
        total_row = t2.rows[-1]
        total_cell = total_row.cells[1]
        p = total_cell.paragraphs[0]
        for extra_p in total_cell.paragraphs[1:]:
            extra_p._element.getparent().remove(extra_p._element)
        clear_paragraph_content(p)
        p.alignment = WD_ALIGN_PARAGRAPH.LEFT

        r1 = p.add_run('人民币（小写）：¥ ')
        apply_run_style(r1, size_pt=8.5, bold=False, color_hex='1A1A1A')
        r2 = p.add_run(f" {data.get('total_amount_str', '0')} ")
        apply_run_style(r2, size_pt=8.5, bold=False, color_hex='1A1A1A', underline=True)
        r3 = p.add_run(' 元   （大写）：')
        apply_run_style(r3, size_pt=8.5, bold=False, color_hex='1A1A1A')
        r4 = p.add_run(f" {data.get('total_amount_rmb', '零元整')} ")
        apply_run_style(r4, size_pt=8.5, bold=False, color_hex='1A1A1A', underline=True)

    # 4. 第 1.3 条 服务有效期限（严格对齐新版模板文案与无下划线样式）
    start_str = format_date_parts(data.get('start_date')) or '______ 年 ____ 月 ____ 日'
    end_str = format_date_parts(data.get('end_date')) or '______ 年 ____ 月 ____ 日'
    for p in doc.paragraphs:
        if p.text.strip().startswith('1.3 服务有效期限'):
            clear_paragraph_content(p)
            rb = p.add_run('1.3 服务有效期限：')
            apply_run_style(rb, size_pt=8.5, bold=True, color_hex='1A1A1A')
            rt = p.add_run(
                f'本协议服务有效期自 {start_str}起至 {end_str}止。协议期满前 30 日，双方协商续约事宜；若甲方在期满前完成下一周期续费的，本协议按续费周期顺延生效；期满未续费的，乙方有权暂停或终止软件服务。'
            )
            apply_run_style(rt, size_pt=8.5, bold=False, color_hex='333333', underline=False)
            break

    # 5. 第八条 特别约定 T3（与第 3–7 条正文一致：9.0pt #333333 行距 1.35）
    if len(doc.tables) >= 4:
        t3 = doc.tables[3]
        special_terms = (data.get('special_terms') or '').strip()
        if special_terms:
            cell = t3.cell(1, 0)
            for extra_p in cell.paragraphs[1:]:
                extra_p._element.getparent().remove(extra_p._element)
            lines = special_terms.splitlines()
            p0 = cell.paragraphs[0]
            clear_paragraph_content(p0)
            for i, line in enumerate(lines):
                target_p = p0 if i == 0 else cell.add_paragraph()
                target_p.paragraph_format.space_before = Pt(1)
                target_p.paragraph_format.space_after = Pt(2)
                target_p.paragraph_format.line_spacing = 1.35
                run = target_p.add_run(line)
                apply_run_style(run, size_pt=9.0, bold=False, color_hex='333333')

    # 6. 签章栏 T4（原模板：9.5pt #1A1A1A 左对齐）
    if len(doc.tables) >= 5:
        t4 = doc.tables[4]
        signed_str = format_date_parts(data.get('signed_date'))
        if signed_str:
            set_cell_text(t4.cell(3, 0), f'签约日期：{signed_str}', size_pt=9.5, color_hex='1A1A1A', align=WD_ALIGN_PARAGRAPH.LEFT)
            set_cell_text(t4.cell(3, 1), f'签约日期：{signed_str}', size_pt=9.5, color_hex='1A1A1A', align=WD_ALIGN_PARAGRAPH.LEFT)

    doc.save(output_path)


def main():
    if len(sys.argv) != 4:
        print('Usage: generate-contract-docx.py <template_docx> <payload_json> <output_docx>', file=sys.stderr)
        sys.exit(1)
    fill_contract_docx(sys.argv[1], sys.argv[2], sys.argv[3])


if __name__ == '__main__':
    main()
