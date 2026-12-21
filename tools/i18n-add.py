#!/usr/bin/env python3
"""Ajoute des traductions à assets/lang-en.js.
Fichier d'entrée : une traduction par ligne « texte français ⇒ English ».
Préfixe « V » pour une valeur par défaut de champ (V mort ⇒ death).
Usage : python3 tools/i18n-add.py i18n/fichier.txt
"""
import json, re, sys, pathlib
ROOT = pathlib.Path(__file__).resolve().parent.parent
JS = ROOT / 'assets' / 'lang-en.js'
src = JS.read_text(encoding='utf-8')
m = re.search(r'window\.SK_EN = \{ t: (\{.*?\}),\nv: (\{.*?\}), rx: \[\] \};\n', src, re.S)
t, v = json.loads(m.group(1)), json.loads(m.group(2))
n = 0
for f in sys.argv[1:]:
    for line in pathlib.Path(f).read_text(encoding='utf-8').splitlines():
        if not line.strip() or line.startswith('#'):
            continue
        k, val = line.split(' ⇒ ', 1)
        k = ' '.join(k.split()); target = t
        if k.startswith('V '):
            k = k[2:]; target = v
        target[k] = val.strip(); n += 1
new = 'window.SK_EN = { t: ' + json.dumps(t, ensure_ascii=False, indent=0) + ',\nv: ' + json.dumps(v, ensure_ascii=False, indent=0) + ', rx: [] };\n'
JS.write_text(src[:m.start()] + new + src[m.end():], encoding='utf-8')
print(n, 'traductions ajoutées ;', len(t), 'textes,', len(v), 'valeurs')
