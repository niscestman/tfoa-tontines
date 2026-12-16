Add-Type -AssemblyName System.Drawing

function New-TfoaIcon {
  param([int]$Size, [string]$Path)

  $bmp = New-Object System.Drawing.Bitmap($Size, $Size)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit

  $green = [System.Drawing.ColorTranslator]::FromHtml('#0b4f3a')
  $deep = [System.Drawing.ColorTranslator]::FromHtml('#073b2b')
  $cream = [System.Drawing.ColorTranslator]::FromHtml('#f8f4e8')
  $lime = [System.Drawing.ColorTranslator]::FromHtml('#c9e56d')

  $g.Clear($cream)
  $brush = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
    (New-Object System.Drawing.Point(0, 0)),
    (New-Object System.Drawing.Point($Size, $Size)),
    $green,
    $deep
  )
  $g.FillEllipse($brush, 6, 6, $Size - 12, $Size - 12)

  $ringPen = New-Object System.Drawing.Pen($lime, [Math]::Max(2, $Size / 180))
  $g.DrawEllipse($ringPen, 20, 20, $Size - 40, $Size - 40)

  $cx = $Size / 2
  $cy = $Size * 0.36
  $r = $Size * 0.19
  $creamBrush = New-Object System.Drawing.SolidBrush($cream)
  $g.FillEllipse($creamBrush, $cx - $r, $cy - $r, 2 * $r, 2 * $r)

  $yarnPen = New-Object System.Drawing.Pen($green, [Math]::Max(3, $Size / 55))
  $yarnPen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
  $yarnPen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
  $g.DrawArc($yarnPen, ($cx - $r * 0.92), ($cy - $r * 0.7), ($r * 1.84), ($r * 1.4), 200, 140)
  $g.DrawArc($yarnPen, ($cx - $r * 0.9), ($cy - $r * 0.98), ($r * 1.8), ($r * 1.96), 200, 140)
  $g.DrawArc($yarnPen, ($cx - $r * 0.9), ($cy - $r * 0.2), ($r * 1.8), ($r * 1.4), 200, 140)
  $g.DrawLine($yarnPen, ($cx + $r * 0.55), ($cy + $r * 0.8), ($cx + $r * 0.95), ($cy + $r * 1.55))

  $font = New-Object System.Drawing.Font('Georgia', [Math]::Max(18, $Size * 0.17), [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel)
  $fmt = New-Object System.Drawing.StringFormat
  $fmt.Alignment = [System.Drawing.StringAlignment]::Center
  $g.DrawString('T.FOA', $font, $creamBrush, (New-Object System.Drawing.RectangleF(0, ($Size * 0.57), $Size, ($Size * 0.22))), $fmt)

  $subFont = New-Object System.Drawing.Font('Arial', [Math]::Max(8, $Size * 0.042), [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel)
  $limeBrush = New-Object System.Drawing.SolidBrush($lime)
  $g.DrawString('TONTINE & CROCHET', $subFont, $limeBrush, (New-Object System.Drawing.RectangleF(0, ($Size * 0.76), $Size, ($Size * 0.1))), $fmt)

  $bmp.Save($Path, [System.Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose()
  $bmp.Dispose()
}

New-TfoaIcon -Size 192 -Path (Join-Path (Get-Location) 'public\assets\icon-192.png')
New-TfoaIcon -Size 512 -Path (Join-Path (Get-Location) 'public\assets\icon-512.png')
Write-Host 'Icons created.'
