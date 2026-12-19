#!/usr/bin/env bash
# =========================================================
# publish-pages.sh — يبني فرع gh-pages من مجلد public/ ويحدّث
# نسخة GitHub Pages اللي بتشتغل لوحدها (واجهة بس) وبتقرا البيانات
# من الـ API على السيرفر.
#
#   API_BASE="https://example.com/api" bash scripts/publish-pages.sh
#
# لو عايز ترفع على ريموت تاني: REMOTE=origin (الافتراضي) أو اسم الريموت.
# =========================================================
set -euo pipefail

if [ -z "${API_BASE:-}" ]; then
  echo "لازم تحدد API_BASE، مثال: API_BASE=\"https://example.com/api\" bash scripts/publish-pages.sh" >&2
  exit 1
fi

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
REMOTE="${REMOTE:-origin}"
# REMOTE ممكن يكون اسم ريموت في الريبو، أو عنوان كامل (git@github.com:user/repo.git)
BRANCH="${BRANCH:-gh-pages}"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

cp -R "$ROOT/public/." "$TMP/"

cat > "$TMP/js/site-config.js" <<EOF
/* =========================================================
   site-config.js — إعدادات المكان اللي الموقع بيتكلم معاه.
   النسخة دي مبنية لـ GitHub Pages: الصفحات هنا، والـ API على السيرفر.
   ========================================================= */

(function () {
  window.SITE_CONFIG = {
    apiBase: '${API_BASE}',
    adminEnabled: true,
  };
})();
EOF

# من غير .nojekyll جيت هاب بيشغّل Jekyll وبيتجاهل ملفات معينة
touch "$TMP/.nojekyll"

cd "$TMP"
git init -q -b "$BRANCH"
git add -A
git -c user.name="Soony KPI" -c user.email="noreply@users.noreply.github.com" \
  commit -q -m "نسخة GitHub Pages: الواجهة بس، والـ API على ${API_BASE}"
if [[ "$REMOTE" == *"://"* || "$REMOTE" == *"@"* ]]; then
  URL="$REMOTE"
else
  URL="$(git -C "$ROOT" remote get-url "$REMOTE")"
fi
git push --force "$URL" "$BRANCH:$BRANCH"

echo "تم تحديث فرع $BRANCH — الـ API: $API_BASE"
