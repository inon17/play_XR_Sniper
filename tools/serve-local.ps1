# DUNEWATCH local test server for Windows (no Python needed).
# Serves index.html and src/ on http://localhost:8765/ only (this PC). WebXR counts localhost as secure,
# so the game and the VR button work here; a headset on the LAN needs the HTTPS server (tools/serve-lan.sh).
# Usage:  pwsh -File tools\serve-local.ps1 [-Port 8765]      Stop: Ctrl+C
# Works in Windows PowerShell 5.1 and PowerShell 7. ASCII only (5.1 misreads UTF-8 without BOM).
param([int]$Port = 8765)
$ErrorActionPreference = 'Stop'

$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$src = [IO.Path]::GetFullPath((Join-Path $root 'src')) + [IO.Path]::DirectorySeparatorChar
$types = @{ '.html' = 'text/html; charset=utf-8'; '.js' = 'text/javascript; charset=utf-8'; '.css' = 'text/css; charset=utf-8';
  '.json' = 'application/json'; '.png' = 'image/png'; '.jpg' = 'image/jpeg'; '.svg' = 'image/svg+xml'; '.webp' = 'image/webp' }

$l = New-Object System.Net.HttpListener
$l.Prefixes.Add("http://localhost:$Port/")
$l.Start()
Write-Output "DUNEWATCH on http://localhost:$Port/   (Ctrl+C to stop)"
try {
  while ($l.IsListening) {
    $c = $l.GetContext()
    try {
      $res = $c.Response
      $res.Headers.Add('Cache-Control', 'no-store')
      if ($c.Request.HttpMethod -eq 'POST') { $res.StatusCode = 204; $res.Close(); continue }   # client log posts: ignored
      $p = [Uri]::UnescapeDataString($c.Request.Url.AbsolutePath)
      if ($p -eq '/' -or $p -eq '/index.html') { $f = Join-Path $root 'index.html' }
      elseif ($p.StartsWith('/src/')) { $f = [IO.Path]::GetFullPath((Join-Path $root $p.TrimStart('/'))) }
      else { $f = $null }
      $ext = if ($f) { [IO.Path]::GetExtension($f).ToLower() } else { '' }
      $ok = $f -and ($p -notmatch '/src/' -or $f.StartsWith($src, [StringComparison]::OrdinalIgnoreCase)) -and
        $types.ContainsKey($ext) -and (Test-Path -LiteralPath $f -PathType Leaf)
      if (-not $ok) { $res.StatusCode = 404; $res.Close(); continue }
      $res.ContentType = $types[$ext]
      $b = [IO.File]::ReadAllBytes($f)
      $res.ContentLength64 = $b.Length
      $res.OutputStream.Write($b, 0, $b.Length)
      $res.Close()
    } catch { try { $c.Response.StatusCode = 500; $c.Response.Close() } catch {} }
  }
} finally { $l.Stop() }
