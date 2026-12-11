@echo off
title 3Dino Web
cd /d "%~dp0web"
python -m threedino_web serve
pause
