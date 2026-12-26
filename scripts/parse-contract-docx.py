#!/usr/bin/env python3
"""
解析官方《智算通软件用户服务协议》Word (.docx) 文件，输出 UTF-8 JSON。
兼容：
1. 标准 5 行产品表 + 附加行
2. AI 尝鲜版纵向合并行（基础财税服务 + AI 增值功能合并 2~5 列）
3. 中途增购按月折算（"X 个月"）
4. 非标准模板自动输出 is_standard_template=false 与 raw_text 供 AI 文本提取兜底

用法:
  python3 scripts/parse-contract-docx.py <docx_path>
"""
import json
import re
import sys
import docx
from docx.oxml.ns import qn

CHECKED_SYMBOLS = ('☑', '✓', '√', '■', '✔', '☒', '●')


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

    for p_pr in list(body.iter(p_pr_tag)):
        r_pr = p_pr.find(r_pr_tag)
        if r_pr is not None:
            for ins in list(r_pr.findall(ins_tag)):
                r_pr.remove(ins)

    for d in list(body.iter(del_tag)):
        parent = d.getparent()
        if parent is not None:
            parent.remove(d)

    for ins in reversed(list(body.iter(ins_tag))):
        parent = ins.getparent()
        if parent is None:
            continue
        for child in list(ins):
            ins.addprevious(child)
        parent.remove(ins)

    for tag in (
        qn('w:pPrChange'),
        qn('w:rPrChange'),
        qn('w:tblGridChange'),
        qn('w:tblPrChange'),
        qn('w:tcPrChange'),
        qn('w:trPrChange'),
        qn('w:sectPrChange'),
    ):
        for el in list(body.iter(tag)):
            parent = el.getparent()
            if parent is not None:
                parent.remove(el)


def clean_text(raw: str) -> str:
    if not raw:
        return ''
    s = raw.replace('\u00A0', ' ').replace('\u2060', '').replace('\u3000', ' ')
    return s.strip()


def clean_contract_no(raw: str):
    s = clean_text(raw)
    # 去掉纯下划线占位与首尾下划线/冒号
    s = re.sub(r'^[_＿\s:：]+|[_＿\s]+$', '', s)
    s = s.replace('_', '').replace('＿', '').strip()
    if not s or len(s) < 3:
        return None
    return s


def parse_date_cn(raw: str):
    if not raw:
        return None
    s = clean_text(raw)
    m = re.search(r'(\d{4})\s*[年/\-\.]\s*(\d{1,2})\s*[月/\-\.]\s*(\d{1,2})\s*日?', s)
    if not m:
        return None
    year, month, day = int(m.group(1)), int(m.group(2)), int(m.group(3))
    if not (1990 <= year <= 2100 and 1 <= month <= 12 and 1 <= day <= 31):
        return None
    return f'{year:04d}-{month:02d}-{day:02d}'


def parse_number(raw: str):
    if not raw:
        return None
    s = clean_text(raw).replace(',', '').replace('，', '').replace('¥', '').replace('￥', '').replace('元', '')
    m = re.search(r'-?\d+(?:\.\d+)?', s)
    if not m:
        return None
    try:
        val = float(m.group(0))
        return round(val, 2) if val >= 0 else None
    except ValueError:
        return None


def parse_qty(raw: str):
    val = parse_number(raw)
    if val is None or val <= 0:
        return None
    return int(round(val))


def parse_period(raw: str):
    s = clean_text(raw)
    if not s:
        return ('yearly', None, None, False)
    if '一次性' in s or '买断' in s:
        return ('one_time', None, None, False)
    m_month = re.search(r'(\d+(?:\.\d+)?)\s*个?\s*月', s)
    if m_month:
        months = max(1, int(round(float(m_month.group(1)))))
        return ('yearly', None, months, True)
    m_year = re.search(r'(\d+(?:\.\d+)?)\s*年', s)
    if m_year:
        years = float(m_year.group(1))
        if years > 0:
            years = int(years) if years.is_integer() else round(years, 2)
            return ('yearly', years, None, False)
    return ('yearly', None, None, False)


def option_is_checked(config_text: str, option_label: str) -> bool:
    """判断配置列中某个选项前是否带有勾选符号（如 ☑做账报税）。"""
    sym_group = ''.join(re.escape(c) for c in CHECKED_SYMBOLS)
    pattern = rf'[{sym_group}]\s*{re.escape(option_label)}'
    return bool(re.search(pattern, config_text))


