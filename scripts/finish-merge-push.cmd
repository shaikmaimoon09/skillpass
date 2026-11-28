@echo off
cd /d c:\Resumes\NEX\skillpass
git add README.md
git add scripts\finish-merge-push.cmd scripts\git-pull-push.cmd 2>nul
git commit -F .git\COMMIT_MSG.txt
if errorlevel 1 (
  echo COMMIT_FAILED
  exit /b 1
)
git push -u origin main
if errorlevel 1 (
  echo PUSH_FAILED
  exit /b 1
)
git status -sb
git log --oneline -5
echo PUSH_OK
