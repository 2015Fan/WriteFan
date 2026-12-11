# 生成「笺帆」应用图标源图（1024×1024）
# 母版：icon-art.png（深青底、青灰线稿的「笔杆帆船」）
# 用法：pwsh -File make-icon.ps1
# 产物：icon-source.png，之后执行 `npx tauri icon src-tauri/icons/icon-source.png`
Add-Type -AssemblyName System.Drawing

$size = 1024
$root = $PSScriptRoot
$artPath = Join-Path $root "icon-art.png"
$outPath = Join-Path $root "icon-source.png"

if (-not (Test-Path $artPath)) { throw "缺少母版：$artPath" }

$src = [System.Drawing.Image]::FromFile($artPath)
$bmp = New-Object System.Drawing.Bitmap($size, $size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
$g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
$g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
$g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
$rect = New-Object System.Drawing.Rectangle(0, 0, $size, $size)
$g.DrawImage($src, $rect)
$g.Dispose()
$src.Dispose()

$bmp.Save($outPath, [System.Drawing.Imaging.ImageFormat]::Png)
$bmp.Dispose()
"written: $outPath"