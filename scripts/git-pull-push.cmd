@echo off
cd /d c:\Resumes\NEX\skillpass
git fetch origin
git pull origin main --allow-unrelated-histories --no-edit
if errorlevel 1 (
  echo Pull had conflicts or failed - attempting merge commit
  git commit -m "Merge remote main with local SkillPass"
)
git push -u origin main
if errorlevel 1 exit /b 1
git status -sb
git log --oneline -5
echo PUSH_OK
