#!/usr/bin/env bash
# Publie la version de développement sur https://skelvo.fr/stream-beta/
# (dossier stream-beta du dépôt skelvo.github.io). Le vrai site
# skelvo.fr/skelvo-stream n'est pas touché.
#   - les pages sont marquées noindex (Google ne les référence pas) ;
#   - le bandeau « BÊTA » s'affiche en haut de chaque page ;
#   - les données locales de la bêta sont séparées (préfixe beta: dans app.js).
# Usage : tools/deploy-beta.sh "message"   (depuis la racine de skelvo-stream)
set -euo pipefail
SRC="$(cd "$(dirname "$0")/.." && pwd)"
SITE="${SITE_REPO:-$SRC/../skelvo.github.io}"
DEST="$SITE/stream-beta"
MSG="${1:-Mise à jour de la bêta}"

rm -rf "$DEST" && mkdir -p "$DEST"
( cd "$SRC" && git ls-files -z | grep -zv -e '^tools/' -e '^README.md$' -e '^worker/' -e '^docs/' | xargs -0 -I{} cp --parents {} "$DEST/" )

python3 - "$DEST" <<'PY'
import sys, pathlib, re
root = pathlib.Path(sys.argv[1])
for p in root.rglob('*.html'):
    s = p.read_text(encoding='utf-8')
    if 'name="robots"' in s:
        s = re.sub(r'<meta name="robots" content="[^"]*"\s*/?>', '<meta name="robots" content="noindex, nofollow">', s, count=1)
    else:
        s = s.replace('<head>', '<head>\n<meta name="robots" content="noindex, nofollow">', 1)
    p.write_text(s, encoding='utf-8')
PY

cd "$SITE"
git add -A stream-beta
git commit -q -m "Bêta Skelvo Stream : $MSG" || { echo "Rien à publier"; exit 0; }
git push -q origin HEAD:main
echo "Publié sur https://skelvo.fr/stream-beta/ (1 à 2 min)"
