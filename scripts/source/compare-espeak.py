"""Compares a rebuilt eSpeak NG engine with the shipped one, file by file."""
import difflib, hashlib, re, sys

built_js, built_data, package_js, shipped_js, shipped_data = sys.argv[1:6]
read = lambda name: open(name, "rb").read()
sha = lambda data: hashlib.sha256(data).hexdigest()


def packed(js, data):
    entries = re.findall(rb'"?filename"?:\s*"([^"]+)",\s*"?start"?:\s*(\d+),\s*"?end"?:\s*(\d+)', js)
    return {name.decode(): data[int(a):int(b)] for name, a, b in entries}


mine, theirs = packed(read(built_js), read(built_data)), packed(read(shipped_js), read(shipped_data))
same = [n for n in theirs if mine.get(n) == theirs[n]]
print(f"language data: {len(same)} of {len(theirs)} files identical; only in the rebuild: {sorted(set(mine) - set(theirs))}")
for name in sorted(set(theirs) - set(same)):
    print("  differs:", name, len(theirs[name]), "shipped,", len(mine.get(name, b"")), "rebuilt")


def pieces(js):
    return re.split(r"(?<=[;{},])", js.decode("utf8", "replace"))


def compare(title, a, b):
    x, y = pieces(read(a)), pieces(read(b))
    changes = [op for op in difflib.SequenceMatcher(None, x, y, autojunk=False).get_opcodes() if op[0] != "equal"] if x != y else []
    print(f"{title}: {'identical' if read(a) == read(b) else str(len(changes)) + ' places differ'} ({sha(read(a))[:16]} / {sha(read(b))[:16]})")
    for op, i1, i2, j1, j2 in changes[:12]:
        print("   -", "".join(x[i1:i2])[:300].replace("\n", " "))
        print("   +", "".join(y[j1:j2])[:300].replace("\n", " "))


compare("engine, rebuild against package 0.3.3", built_js, package_js)
compare("engine, package 0.3.3 against the shipped 0.3.5", package_js, shipped_js)
