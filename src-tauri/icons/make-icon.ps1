# 生成「笺帆」应用图标源图（1024×1024，透明角 + 暖白纸底 + 朱砂印 + 白字「笺」）
# 用法：pwsh -File make-icon.ps1
# 产物：icon-source.png（同目录），之后执行 `npx tauri icon src-tauri/icons/icon-source.png`
Add-Type -AssemblyName System.Drawing

$size = 1024
$radius = 228
$paper = [System.Drawing.Color]::FromArgb(255, 251, 249, 244)
$seal = [System.Drawing.Color]::FromArgb(255, 181, 68, 44)

function New-RoundedPath([int]$w, [int]$h, [int]$r) {
  $p = New-Object System.Drawing.Drawing2D.GraphicsPath
  $d = $r * 2
  $p.AddArc(0, 0, $d, $d, 180, 90)
  $p.AddArc($w - $d, 0, $d, $d, 270, 90)
  $p.AddArc($w - $d, $h - $d, $d, $d, 0, 90)
  $p.AddArc(0, $h - $d, $d, $d, 90, 90)
  $p.CloseFigure()
  return $p
}

$bmp = New-Object System.Drawing.Bitmap($size, $size)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
$g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAlias
$g.Clear([System.Drawing.Color]::Transparent)

$outer = New-RoundedPath $size $size $radius
$g.SetClip($outer)
$g.FillPath((New-Object System.Drawing.SolidBrush($paper)), $outer)

# 朱砂方印
$sealSize = 540
$sealX = [int](($size - $sealSize) / 2)
$sealY = $sealX
$sealRect = New-Object System.Drawing.Rectangle($sealX, $sealY, $sealSize, $sealSize)
$sealPath = New-RoundedPath $sealSize $sealSize 6
$g.TranslateTransform($sealX, $sealY)
$g.FillPath((New-Object System.Drawing.SolidBrush($seal)), $sealPath)
$g.ResetTransform()

# 白字「笺」
$font = New-Object System.Drawing.Font("SimSun", 330, [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel)
$fmt = New-Object System.Drawing.StringFormat
$fmt.Alignment = [System.Drawing.StringAlignment]::Center
$fmt.LineAlignment = [System.Drawing.StringAlignment]::Center
$white = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 252, 250, 246))
$g.DrawString("笺", $font, $white, (New-Object System.Drawing.RectangleF(0, 0, $size, $size)), $fmt)

$g.ResetClip()
$g.Dispose()

$out = Join-Path $PSScriptRoot "icon-source.png"
$bmp.Save($out, [System.Drawing.Imaging.ImageFormat]::Png)
$bmp.Dispose()
"written: $out"
