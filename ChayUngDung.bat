@echo off
chcp 65001 >nul
title Xuat Hang Pro - Local Web Server
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0server.ps1" -Port 8765
