param(
  [int]$Port = 8765,
  [switch]$NoOpenBrowser
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$LocalUrl = "http://localhost:$Port/"

$MimeTypes = @{
  ".html" = "text/html; charset=utf-8"
  ".css"  = "text/css; charset=utf-8"
  ".js"   = "application/javascript; charset=utf-8"
  ".json" = "application/json; charset=utf-8"
  ".png"  = "image/png"
  ".jpg"  = "image/jpeg"
  ".jpeg" = "image/jpeg"
  ".svg"  = "image/svg+xml"
  ".ico"  = "image/x-icon"
  ".csv"  = "text/csv; charset=utf-8"
}

# Bind to 0.0.0.0 so both this PC and smartphones on the same warehouse Wi-Fi can connect!
try {
  $Listener = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Any, $Port)
  $Listener.Start()
} catch {
  $Listener = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Loopback, $Port)
  $Listener.Start()
}

$LanIps = @()
try {
  $LanIps = [System.Net.Dns]::GetHostAddresses([System.Net.Dns]::GetHostName()) |
    Where-Object { $_.AddressFamily -eq [System.Net.Sockets.AddressFamily]::InterNetwork -and -not $_.IPAddressToString.StartsWith("127.") } |
    ForEach-Object { $_.IPAddressToString }
} catch {}

Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "  XUAT HANG PRO dang chay!" -ForegroundColor Green
Write-Host "  - Tren may tinh nay : $LocalUrl" -ForegroundColor White
foreach ($ip in $LanIps) {
  Write-Host "  - Tren DIEN THOAI (cung Wi-Fi): http://$($ip):$Port/" -ForegroundColor Yellow
}
Write-Host "  Giu cua so nay mo khi su dung. Nhan Ctrl+C de tat." -ForegroundColor Gray
Write-Host "==========================================================" -ForegroundColor Cyan

if (-not $NoOpenBrowser) {
  Start-Process $LocalUrl
}

try {
  while ($true) {
    $Client = $Listener.AcceptTcpClient()
    try {
      $Stream = $Client.GetStream()
      $Reader = New-Object System.IO.StreamReader($Stream, [System.Text.Encoding]::ASCII, $false, 1024, $true)
      $RequestLine = $Reader.ReadLine()

      if (-not [string]::IsNullOrWhiteSpace($RequestLine)) {
        while ($true) {
          $HeaderLine = $Reader.ReadLine()
          if ([string]::IsNullOrEmpty($HeaderLine)) { break }
        }

        $Parts = $RequestLine.Split(" ")
        $RawUrl = if ($Parts.Length -ge 2) { $Parts[1] } else { "/" }
        $CleanPath = ($RawUrl -split "\?")[0]
        $CleanPath = [System.Uri]::UnescapeDataString($CleanPath).TrimStart("/")
        if ([string]::IsNullOrWhiteSpace($CleanPath)) {
          $CleanPath = "index.html"
        }

        $SafeRel = ($CleanPath -replace "/", "\") -replace "\.\.", ""
        $FilePath = Join-Path $Root $SafeRel

        if ((Test-Path $FilePath) -and -not (Get-Item $FilePath).PSIsContainer) {
          $Ext = [System.IO.Path]::GetExtension($FilePath).ToLower()
          $ContentType = if ($MimeTypes.ContainsKey($Ext)) { $MimeTypes[$Ext] } else { "application/octet-stream" }
          $Body = [System.IO.File]::ReadAllBytes($FilePath)
          $Header = "HTTP/1.1 200 OK`r`nContent-Type: $ContentType`r`nContent-Length: $($Body.Length)`r`nCache-Control: no-cache`r`nConnection: close`r`n`r`n"
          $HeaderBytes = [System.Text.Encoding]::ASCII.GetBytes($Header)
          $Stream.Write($HeaderBytes, 0, $HeaderBytes.Length)
          $Stream.Write($Body, 0, $Body.Length)
        } else {
          $Body = [System.Text.Encoding]::UTF8.GetBytes("404 Not Found")
          $Header = "HTTP/1.1 404 Not Found`r`nContent-Type: text/plain; charset=utf-8`r`nContent-Length: $($Body.Length)`r`nConnection: close`r`n`r`n"
          $HeaderBytes = [System.Text.Encoding]::ASCII.GetBytes($Header)
          $Stream.Write($HeaderBytes, 0, $HeaderBytes.Length)
          $Stream.Write($Body, 0, $Body.Length)
        }
      }
      $Stream.Flush()
    } catch {
      # Ignore transient client disconnect
    } finally {
      $Client.Close()
    }
  }
} finally {
  $Listener.Stop()
}
