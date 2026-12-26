#!/usr/bin/env python3
"""
PDF 文本抽取与拍照图片预处理脚本（供多模态 AI 识别使用）。
用法:
  python3 scripts/parse-contract-pdf-text.py extract-pdf <pdf_path>
  python3 scripts/parse-contract-pdf-text.py prepare-image <input_path> <output_jpeg_path> [max_dim=1800]
"""
import json
import sys


def extract_pdf(pdf_path: str) -> None:
    from pypdf import PdfReader

    reader = PdfReader(pdf_path)
    pages_text = []
    for idx, page in enumerate(reader.pages):
        try:
            txt = (page.extract_text() or '').strip()
        except Exception:
            txt = ''
        if txt:
            pages_text.append(f'--- 第 {idx + 1} 页 ---\n{txt}')
    joined = '\n\n'.join(pages_text)
    char_count = len(''.join(ch for ch in joined if not ch.isspace()))
    result = {
        'page_count': len(reader.pages),
        'text': joined,
        'char_count': char_count,
        'is_likely_scanned': char_count < 80,
    }
    print(json.dumps(result, ensure_ascii=False))


def prepare_image(input_path: str, output_jpeg_path: str, max_dim: int = 1800) -> None:
    from PIL import Image, ImageOps

    with Image.open(input_path) as img:
        img = ImageOps.exif_transpose(img)
        if img.mode in ('RGBA', 'LA', 'P'):
            bg = Image.new('RGB', img.size, (255, 255, 255))
            if img.mode == 'P':
                img = img.convert('RGBA')
            bg.paste(img, mask=img.split()[-1] if 'A' in img.mode else None)
            img = bg
        elif img.mode != 'RGB':
            img = img.convert('RGB')

        w, h = img.size
        longest = max(w, h)
        if longest > max_dim:
            scale = max_dim / float(longest)
            new_size = (max(1, int(round(w * scale))), max(1, int(round(h * scale))))
            img = img.resize(new_size, Image.Resampling.LANCZOS)

        img.save(output_jpeg_path, format='JPEG', quality=85, optimize=True)
        out_w, out_h = img.size
    print(json.dumps({'ok': True, 'width': out_w, 'height': out_h}, ensure_ascii=False))


def main():
    if len(sys.argv) < 3:
        print('Usage: parse-contract-pdf-text.py <extract-pdf|prepare-image> ...', file=sys.stderr)
        sys.exit(1)
    cmd = sys.argv[1]
    if cmd == 'extract-pdf':
        extract_pdf(sys.argv[2])
    elif cmd == 'prepare-image':
        if len(sys.argv) < 4:
            print('Usage: prepare-image <input_path> <output_jpeg_path> [max_dim]', file=sys.stderr)
            sys.exit(1)
        max_dim = int(sys.argv[4]) if len(sys.argv) >= 5 else 1800
        prepare_image(sys.argv[2], sys.argv[3], max_dim)
    else:
        print(f'Unknown command: {cmd}', file=sys.stderr)
        sys.exit(1)


if __name__ == '__main__':
    main()
