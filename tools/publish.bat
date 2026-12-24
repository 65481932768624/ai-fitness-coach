@echo off
setlocal enabledelayedexpansion
cd /d "%~dp0.."

echo [publish] repo   : %CD%
echo [publish] branch : main

git rev-parse --abbrev-ref HEAD >nul 2>&1
if errorlevel 1 (
  echo [publish] ERROR: not a git repository
  exit /b 2
)

if /i "%~1"=="--dry" (
  echo [publish] DRY RUN - no commit, no push
  git --no-pager status --short
  exit /b 0
)

git add -A

git diff --cached --quiet
if not errorlevel 1 (
  echo [publish] no staged changes, nothing to commit
  goto push
)

git commit -m "chore(publish): auto commit" 
if errorlevel 1 (
  echo [publish] ERROR: commit failed
  exit /b 3
)

:push
git push origin main
if errorlevel 1 (
  echo [publish] ERROR: push failed
  exit /b 4
)

echo [publish] OK - pushed to origin/main
exit /b 0
