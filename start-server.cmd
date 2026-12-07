@echo off
title Machine Vaidya - Development Server
cd /d "%~dp0"
echo Machine Vaidya development server
echo Keep this window open while using the project.
echo Open http://localhost:51873 in your browser.
echo.
"C:\Python313\python.exe" -u server.py --port 51873
echo.
echo Server stopped. Press any key to close this window.
pause >nul
