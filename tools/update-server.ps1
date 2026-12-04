# עדכון המשחק בשרת הלינוקס בפקודה אחת, מהמחשב (PowerShell 7):
#   1. יוצר קובץ git bundle מה-main המקומי
#   2. מעתיק אותו לשרת (scp)
#   3. בשרת: עוצר אם יש שינויים מקומיים, עושה git pull מה-bundle (רק fast-forward),
#      מפעיל את השרת ברקע אם הוא לא רץ, ובודק שהמשחק עונה ב-HTTPS
# שימוש:   .\tools\update-server.ps1            (או עם -DryRun כדי רק לראות מה ירוץ)
# חזרה אחורה: הסקריפט מדפיס את הגרסה הקודמת; בשרת:  cd ~/dunewatch && git reset --hard <הגרסה הקודמת>
param(
  [string]$Server = 'inon@192.168.1.100',
  [string]$RemoteDir = '~/dunewatch',
  [switch]$DryRun
)
$ErrorActionPreference = 'Stop'

$repo = Split-Path -Parent $PSScriptRoot
$bundle = Join-Path ([IO.Path]::GetTempPath()) 'dunewatch.bundle'

# הפקודות שירוצו בשרת (bash). נשלחות דרך stdin כדי שלא יהיו בעיות מרכאות בין PowerShell ל-bash
$remote = @'
set -euo pipefail
cd __DIR__
if [ -n "$(git status --porcelain)" ]; then
  echo "STOP: the server copy has local changes, nothing was updated:"
  git status --short
  exit 1
fi
before=$(git rev-parse --short HEAD)
git pull --ff-only ~/dunewatch.bundle main
echo "VERSION: was $before, now $(git log --oneline -1)"
if ss -Htln 'sport = :8443' | grep -q .; then
  echo "SERVER: already running (it reads files from disk, no restart needed)"
else
  mkdir -p logs
  nohup bash tools/serve-lan.sh </dev/null >logs/serve-nohup.log 2>&1 &
  sleep 3
  echo "SERVER: started in the background (log: $(pwd)/logs/serve-nohup.log)"
fi
code=$(curl -sk -o /dev/null -w '%{http_code}' https://localhost:8443/index.html || true)
echo "CHECK: https://localhost:8443/ answered HTTP $code (200 = OK)"
echo "ROLLBACK if needed: cd $(pwd) && git reset --hard $before"
'@
# bash לא מקבל CRLF של Windows, ולכן מסירים את ה-\r
$remote = ($remote -replace "`r", '').Replace('__DIR__', $RemoteDir)

$head = (git -C $repo log --oneline -1)
Write-Host "Local version: $head"
Write-Host "Target server: $Server  folder: $RemoteDir"

if ($DryRun) {
  Write-Host "[dry-run] would run: git bundle create $bundle main"
  Write-Host "[dry-run] would run: scp $bundle ${Server}:~/dunewatch.bundle"
  Write-Host "[dry-run] would run on the server:"
  Write-Host $remote
  return
}

git -C $repo bundle create $bundle main
if ($LASTEXITCODE -ne 0) { throw 'git bundle failed' }

# שם קובץ יחסי, כדי ש-scp לא יבלבל את "C:" עם שם של שרת
Push-Location (Split-Path $bundle)
try { scp (Split-Path -Leaf $bundle) "${Server}:~/dunewatch.bundle" } finally { Pop-Location }
if ($LASTEXITCODE -ne 0) { throw 'scp failed (check the server address / password)' }

$remote | ssh $Server 'bash -s'
if ($LASTEXITCODE -ne 0) { throw 'the update on the server failed - read the messages above' }

Write-Host 'Done. On the Quest: close the game tab and open https://192.168.1.100:8443/ again.'
