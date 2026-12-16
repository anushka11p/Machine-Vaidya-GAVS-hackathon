@echo off
cd /d "%~dp0"
python scripts\prepare_submission.py --serve %*
pause
