#!/usr/bin/env python3
"""Compare editable Ieum documents locally, without copying paths or content to the report.

python3 scripts/check-roundtrip.py original.pptx reopened.pptx [--changes changes.json]
Changes are an array of {"before":"unique original text","after":"expected text"}.
To change an empty cell or disambiguate a text, also supply "cell":[table,row,column]
using one-based indexes in document order (count visible cells, not merged spans).
Create the changes file locally, away from source control, with the test values only.
This checks editable body text and table cells, NOT rendering, fonts or the host app.
"""

import argparse
import json
import posixpath
import re
import sys
import unicodedata
import zipfile
from pathlib import Path
from xml.etree import ElementTree as ET

MIB = 1024 * 1024
WORD = '{http://schemas.openxmlformats.org/wordprocessingml/2006/main}'
HANGUL = '{http://www.hancom.co.kr/hwpml/2011/paragraph}'
DRAW = '{http://schemas.openxmlformats.org/drawingml/2006/main}'
PRESENT = '{http://schemas.openxmlformats.org/presentationml/2006/main}'
RID = '{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id'


def require(condition):
    if not condition:
        raise ValueError()


def normal(value):
    # Ignore line layout, run boundaries and repeated spaces but preserve
    # punctuation, digits and word boundaries. Do not fold case or numbers.
    return ' '.join(unicodedata.normalize('NFC', value).split())


def parts(package, kind):
    def xml(name):
        data = package.read(name)
        require(b'<!DOCTYPE' not in data.replace(b'\x00', b'').upper())
        return ET.fromstring(data)

    if kind == 'docx':
        body = xml('word/document.xml').find(WORD + 'body')
        require(body is not None)
        return [body], WORD
    if kind == 'hwpx':
        require(package.read('mimetype') == b'application/hwp+zip')
        manifest = xml('Contents/content.hpf')
        items = {x.get('id'): x.get('href') for x in manifest.iterfind('.//{*}item')}
        names = [items[x.get('idref')] for x in manifest.iterfind('.//{*}itemref')]
        names = [name for name in names if re.fullmatch(r'Contents/section\d+\.xml', name)]
        return [xml(name) for name in names], HANGUL
    # Use the logical presentation order, including in files resaved by
    # applications which renumber slide parts independently of their order.
    deck = xml('ppt/presentation.xml')
    links = xml('ppt/_rels/presentation.xml.rels')
    targets = {x.get('Id'): x.get('Target') for x in links
               if x.get('Type', '').endswith('/slide') and x.get('TargetMode') != 'External'}
    slides = []
    for node in deck.iter(PRESENT + 'sldId'):
        path = posixpath.normpath(posixpath.join('/ppt', targets[node.get(RID)]))
        require(path.startswith('/ppt/slides/'))
        slides.append(xml(path[1:]))
    return slides, DRAW


def read_document(path, kind):
    require(path.is_file() and path.stat().st_size <= 16 * MIB)
    with zipfile.ZipFile(path) as pkg:
        entries = pkg.infolist()
        require(0 < len(entries) <= 2048 and len(set(pkg.namelist())) == len(entries))
        require(sum(i.file_size for i in entries) <= 32 * MIB)
        require(all(i.file_size <= 12 * MIB and not i.flag_bits & 1 for i in entries))
        require(pkg.testzip() is None)
        units, ns = parts(pkg, kind)
    require(units)
    layout, blocks = [], {}
    table_no = 0

    def body_text(root):
        # Skip tables in the body; they are compared at exact cell positions.
        # w:br and w:tab can be rewritten as actual breaks by other editors.
        for node in root:
            if node.tag == ns + 'tbl':
                continue
            if node.tag == ns + 't':
                yield node.text or ''
            elif node.tag in (ns + 'br', ns + 'tab', ns + 'lineBreak'):
                yield ' '
            else:
                yield from body_text(node)
                if node.tag == ns + 'p':
                    yield ' '

    for unit_index, root in enumerate(units):
        blocks[('body', unit_index)] = normal(''.join(body_text(root)))
        for table in root.iter(ns + 'tbl'):
            table_no += 1
            sizes = []
            for r, row in enumerate(table.findall(ns + 'tr'), 1):
                cells = row.findall(ns + 'tc')
                require(cells)
                sizes.append(len(cells))
                for col, cell in enumerate(cells, 1):
                    blocks[(table_no, r, col)] = normal(''.join(body_text(cell)))
            require(sizes)
            layout.append((unit_index, sizes))
    require(table_no and any(value for k, value in blocks.items() if k[0] == 'body'))
    return layout, blocks, len(units)


def apply_changes(blocks, path):
    if path is None:
        return 0
    require(path.is_file() and path.stat().st_size <= 65536)
    changes = json.loads(path.read_text(encoding='utf-8-sig'))
    require(isinstance(changes, list) and 1 <= len(changes) <= 100)
    for item in changes:
        require(isinstance(item, dict) and set(item) <= {'before', 'after', 'cell'})
        a, b = normal(item['before']), normal(item['after'])
        require(a != b)
        cell = item.get('cell')
        if cell is not None:
            require(isinstance(cell, list) and len(cell) == 3 and all(type(i) is int and i > 0 for i in cell))
            require(blocks[tuple(cell)] == a)
            blocks[tuple(cell)] = b
        else:
            require(a and sum(v.count(a) for v in blocks.values()) == 1)
            key = next(k for k, v in blocks.items() if a in v)
            blocks[key] = normal(blocks[key].replace(a, b, 1))
    return len(changes)


def check(args):
    kind = args.original.suffix.lower()[1:]
    require(kind in ('docx', 'hwpx', 'pptx') and args.reopened.suffix.lower() == '.' + kind)
    require(not args.original.samefile(args.reopened))
    first, expected, units = read_document(args.original, kind)
    edits = apply_changes(expected, args.changes)
    second, actual, after = read_document(args.reopened, kind)
    changed = [key for key in set(actual) | set(expected) if actual.get(key) != expected.get(key)]
    structure = first == second and units == after
    return dict(status='match' if structure and not changed else 'mismatch',
                format=kind, tables=len(second), structure_matches=structure,
                expected_edits=edits, changed_body_parts=sum(k[0] == 'body' for k in changed),
                changed_table_cells=sum(k[0] != 'body' for k in changed))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('original', type=Path)
    parser.add_argument('reopened', type=Path)
    parser.add_argument('--changes', type=Path)
    args = parser.parse_args()
    try:
        result = check(args)
    except Exception:
        # Malformed ZIP/XML errors can include filenames and private text.
        result = {'status': 'unverified', 'reason': '원본, 재저장 사본과 예상 변경 목록을 확인하세요.'}
    result.update(visual_layout_checked=False, native_application_verified=False)
    print(json.dumps(result, ensure_ascii=False))
    sys.exit({'match': 0, 'mismatch': 1, 'unverified': 2}[result['status']])
