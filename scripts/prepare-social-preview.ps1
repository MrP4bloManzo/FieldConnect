# Compose the sharing card using the official FC emblem. Run on Windows:
# pwsh -File scripts/prepare-social-preview.ps1
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$projectRoot = Split-Path -Parent $PSScriptRoot
$outputDirectory = Join-Path $projectRoot 'public/assets/social'
[System.IO.Directory]::CreateDirectory($outputDirectory) | Out-Null
$source = [System.Drawing.Bitmap]::new((Join-Path $projectRoot 'public/assets/fieldconnect-logo-clean.png'))
$canvas = [System.Drawing.Bitmap]::new(1200, 630)
$graphics = [System.Drawing.Graphics]::FromImage($canvas)
$resources = [System.Collections.Generic.List[System.IDisposable]]::new()
function Brush([string]$color) {
    $brush = [System.Drawing.SolidBrush]::new([System.Drawing.ColorTranslator]::FromHtml($color))
    $resources.Add($brush)
    return $brush
}
function Font([single]$size, [System.Drawing.FontStyle]$style = [System.Drawing.FontStyle]::Regular) {
    $font = [System.Drawing.Font]::new('Segoe UI', $size, $style, [System.Drawing.GraphicsUnit]::Pixel)
    $resources.Add($font)
    return $font
}
try {
    if ($source.Width -ne 6250 -or $source.Height -ne 6250) {
        throw 'The official logo source has changed. Review the emblem crop before exporting.'
    }
    $graphics.Clear([System.Drawing.ColorTranslator]::FromHtml('#102A43'))
    $graphics.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $graphics.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
    $graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $graphics.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $white = Brush '#FFFFFF'
    $muted = Brush '#C7D7E5'
    $orange = Brush '#FB833B'
    $purple = Brush '#9650AA'
    $navy = Brush '#102A43'
    $graphics.FillRectangle($white, 64, 96, 420, 438)
    $graphics.DrawImage($source, [System.Drawing.RectangleF]::new(94, 179, 360, 230.08), [System.Drawing.RectangleF]::new(1450, 1330, 3325, 2125), [System.Drawing.GraphicsUnit]::Pixel)
    $graphics.DrawString('FIELDCONNECT GROUP', (Font 17 ([System.Drawing.FontStyle]::Bold)), $navy, [single]158, [single]451)
    $graphics.DrawString('CENTRO DE OPERACIONES', (Font 17 ([System.Drawing.FontStyle]::Bold)), $muted, [single]548, [single]111)
    $graphics.DrawString('FieldConnect', (Font 66 ([System.Drawing.FontStyle]::Bold)), $white, [single]541, [single]165)
    $graphics.DrawString('Group', (Font 42), $white, [single]546, [single]246)
    $graphics.FillRectangle($purple, 550, 323, 40, 5)
    $graphics.FillRectangle($orange, 590, 323, 40, 5)
    $graphics.DrawString("Conectando tecnología`nen todas partes.", (Font 30), $white, [single]546, [single]357)
    $graphics.DrawString('Gestión de servicios de ingeniería de campo', (Font 22), $muted, [System.Drawing.RectangleF]::new(548, 472, 570, 64))
    $outputPath = Join-Path $outputDirectory 'fieldconnect-og-v1.png'
    $canvas.Save($outputPath, [System.Drawing.Imaging.ImageFormat]::Png)
    if ((Get-Item -LiteralPath $outputPath).Length -gt 600000) {
        throw 'The sharing card exceeds the 600 KB budget.'
    }
    Write-Output "Sharing card exported: 1200 x 630 px, $((Get-Item -LiteralPath $outputPath).Length) bytes."
} finally {
    foreach ($resource in $resources) { $resource.Dispose() }
    $graphics.Dispose()
    $canvas.Dispose()
    $source.Dispose()
}
