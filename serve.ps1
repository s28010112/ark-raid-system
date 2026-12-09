# Local static file server for testing (PowerShell only, no install needed)
# Usage:  powershell -ExecutionPolicy Bypass -File .\serve.ps1
# Then open http://localhost:8000/?group=team4    (Ctrl+C to stop)
param([int]$Port = 8000)

$root = (Get-Location).Path.TrimEnd('\') + '\'
$mime = @{
    '.html' = 'text/html; charset=utf-8'
    '.js'   = 'text/javascript; charset=utf-8'
    '.mjs'  = 'text/javascript; charset=utf-8'
    '.css'  = 'text/css; charset=utf-8'
    '.json' = 'application/json; charset=utf-8'
    '.png'  = 'image/png'
    '.jpg'  = 'image/jpeg'
    '.svg'  = 'image/svg+xml'
    '.ico'  = 'image/x-icon'
    '.md'   = 'text/plain; charset=utf-8'
}

$listener = [System.Net.HttpListener]::new()
$listener.Prefixes.Add("http://localhost:$Port/")
$listener.Start()
Write-Host "Serving $root"
Write-Host "Open http://localhost:$Port/?group=team4   (Ctrl+C to stop)" -ForegroundColor Green

try {
    while ($listener.IsListening) {
        $task = $listener.GetContextAsync()
        while (-not $task.AsyncWaitHandle.WaitOne(500)) { }   # keeps Ctrl+C responsive
        $ctx = $task.Result
        $req = $ctx.Request
        $res = $ctx.Response

        $rel = [Uri]::UnescapeDataString($req.Url.AbsolutePath).TrimStart('/')
        if ([string]::IsNullOrEmpty($rel)) { $rel = 'index.html' }
        $path = [IO.Path]::GetFullPath((Join-Path $root $rel))

        if ($path.StartsWith($root, [StringComparison]::OrdinalIgnoreCase) -and (Test-Path -LiteralPath $path -PathType Leaf)) {
            $bytes = [IO.File]::ReadAllBytes($path)
            $ext = [IO.Path]::GetExtension($path).ToLower()
            if ($mime.ContainsKey($ext)) { $res.ContentType = $mime[$ext] } else { $res.ContentType = 'application/octet-stream' }
            $res.Headers['Cache-Control'] = 'no-store'
            $res.ContentLength64 = $bytes.Length
            $res.OutputStream.Write($bytes, 0, $bytes.Length)
            $status = 200
        } else {
            $res.StatusCode = 404
            $status = 404
        }
        Write-Host "$status $($req.HttpMethod) $($req.Url.PathAndQuery)"
        $res.Close()
    }
} finally {
    $listener.Stop()
}