def has_any_check(config_text: str) -> bool:
    return any(sym in config_text for sym in CHECKED_SYMBOLS)


def collect_raw_text(doc) -> str:
    lines = []
    for p in doc.paragraphs:
        t = clean_text(p.text)
        if t:
            lines.append(t)
    for tbl in doc.tables:
        for row in tbl.rows:
            cells = []
            seen = set()
            for c in row.cells:
                if c._tc in seen:
                    continue
                seen.add(c._tc)
                cells.append(clean_text(c.text).replace('\n', ' / '))
            if any(cells):
                lines.append(' | '.join(cells))
    return '\n'.join(lines)


def detect_standard_template(doc, raw_text: str) -> bool:
    has_title = '智算通' in raw_text and ('用户服务协议' in raw_text or '基础财税服务' in raw_text)
    if len(doc.tables) < 3:
        return False
    t1_text = ' '.join(clean_text(c.text) for r in doc.tables[1].rows for c in r.cells)
    t2_text = ' '.join(clean_text(c.text) for r in doc.tables[2].rows for c in r.cells)
    has_party = ('甲方' in t1_text) and ('乙方' in t1_text)
    has_prod = ('基础财税' in t2_text or '智蜂小程序' in t2_text or '合同总金额' in t2_text)
    return bool((has_title and has_prod) or (has_party and has_prod))


def map_extra_row_sku(category: str, config: str):
    text = f'{category} {config}'.replace(' ', '').lower()
    if '尝鲜' in text:
        if '5户' in text or '5' in text and '2' not in text:
            return ('ai_trial_5', '包', 'yearly')
        return ('ai_trial_2', '包', 'yearly')
    if 'c端' in text or '自用' in text:
        if '小程序' in text:
            return ('c_end_ai_miniapp', '户', 'yearly')
        if 'ai' in text:
            return ('c_end_ai', '户', 'yearly')
        return ('c_end_basic', '户', 'yearly')
    if '代账机构管理' in text or '机构管理系统' in text:
        if '一次性' in text or '免维护' in text:
            return ('agency_mgmt_system', '套', 'one_time')
        if '维护' in text:
            return ('agency_mgmt_maintenance', '套', 'yearly')
        return ('agency_mgmt_system', '套', 'one_time')
    if '做账报税' in text:
        return ('basic_tax_bookkeeping_filing', '户', 'yearly')
    if '仅做账' in text:
        return ('basic_tax_bookkeeping_only', '户', 'yearly')
    if '仅报税' in text:
        return ('basic_tax_filing_only', '户', 'yearly')
    if 'ai增值' in text:
        return ('ai_addon_enable', '户', 'yearly')
    if '小程序' in text:
        if '独立' in text or '私有' in text:
            return ('zhifeng_miniapp_private', '套', 'one_time')
        return ('zhifeng_miniapp_std', '套', 'one_time')
    if '账查查' in text or '查账通' in text:
        return ('zcc_risk_check', '户', 'yearly')
    if 'ai开票' in text or '批量开票' in text:
        return ('ai_invoice_batch', '户', 'yearly')
    return (None, None, None)


