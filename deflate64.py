"""Pure-Python Deflate64 decoder for zip members (zip compression method 9).

Python's zipfile, Windows tar and .NET Framework cannot read this method. It is plain DEFLATE with a 64 KB
window, a 16-bit extra field on length code 285 and two extra distance codes. Slow compared to zlib, but only
a few rare files need it, and the result is always checked against the CRC stored in the zip."""
import struct, zlib

LEN_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 3]
LEN_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 16]
DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073,
             4097, 6145, 8193, 12289, 16385, 24577, 32769, 49153]
DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13, 14, 14]
ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15]
WINDOW = 1 << 16
FLUSH = 1 << 22


def _table(lengths):
    """Direct lookup table: low `bits` bits of the stream -> (symbol << 4) | code length."""
    bits = max(lengths)
    if bits == 0:
        return [0], 0
    count = [0] * 17
    for l in lengths:
        count[l] += 1
    count[0] = 0
    code, nxt = 0, [0] * 17
    for b in range(1, 17):
        code = (code + count[b - 1]) << 1
        nxt[b] = code
    size = 1 << bits
    table = [0] * size
    for sym, l in enumerate(lengths):
        if not l:
            continue
        c = nxt[l]
        nxt[l] += 1
        rev = int(format(c, f"0{l}b")[::-1], 2)
        v = (sym << 4) | l
        for i in range(rev, size, 1 << l):
            table[i] = v
    return table, bits


FIXED_LIT = _table([8] * 144 + [9] * 112 + [7] * 24 + [8] * 8)
FIXED_DIST = _table([5] * 32)


def inflate64(data, out):
    """Decode raw Deflate64 `data`, writing to the binary file `out`. Returns (bytes written, crc32)."""
    pos, buf, cnt = 0, 0, 0
    n = len(data)
    o = bytearray()
    total = crc = 0

    def need(k):
        nonlocal pos, buf, cnt
        while cnt < k:
            if pos > n + 12:
                raise ValueError("truncated data")
            chunk = data[pos:pos + 6]
            buf |= int.from_bytes(chunk, "little") << cnt
            cnt += 8 * max(len(chunk), 1)
            pos += 6

    def take(k):
        nonlocal buf, cnt
        need(k)
        v = buf & ((1 << k) - 1)
        buf >>= k
        cnt -= k
        return v

    last = 0
    while not last:
        last = take(1)
        kind = take(2)
        if kind == 0:
            drop = cnt & 7
            buf >>= drop
            cnt -= drop
            ln = take(16)
            take(16)
            for _ in range(ln):
                o.append(take(8))
        elif kind == 3:
            raise ValueError("bad deflate64 block")
        else:
            if kind == 1:
                lit, lbits = FIXED_LIT
                dist, dbits = FIXED_DIST
            else:
                hlit, hdist, hclen = take(5) + 257, take(5) + 1, take(4) + 4
                cl = [0] * 19
                for i in range(hclen):
                    cl[ORDER[i]] = take(3)
                ct, cb = _table(cl)
                lens = []
                while len(lens) < hlit + hdist:
                    need(cb)
                    e = ct[buf & ((1 << cb) - 1)]
                    l = e & 15
                    if not l:
                        raise ValueError("bad code lengths")
                    buf >>= l
                    cnt -= l
                    s = e >> 4
                    if s < 16:
                        lens.append(s)
                    elif s == 16:
                        lens += [lens[-1]] * (3 + take(2))
                    elif s == 17:
                        lens += [0] * (3 + take(3))
                    else:
                        lens += [0] * (11 + take(7))
                lit, lbits = _table(lens[:hlit])
                dist, dbits = _table(lens[hlit:])
            lmask, dmask = (1 << lbits) - 1, (1 << dbits) - 1
            while True:
                if cnt < 48:
                    if pos > n + 12:   # zero padding would otherwise decode forever
                        raise ValueError("truncated data")
                    chunk = data[pos:pos + 6]
                    buf |= int.from_bytes(chunk, "little") << cnt
                    cnt += 48
                    pos += 6
                e = lit[buf & lmask]
                l = e & 15
                if not l:
                    raise ValueError("bad literal code")
                buf >>= l
                cnt -= l
                s = e >> 4
                if s < 256:
                    o.append(s)
                    continue
                if s == 256:
                    break
                s -= 257
                x = LEN_EXTRA[s]
                length = LEN_BASE[s]
                if x:
                    length += buf & ((1 << x) - 1)
                    buf >>= x
                    cnt -= x
                if cnt < 32:
                    chunk = data[pos:pos + 6]
                    buf |= int.from_bytes(chunk, "little") << cnt
                    cnt += 48
                    pos += 6
                e = dist[buf & dmask]
                l = e & 15
                if not l:
                    raise ValueError("bad distance code")
                buf >>= l
                cnt -= l
                s = e >> 4
                x = DIST_EXTRA[s]
                d = DIST_BASE[s]
                if x:
                    d += buf & ((1 << x) - 1)
                    buf >>= x
                    cnt -= x
                start = len(o) - d
                if start < 0:
                    raise ValueError("distance too far back")
                if d >= length:
                    o += o[start:start + length]
                else:
                    seg = o[start:]
                    o += (seg * (length // d + 1))[:length]
                if len(o) > FLUSH + WINDOW:
                    w = len(o) - WINDOW
                    block = bytes(o[:w])
                    out.write(block)
                    crc = zlib.crc32(block, crc)
                    total += w
                    del o[:w]
    block = bytes(o)
    out.write(block)
    return total + len(block), zlib.crc32(block, crc)


def extract_member(zip_path, info, dest):
    """Extract one Deflate64 ZipInfo to dest, verifying size and CRC."""
    with open(zip_path, "rb") as f:
        f.seek(info.header_offset)
        h = f.read(30)
        if h[:4] != b"PK\x03\x04":
            raise ValueError("bad zip local header")
        name_len, extra_len = struct.unpack("<HH", h[26:30])
        f.seek(info.header_offset + 30 + name_len + extra_len)
        data = f.read(info.compress_size)
    with open(dest, "wb") as out:
        size, crc = inflate64(data, out)
    if size != info.file_size or crc != info.CRC:
        raise ValueError(f"deflate64 check failed for {info.filename}")
