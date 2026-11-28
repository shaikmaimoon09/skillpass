@echo off
cd /d c:\Resumes\NEX\skillpass
git add -A
git commit -F .git\COMMIT_MSG.txt
if errorlevel 1 exit /b 1
git remote remove origin 2>nul
git remote add origin https://github.com/shaikmaimoon09/skillpass.git
git push -u origin main
git status -sb
git log -1 --oneline
echo DONE