def parse_contract_docx(docx_path: str) -> dict:
    doc = docx.Document(docx_path)
    accept_all_revisions(doc)
    raw_text = collect_raw_text(doc)
    is_std = detect_standard_template(doc, raw_text)

    if not is_std:
        return {
            'is_standard_template': False,
            'raw_text': raw_text,
            'parsed': None,
        }

    contract_no = None
    signed_date = None
    start_date = None
    end_date = None
    party_a = {'company_name': None, 'contact_name': None, 'contact_phone': None}
    party_b = {'company_name': None, 'contact_name': None, 'contact_phone': None}
    items = []
    total_amount = None
    total_amount_rmb = None
    special_terms = None

    # T0: 封面表
    if len(doc.tables) >= 1:
        t0 = doc.tables[0]
        for row in t0.rows:
            label = clean_text(row.cells[0].text) if len(row.cells) >= 1 else ''
            val = clean_text(row.cells[1].text) if len(row.cells) >= 2 else ''
            if '合同编号' in label or '编号' in label:
                contract_no = clean_contract_no(val)
            elif '日期' in label:
                signed_date = parse_date_cn(val) or signed_date

    # T1: 甲乙双方基本信息表
    if len(doc.tables) >= 2:
        t1 = doc.tables[1]
        for row in t1.rows:
            if len(row.cells) < 2:
                continue
            c0 = clean_text(row.cells[0].text)
            c1 = clean_text(row.cells[1].text)
            c2 = clean_text(row.cells[2].text) if len(row.cells) >= 3 else ''
            c3 = clean_text(row.cells[3].text) if len(row.cells) >= 4 else ''
            if '甲方' in c0 and ('名称' in c0 or '公司' in c0 or '单位' in c0 or c0 == '甲方'):
                party_a['company_name'] = c1 or None
            elif '甲方' in c0 and '联系' in c0:
                party_a['contact_name'] = c1 or None
                if '电话' in c2 or '手机' in c2:
                    party_a['contact_phone'] = c3 or None
            elif '乙方' in c0 and ('名称' in c0 or '公司' in c0 or '单位' in c0 or c0 == '乙方'):
                party_b['company_name'] = c1 or None
            elif '乙方' in c0 and '联系' in c0:
                party_b['contact_name'] = c1 or None
                if '电话' in c2 or '手机' in c2:
                    party_b['contact_phone'] = c3 or None

        # 兼容固定 4 行布局（标签文案微调时按位置兜底）
        if len(t1.rows) >= 4 and len(t1.rows[1].cells) >= 4:
            if not party_a['company_name']:
                party_a['company_name'] = clean_text(t1.rows[0].cells[1].text) or None
            if not party_a['contact_name']:
                party_a['contact_name'] = clean_text(t1.rows[1].cells[1].text) or None
            if not party_a['contact_phone']:
                party_a['contact_phone'] = clean_text(t1.rows[1].cells[3].text) or None
            if not party_b['company_name']:
                party_b['company_name'] = clean_text(t1.rows[2].cells[1].text) or None
            if not party_b['contact_name']:
                party_b['contact_name'] = clean_text(t1.rows[3].cells[1].text) or None
            if not party_b['contact_phone']:
                party_b['contact_phone'] = clean_text(t1.rows[3].cells[3].text) or None

    # T2: 第 1.1 条采购明细表
    if len(doc.tables) >= 3:
        t2 = doc.tables[2]
        rows = t2.rows
        skip_row_indices = set()

        # 先检查是否存在「AI 尝鲜版」纵向合并行（row[1] 与 row[2] 共享第 2~5 列的 <w:tc>）
        if len(rows) >= 4 and len(rows[1].cells) >= 6 and len(rows[2].cells) >= 6:
            r1 = rows[1]
            r2 = rows[2]
            r1_cat = clean_text(r1.cells[0].text)
            r2_cat = clean_text(r2.cells[0].text)
            r2_cfg = clean_text(r2.cells[1].text)
            is_merged = (r1.cells[2]._tc is r2.cells[2]._tc) or (r1.cells[5]._tc is r2.cells[5]._tc)
            if is_merged and ('基础财税' in r1_cat or 'AI' in r2_cat) and '尝鲜' in r2_cfg:
                qty_raw = clean_text(r1.cells[2].text)
                period_raw = clean_text(r1.cells[3].text)
                unit_price_raw = clean_text(r1.cells[4].text)
                amount_raw = clean_text(r1.cells[5].text)

                households = parse_qty(qty_raw) or 2
                billing_mode, years, billing_months, is_addon = parse_period(period_raw)
                eff_years = years if years is not None else 1
                per_household_price = parse_number(unit_price_raw)
                amount = parse_number(amount_raw)

                if households % 5 == 0:
                    sku_code = 'ai_trial_5'
                    pack_qty = max(1, households // 5)
                    pack_size = 5
                elif households % 2 == 0:
                    sku_code = 'ai_trial_2'
                    pack_qty = max(1, households // 2)
                    pack_size = 2
                else:
                    sku_code = 'ai_trial_5' if households >= 5 else 'ai_trial_2'
                    pack_qty = 1
                    pack_size = households

                if amount is None and per_household_price is not None:
                    amount = round(per_household_price * households * eff_years, 2)
                if amount is None:
                    amount = 680.0 if sku_code == 'ai_trial_5' else 298.0
                pack_unit_price = round(amount / (pack_qty * eff_years), 2) if pack_qty * eff_years > 0 else round(
                    (per_household_price or 0) * pack_size, 2
                )

                items.append({
                    'sku_code': sku_code,
                    'raw_category': 'AI 增值功能',
                    'raw_config': f'AI尝鲜版（{households}户）',
                    'unit': '包',
                    'billing_mode': 'yearly',
                    'qty': pack_qty,
                    'years': eff_years if billing_months is None else None,
                    'billing_months': billing_months,
                    'is_addon': is_addon,
                    'unit_price': pack_unit_price,
                    'amount': round(amount, 2),
                    'needs_manual_mapping': False,
                })
                skip_row_indices.update({1, 2})

        # 遍历全部数据行（跳过表头第 0 行）
        for idx in range(1, len(rows)):
            if idx in skip_row_indices:
                continue
            row = rows[idx]
            if len(row.cells) < 2:
                continue
            cat = clean_text(row.cells[0].text)
            cfg = clean_text(row.cells[1].text)

            # 合同总金额行
            if '总金额' in cat or '合计' in cat or ('人民币' in cfg and '大写' in cfg):
                total_text = ' '.join(clean_text(c.text) for c in row.cells[1:])
                m_low = re.search(r'小写[^\d¥￥]*[¥￥]?\s*([\d,，]+(?:\.\d+)?)', total_text)
                if m_low:
                    total_amount = parse_number(m_low.group(1))
                m_rmb = re.search(r'大写[^：:]*[：:]\s*([^\s_＿（(]+)', total_text)
                if m_rmb:
                    rmb = clean_text(m_rmb.group(1))
                    if rmb and rmb not in ('元整', '零'):
                        total_amount_rmb = rmb
                continue

            if len(row.cells) < 6:
                continue
            qty_raw = clean_text(row.cells[2].text)
            period_raw = clean_text(row.cells[3].text)
            price_raw = clean_text(row.cells[4].text)
            amount_raw = clean_text(row.cells[5].text)

            qty = parse_qty(qty_raw)
            unit_price = parse_number(price_raw)
            amount = parse_number(amount_raw)
            checked = has_any_check(cfg)

            # 未勾选且无任何数值 -> 跳过空模板行
            if not checked and qty is None and unit_price is None and amount is None:
                continue

            billing_mode, years, billing_months, is_addon = parse_period(period_raw)
            sku_code = None
            unit = None
            needs_mapping = False

            cat_nospace = cat.replace(' ', '').lower()
            if '基础财税' in cat_nospace:
                unit = '户'
                if option_is_checked(cfg, '仅做账'):
                    sku_code = 'basic_tax_bookkeeping_only'
                elif option_is_checked(cfg, '仅报税'):
                    sku_code = 'basic_tax_filing_only'
                elif option_is_checked(cfg, '做账报税'):
                    sku_code = 'basic_tax_bookkeeping_filing'
                else:
                    sku_code = 'basic_tax_bookkeeping_filing'
            elif 'ai增值' in cat_nospace or ('ai' in cat_nospace and '增值' in cat_nospace):
                if '尝鲜' in cfg:
                    h = qty or 2
                    sku_code = 'ai_trial_5' if h >= 5 and h % 5 == 0 else 'ai_trial_2'
                    unit = '包'
                    pack_size = 5 if sku_code == 'ai_trial_5' else 2
                    qty = max(1, h // pack_size) if h >= pack_size else 1
                    if unit_price is not None and h >= pack_size:
                        unit_price = round(unit_price * pack_size, 2)
                else:
                    sku_code = 'ai_addon_enable'
                    unit = '户'
            elif '智蜂小程序' in cat_nospace or '小程序' in cat_nospace:
                unit = '套'
                billing_mode = 'one_time'
                years = None
                billing_months = None
                is_addon = False
                if option_is_checked(cfg, '独立部署版') or option_is_checked(cfg, '独立部署'):
                    sku_code = 'zhifeng_miniapp_private'
                elif option_is_checked(cfg, '标准版'):
                    sku_code = 'zhifeng_miniapp_std'
                else:
                    sku_code = 'zhifeng_miniapp_std'
            elif '账查查' in cat_nospace or '查账通' in cat_nospace:
                sku_code = 'zcc_risk_check'
                unit = '户'
            elif 'ai开票' in cat_nospace or ('开票' in cat_nospace and 'ai' in cat_nospace):
                sku_code = 'ai_invoice_batch'
                unit = '户'
            else:
                mapped_sku, mapped_unit, mapped_mode = map_extra_row_sku(cat, cfg)
                sku_code = mapped_sku
                unit = mapped_unit or ('套' if '套' in qty_raw else '包' if '包' in qty_raw else '户')
                if mapped_mode == 'one_time':
                    billing_mode = 'one_time'
                    years = None
                    billing_months = None
                    is_addon = False
                if sku_code is None:
                    needs_mapping = True

            eff_qty = qty if qty is not None else 1
            eff_price = unit_price if unit_price is not None else 0.0
            if billing_mode == 'one_time':
                eff_years = None
                eff_months = None
                computed_amount = round(eff_qty * eff_price, 2)
            elif billing_months is not None:
                eff_years = None
                eff_months = billing_months
                computed_amount = round((eff_price / 12.0) * eff_months * eff_qty, 2)
            else:
                eff_years = years if years is not None else 1
                eff_months = None
                computed_amount = round(eff_qty * eff_years * eff_price, 2)

            eff_amount = amount if amount is not None else computed_amount
            if unit_price is None and eff_amount > 0:
                if billing_mode == 'one_time':
                    eff_price = round(eff_amount / eff_qty, 2)
                elif eff_months is not None:
                    eff_price = round((eff_amount * 12.0) / (eff_qty * eff_months), 2)
                else:
                    eff_price = round(eff_amount / (eff_qty * (eff_years or 1)), 2)

            items.append({
                'sku_code': sku_code,
                'raw_category': cat or None,
                'raw_config': cfg or None,
                'unit': unit,
                'billing_mode': billing_mode,
                'qty': eff_qty,
                'years': eff_years,
                'billing_months': eff_months,
                'is_addon': bool(is_addon),
                'unit_price': eff_price,
                'amount': eff_amount,
                'needs_manual_mapping': needs_mapping,
            })

    # 正文 1.3 条服务有效期限
    for p in doc.paragraphs:
        txt = clean_text(p.text)
        if '1.3' in txt and ('有效期限' in txt or '有效期自' in txt):
            m_range = re.search(
                r'自\s*([^起]+?)\s*起\s*至\s*([^止]+?)\s*止',
                txt,
            )
            if m_range:
                start_date = parse_date_cn(m_range.group(1))
                end_date = parse_date_cn(m_range.group(2))
            break

    # T3: 第八条特别约定
    if len(doc.tables) >= 4:
        t3 = doc.tables[3]
        if len(t3.rows) >= 2:
            raw_special = '\n'.join(
                clean_text(p.text) for p in t3.cell(1, 0).paragraphs if clean_text(p.text)
            ).strip()
            if raw_special:
                special_terms = raw_special

    # T4: 签章日期兜底
    if not signed_date and len(doc.tables) >= 5:
        t4 = doc.tables[4]
        for row in t4.rows:
            for cell in row.cells:
                txt = clean_text(cell.text)
                if '签约日期' in txt:
                    d = parse_date_cn(txt)
                    if d:
                        signed_date = d
                        break
            if signed_date:
                break

    # 补充检查：若特别约定明确说明「中途新增/按月折算」，确保带 billing_months 的行标记 is_addon=True
    if special_terms and ('按月折算' in special_terms or '中途新增' in special_terms or '中途增补' in special_terms):
        for it in items:
            if it.get('billing_months') is not None and it.get('billing_mode') != 'one_time':
                it['is_addon'] = True

    return {
        'is_standard_template': True,
        'raw_text': raw_text,
        'parsed': {
            'contract_no': contract_no,
            'signed_date': signed_date,
            'start_date': start_date,
            'end_date': end_date,
            'party_a': party_a,
            'party_b': party_b,
            'items': items,
            'total_amount': total_amount,
            'total_amount_rmb': total_amount_rmb,
            'special_terms': special_terms,
        },
    }


def main():
    if len(sys.argv) != 2:
        print('Usage: parse-contract-docx.py <docx_path>', file=sys.stderr)
        sys.exit(1)
    result = parse_contract_docx(sys.argv[1])
    print(json.dumps(result, ensure_ascii=False))


if __name__ == '__main__':
    main()
