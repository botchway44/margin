"""Temporary debug test for pdfread parsing."""

import zlib

from chatstore.pdfread import _objects, _page_objects, _stream


def _pdf(pages):
    n = 1
    kids = []
    content_objs = []
    for content in pages:
        content_objs.append((n, zlib.compress(content)))
        n += 1
    page_objs = []
    for cnum, _ in content_objs:
        page_objs.append(f"{n} 0 obj\n<< /Type /Page /Parent 1 0 R /Contents {cnum} 0 R >>\nendobj\n".encode())
        kids.append(f"{n} 0 R")
        n += 1
    stream_objs = [
        f"{cnum} 0 obj\n<< /Length {len(stream)} /Filter /FlateDecode >>\nstream\n".encode() + stream + b"\nendstream\nendobj\n"
        for cnum, stream in content_objs
    ]
    pages_obj = f"1 0 obj\n<< /Type /Pages /Kids [{' '.join(kids)}] /Count {len(kids)} >>\nendobj\n".encode()
    return b"%PDF-1.4\n" + b"".join(page_objs + stream_objs + [pages_obj])


def test_debug():
    raw = _pdf([b"BT /F1 12 Tf 72 720 Td (Hello world) Tj ET"])
    print("RAW:", raw[:500])
    objs = _objects(raw)
    print("OBJECTS:", sorted(objs))
    for n, o in sorted(objs.items()):
        print(n, o[:150])
    print("STREAMS:", _page_objects(objs))
    assert False