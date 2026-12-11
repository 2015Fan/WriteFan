# 生成「笺帆」应用图标源图（1024×1024，圆角纸底 + 像素小船）
# 用法：pwsh -File make-icon.ps1
# 产物：icon-source.png（同目录），之后执行 `npx tauri icon src-tauri/icons/icon-source.png`
Add-Type -AssemblyName System.Drawing

$size = 1024
$radius = 228
$grid = 32                       # 像素网格：32×32
$cell = [int]($size / $grid)     # 每格 32px

$paper = [System.Drawing.Color]::FromArgb(255, 251, 249, 244)  # 纸白
$sail  = [System.Drawing.Color]::FromArgb(255, 181, 68, 44)    # 朱砂
$sailD = [System.Drawing.Color]::FromArgb(255, 148, 56, 37)    # 朱砂暗面
$ink   = [System.Drawing.Color]::FromArgb(255, 43, 38, 34)     # 墨
$wave  = [System.Drawing.Color]::FromArgb(255, 199, 185, 165)  # 淡水墨

$script:px = @{}
function Set-Px([int]$x, [int]$y, $c) {
  if ($x -ge 0 -and $x -lt $grid -and $y -ge 0 -and $y -lt $grid) { $script:px["$x,$y"] = $c }
}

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

# 桅杆
for ($y = 7; $y -le 21; $y++) { Set-Px 10 $y $ink; Set-Px 11 $y $ink }

# 帆：鼓风的弧面三角，顶部收窄、底部铺开
for ($y = 8; $y -le 18; $y++) {
  $t = ($y - 8) / 10.0
  $w = [int][math]::Round(10 * [math]::Sqrt($t))
  for ($x = 12; $x -le 12 + $w; $x++) { Set-Px $x $y $sail }
}
# 帆脚：压一道暗面，托住帆底
for ($x = 12; $x -le 22; $x++) { Set-Px $x 19 $sailD }

# 船体：两端翘起的一叶小舟
Set-Px 4 20 $sail
Set-Px 5 20 $sail
Set-Px 25 20 $sail
Set-Px 26 20 $sail
for ($x = 4; $x -le 26; $x++) { Set-Px $x 21 $sail }
for ($x = 4; $x -le 26; $x++) { Set-Px $x 22 $ink }
for ($x = 6; $x -le 24; $x++) { Set-Px $x 23 $ink }
for ($x = 9; $x -le 21; $x++) { Set-Px $x 24 $ink }
for ($x = 13; $x -le 17; $x++) { Set-Px $x 25 $ink }

# 水波：一排等距短横线
$segs = @(@(4, 8), @(12, 16), @(20, 24))
foreach ($seg in $segs) {
  for ($x = $seg[0]; $x -le $seg[1]; $x++) { Set-Px $x 27 $wave }
}

# 绘制：圆角纸底用抗锯齿，像素格用硬边
$bmp = New-Object System.Drawing.Bitmap($size, $size)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
$g.Clear([System.Drawing.Color]::Transparent)

$outer = New-RoundedPath $size $size $radius
$g.SetClip($outer)
$g.FillPath((New-Object System.Drawing.SolidBrush($paper)), $outer)

$g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::None
foreach ($k in $script:px.Keys) {
  $i = $k.IndexOf(',')
  $x0 = [int]$k.Substring(0, $i) * $cell
  $y0 = [int]$k.Substring($i + 1) * $cell
  $brush = New-Object System.Drawing.SolidBrush($script:px[$k])
  $g.FillRectangle($brush, $x0, $y0, $cell, $cell)
  $brush.Dispose()
}

$g.ResetClip()
$g.Dispose()

$out = Join-Path $PSScriptRoot "icon-source.png"
$bmp.Save($out, [System.Drawing.Imaging.ImageFormat]::Png)
$bmp.Dispose()
"written: $out"
