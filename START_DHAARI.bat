@echo off
setlocal EnableExtensions
 title DHAARI V3
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (echo ERROR: Install Node.js 22 LTS or newer, then retry.& goto :fail)
for /f "tokens=1 delims=.v" %%A in ('node -p "process.versions.node"') do set NODE_MAJOR=%%A
if %NODE_MAJOR% LSS 22 (echo ERROR: Node.js 22 or newer is required for node:sqlite.& node --version& goto :fail)
if not exist package.json (echo ERROR: package.json missing.& goto :fail)
echo Checking and installing project dependencies if needed...
call npm install
if errorlevel 1 goto :fail
if not exist .env (
 if exist .env.example (copy .env.example .env >nul& echo Created .env from .env.example.)
 if not exist .env (echo ERROR: .env.example missing.& goto :fail)
)
findstr /c:"replace-with-random-64-char-hex-secret" .env >nul
if not errorlevel 1 (
 for /f %%S in ('powershell -NoProfile -Command "$b=New-Object byte[] 32; $r=[Security.Cryptography.RandomNumberGenerator]::Create(); $r.GetBytes($b); [BitConverter]::ToString($b).Replace('-','').ToLowerInvariant()"') do set AUTH_SECRET=%%S
 powershell -NoProfile -Command "$p='.env'; $t=[IO.File]::ReadAllText($p); $t=$t.Replace('replace-with-random-64-char-hex-secret','%AUTH_SECRET%'); [IO.File]::WriteAllText($p,$t)"
 echo Generated persistent authentication secret in .env.
)
set DHAARI_PORT=3000
for /f "usebackq eol=# tokens=1,* delims==" %%A in (".env") do if /i "%%A"=="PORT" set DHAARI_PORT=%%B
echo Starting DHAARI at http://localhost:%DHAARI_PORT%
start "DHAARI Server" /D "%~dp0" cmd /k "npm start"
set /a ATTEMPTS=0
:waitserver
powershell -NoProfile -Command "try { $r=Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 'http://localhost:%DHAARI_PORT%/api/health'; if ($r.StatusCode -eq 200) { exit 0 } } catch {}; exit 1" >nul 2>nul
if not errorlevel 1 goto :ready
set /a ATTEMPTS+=1
if %ATTEMPTS% GEQ 45 (echo ERROR: DHAARI did not become healthy. Check the DHAARI Server window.& goto :fail)
timeout /t 1 /nobreak >nul
goto :waitserver
:ready
start "" "http://localhost:%DHAARI_PORT%"
echo DHAARI is ready. Keep the DHAARI Server window open; close it or press Ctrl+C there to stop.
pause
exit /b 0
:fail
echo Startup failed. Fix the message above. Press any key to close.
pause >nul
exit /b 1
